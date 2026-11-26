#import "FoundationSessionLiteModule.h"
#import "FoundationSessionLiteHost.h"

#include <math.h>
#include <mutex>

static NSString *const kFSLChangedEventName = @"FoundationSessionLiteChanged";
static const int64_t kFSLModuleMaxSafeInt = 9007199254740991LL;

static BOOL FSLModuleExactKeys(NSDictionary *_Nullable input, NSArray<NSString *> *expected) {
  if (![input isKindOfClass:NSDictionary.class] || input.count != expected.count) {
    return NO;
  }
  for (NSString *key in expected) {
    if (input[key] == nil) {
      return NO;
    }
  }
  return YES;
}

static BOOL FSLModuleBoolValue(id _Nullable value, BOOL *outValue) {
  if (![value isKindOfClass:NSNumber.class] ||
      CFGetTypeID((__bridge CFTypeRef)value) != CFBooleanGetTypeID()) {
    return NO;
  }
  if (outValue != NULL) {
    *outValue = [(NSNumber *)value boolValue];
  }
  return YES;
}

static BOOL FSLModuleNonNegativeInt64(id _Nullable value, int64_t *outValue) {
  if (![value isKindOfClass:NSNumber.class] ||
      CFGetTypeID((__bridge CFTypeRef)value) == CFBooleanGetTypeID()) {
    return NO;
  }
  double d = [(NSNumber *)value doubleValue];
  if (!isfinite(d) || floor(d) != d || d < 0.0 || d > (double)kFSLModuleMaxSafeInt) {
    return NO;
  }
  if (outValue != NULL) {
    *outValue = [(NSNumber *)value longLongValue];
  }
  return YES;
}

static void FSLRejectPromise(RCTPromiseRejectBlock reject, NSError *_Nullable error) {
  NSString *code = FSLErrorCodeString(error);
  if ([code isEqualToString:@"E_AUTHENTICATION_REJECTED"]) {
    FSLAuthFailureReason reasonCode = FSLAuthFailureReasonFromError(error);
    NSString *message =
        [NSString stringWithFormat:@"Session Lite authentication failed (%@)", reasonCode];
    reject(code, message, FSLMakeAuthRejectedError(reasonCode, message));
    return;
  }
  reject(code, @"Session Lite request failed", nil);
}

@implementation FoundationSessionLiteModule {
  std::mutex _stateMutex;
  BOOL _closed;
  BOOL _hasListeners;
  FSLServices *_Nullable _services;
  FSLRealm *_Nullable _realm;
  id<FSLSubscription> _Nullable _subscription;
}

RCT_EXPORT_MODULE(FoundationSessionLite)

+ (BOOL)requiresMainQueueSetup {
  return NO;
}

- (NSDictionary *)constantsToExport {
  return @{
    @"enabled" : @([FSLHost isInstalled]),
    @"protocol" : @4,
    @"networkOrigin" : [FSLHost networkOrigin] ?: [NSNull null],
  };
}

- (NSArray<NSString *> *)supportedEvents {
  return @[ kFSLChangedEventName ];
}

- (void)startObserving {
  std::lock_guard<std::mutex> lock(_stateMutex);
  _hasListeners = YES;
}

- (void)stopObserving {
  std::lock_guard<std::mutex> lock(_stateMutex);
  _hasListeners = NO;
}

- (nullable FSLServices *)currentServicesWithError:(NSError *_Nullable *_Nullable)error {
  std::lock_guard<std::mutex> lock(_stateMutex);
  if (_closed) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorUnavailable, @"Session Lite module is closed");
    }
    return nil;
  }
  if (_services == nil) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorUnavailable, @"Session Lite is not open");
    }
    return nil;
  }
  return _services;
}

- (nullable FSLRealm *)parseAndMatchRealmFromInput:(NSDictionary *)input
                                             error:(NSError *_Nullable *_Nullable)error {
  id raw = input[@"realm"];
  if (![raw isKindOfClass:NSDictionary.class] ||
      !FSLModuleExactKeys((NSDictionary *)raw, @[ @"processNonce", @"realmId" ])) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorProtocol, @"Invalid realm payload");
    }
    return nil;
  }
  id nonce = ((NSDictionary *)raw)[@"processNonce"];
  id realmId = ((NSDictionary *)raw)[@"realmId"];
  if (![nonce isKindOfClass:NSString.class] || ![realmId isKindOfClass:NSString.class]) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorProtocol, @"Malformed realm identifiers");
    }
    return nil;
  }
  FSLRealm *parsed = [[FSLRealm alloc] initWithProcessNonce:(NSString *)nonce
                                                    realmId:(NSString *)realmId];
  std::lock_guard<std::mutex> lock(_stateMutex);
  if (_realm == nil || ![_realm isEqual:parsed]) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorStale, @"Realm does not match active module realm");
    }
    return nil;
  }
  return _realm;
}

- (void)emitSnapshotIfListening:(FSLSnapshot *)snapshot {
  BOOL shouldEmit = NO;
  {
    std::lock_guard<std::mutex> lock(_stateMutex);
    shouldEmit = (!_closed && _hasListeners);
  }
  if (shouldEmit) {
    [self sendEventWithName:kFSLChangedEventName body:[snapshot toPublicDictionary]];
  }
}

RCT_EXPORT_METHOD(getCapabilities : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)
                      reject) {
  (void)reject;
  resolve(@{
    @"protocol" : @4,
    @"platform" : @"ios",
    @"storeSchema" : @4,
    @"singleProcess" : @YES,
  });
}

RCT_EXPORT_METHOD(open : (NSDictionary *)input resolve : (RCTPromiseResolveBlock)
                      resolve reject : (RCTPromiseRejectBlock)reject) {
  if (!FSLModuleExactKeys(input, @[ @"environment" ]) ||
      ![input[@"environment"] isKindOfClass:NSString.class]) {
    FSLRejectPromise(reject, FSLMakeError(FSLErrorProtocol, @"Invalid open input"));
    return;
  }
  NSString *environment = input[@"environment"];
  FSLServices *services = nil;
  NSError *err = nil;
  {
    std::lock_guard<std::mutex> lock(_stateMutex);
    if (_closed) {
      err = FSLMakeError(FSLErrorUnavailable, @"Module is closed");
    } else {
      services = [FSLHost servicesForEnvironment:environment error:&err];
      if (services != nil) {
        _services = services;
      }
    }
  }
  if (services == nil) {
    FSLRejectPromise(reject, err);
    return;
  }
  __weak FoundationSessionLiteModule *weakSelf = self;
  [services openWithCompletion:^(FSLSnapshot *_Nullable snapshot, NSError *_Nullable openError) {
    if (openError != nil || snapshot == nil) {
      FSLRejectPromise(reject, openError);
      return;
    }
    FoundationSessionLiteModule *strongSelf = weakSelf;
    if (strongSelf != nil) {
      std::lock_guard<std::mutex> lock(strongSelf->_stateMutex);
      if (!strongSelf->_closed && strongSelf->_subscription == nil) {
        strongSelf->_subscription = [services.owner subscribe:^(FSLSnapshot *changed) {
          FoundationSessionLiteModule *inner = weakSelf;
          [inner emitSnapshotIfListening:changed];
        }];
      }
    }
    resolve([snapshot toPublicDictionary]);
  }];
}

RCT_EXPORT_METHOD(createRealm : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)
                      reject) {
  NSError *err = nil;
  FSLServices *services = [self currentServicesWithError:&err];
  if (services == nil) {
    FSLRejectPromise(reject, err);
    return;
  }
  __weak FoundationSessionLiteModule *weakSelf = self;
  dispatch_async(services.ioQueue, ^{
    NSError *realmError = nil;
    FSLRealm *realm = [services createRealmWithError:&realmError];
    if (realm == nil) {
      FSLRejectPromise(reject, realmError);
      return;
    }
    FoundationSessionLiteModule *strongSelf = weakSelf;
    if (strongSelf != nil) {
      std::lock_guard<std::mutex> lock(strongSelf->_stateMutex);
      if (strongSelf->_closed) {
        [services revokeAndDrainRealmIfCurrent:realm];
        FSLRejectPromise(reject, FSLMakeError(FSLErrorUnavailable, @"Module closed"));
        return;
      }
      strongSelf->_realm = realm;
    }
    resolve([realm toDictionary]);
  });
}

RCT_EXPORT_METHOD(closeRealm : (NSDictionary *)input resolve : (RCTPromiseResolveBlock)
                      resolve reject : (RCTPromiseRejectBlock)reject) {
  NSError *err = nil;
  FSLServices *services = [self currentServicesWithError:&err];
  if (services == nil) {
    FSLRejectPromise(reject, err);
    return;
  }
  if (!FSLModuleExactKeys(input, @[ @"realm" ])) {
    FSLRejectPromise(reject, FSLMakeError(FSLErrorProtocol, @"Invalid closeRealm input"));
    return;
  }
  __weak FoundationSessionLiteModule *weakSelf = self;
  dispatch_async(services.ioQueue, ^{
    FoundationSessionLiteModule *strongSelf = weakSelf;
    if (strongSelf == nil) {
      resolve(@YES);
      return;
    }
    NSError *realmErr = nil;
    FSLRealm *realm = [strongSelf parseAndMatchRealmFromInput:input error:&realmErr];
    if (realm == nil) {
      if (realmErr.code == FSLErrorStale) {
        resolve(@YES);
      } else {
        FSLRejectPromise(reject, realmErr);
      }
      return;
    }
    NSError *closeErr = nil;
    if (![services closeRealm:realm error:&closeErr]) {
      FSLRejectPromise(reject, closeErr);
      return;
    }
    {
      std::lock_guard<std::mutex> lock(strongSelf->_stateMutex);
      if (strongSelf->_realm != nil && [strongSelf->_realm isEqual:realm]) {
        strongSelf->_realm = nil;
      }
    }
    resolve(@YES);
  });
}

RCT_EXPORT_METHOD(getSnapshot : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)
                      reject) {
  NSError *err = nil;
  FSLServices *services = [self currentServicesWithError:&err];
  if (services == nil) {
    FSLRejectPromise(reject, err);
    return;
  }
  dispatch_async(services.ioQueue, ^{
    resolve([[services snapshot] toPublicDictionary]);
  });
}

RCT_EXPORT_METHOD(login : (NSDictionary *)input resolve : (RCTPromiseResolveBlock)
                      resolve reject : (RCTPromiseRejectBlock)reject) {
  NSError *err = nil;
  FSLServices *services = [self currentServicesWithError:&err];
  if (services == nil) {
    FSLRejectPromise(reject, err);
    return;
  }
  if (!FSLModuleExactKeys(input, @[ @"realm", @"accountIdHint" ])) {
    FSLRejectPromise(reject, FSLMakeError(FSLErrorProtocol, @"Invalid login input"));
    return;
  }
  id hintObj = input[@"accountIdHint"];
  if (hintObj != NSNull.null && ![hintObj isKindOfClass:NSString.class]) {
    FSLRejectPromise(reject, FSLMakeError(FSLErrorProtocol, @"Invalid accountIdHint"));
    return;
  }
  NSString *hint = (hintObj == NSNull.null) ? nil : (NSString *)hintObj;
  FSLRealm *realm = [self parseAndMatchRealmFromInput:input error:&err];
  if (realm == nil) {
    FSLRejectPromise(reject, err);
    return;
  }
  [services loginWithRealm:realm
             accountIdHint:hint
                completion:^(FSLSnapshot *_Nullable snapshot, NSError *_Nullable loginError) {
                  if (loginError != nil || snapshot == nil) {
                    FSLRejectPromise(reject, loginError);
                    return;
                  }
                  resolve([snapshot toPublicDictionary]);
                }];
}

RCT_EXPORT_METHOD(logout : (NSDictionary *)input resolve : (RCTPromiseResolveBlock)
                      resolve reject : (RCTPromiseRejectBlock)reject) {
  NSError *err = nil;
  FSLServices *services = [self currentServicesWithError:&err];
  if (services == nil) {
    FSLRejectPromise(reject, err);
    return;
  }
  if (!FSLModuleExactKeys(input, @[ @"realm" ])) {
    FSLRejectPromise(reject, FSLMakeError(FSLErrorProtocol, @"Invalid logout input"));
    return;
  }
  FSLRealm *realm = [self parseAndMatchRealmFromInput:input error:&err];
  if (realm == nil) {
    FSLRejectPromise(reject, err);
    return;
  }
  dispatch_async(services.ioQueue, ^{
    NSError *logoutErr = nil;
    FSLSnapshot *snapshot = [services logoutWithRealm:realm error:&logoutErr];
    if (snapshot == nil) {
      FSLRejectPromise(reject, logoutErr);
      return;
    }
    resolve([snapshot toPublicDictionary]);
  });
}

RCT_EXPORT_METHOD(switchEnvironment : (NSDictionary *)input resolve : (RCTPromiseResolveBlock)
                      resolve reject : (RCTPromiseRejectBlock)reject) {
  NSError *err = nil;
  FSLServices *services = [self currentServicesWithError:&err];
  if (services == nil) {
    FSLRejectPromise(reject, err);
    return;
  }
  if (!FSLModuleExactKeys(input, @[ @"realm", @"environment" ]) ||
      ![input[@"environment"] isKindOfClass:NSString.class]) {
    FSLRejectPromise(reject, FSLMakeError(FSLErrorProtocol, @"Invalid switchEnvironment input"));
    return;
  }
  FSLRealm *realm = [self parseAndMatchRealmFromInput:input error:&err];
  if (realm == nil) {
    FSLRejectPromise(reject, err);
    return;
  }
  NSString *environment = input[@"environment"];
  dispatch_async(services.ioQueue, ^{
    NSError *switchErr = nil;
    FSLSnapshot *snapshot = [services switchRealm:realm toEnvironment:environment error:&switchErr];
    if (snapshot == nil) {
      FSLRejectPromise(reject, switchErr);
      return;
    }
    resolve([snapshot toPublicDictionary]);
  });
}

RCT_EXPORT_METHOD(refresh : (NSDictionary *)input resolve : (RCTPromiseResolveBlock)
                      resolve reject : (RCTPromiseRejectBlock)reject) {
  NSError *err = nil;
  FSLServices *services = [self currentServicesWithError:&err];
  if (services == nil) {
    FSLRejectPromise(reject, err);
    return;
  }
  if (!FSLModuleExactKeys(input, @[ @"realm" ])) {
    FSLRejectPromise(reject, FSLMakeError(FSLErrorProtocol, @"Invalid refresh input"));
    return;
  }
  FSLRealm *realm = [self parseAndMatchRealmFromInput:input error:&err];
  if (realm == nil) {
    FSLRejectPromise(reject, err);
    return;
  }
  [services refreshWithRealm:realm
                  completion:^(FSLSnapshot *_Nullable snapshot, NSError *_Nullable refreshErr) {
                    if (refreshErr != nil || snapshot == nil) {
                      FSLRejectPromise(reject, refreshErr);
                      return;
                    }
                    resolve([snapshot toPublicDictionary]);
                  }];
}

RCT_EXPORT_METHOD(storageGet : (NSDictionary *)input resolve : (RCTPromiseResolveBlock)
                      resolve reject : (RCTPromiseRejectBlock)reject) {
  NSError *err = nil;
  FSLServices *services = [self currentServicesWithError:&err];
  if (services == nil) {
    FSLRejectPromise(reject, err);
    return;
  }
  if (!FSLModuleExactKeys(input, @[ @"realm", @"key" ]) ||
      ![input[@"key"] isKindOfClass:NSString.class]) {
    FSLRejectPromise(reject, FSLMakeError(FSLErrorProtocol, @"Invalid storageGet input"));
    return;
  }
  FSLRealm *realm = [self parseAndMatchRealmFromInput:input error:&err];
  if (realm == nil) {
    FSLRejectPromise(reject, err);
    return;
  }
  NSString *key = input[@"key"];
  dispatch_async(services.ioQueue, ^{
    BOOL found = NO;
    NSError *getErr = nil;
    NSString *value = [services storageGetWithRealm:realm key:key found:&found error:&getErr];
    if (getErr != nil) {
      FSLRejectPromise(reject, getErr);
      return;
    }
    resolve(found ? value : NSNull.null);
  });
}

RCT_EXPORT_METHOD(storageSet : (NSDictionary *)input resolve : (RCTPromiseResolveBlock)
                      resolve reject : (RCTPromiseRejectBlock)reject) {
  NSError *err = nil;
  FSLServices *services = [self currentServicesWithError:&err];
  if (services == nil) {
    FSLRejectPromise(reject, err);
    return;
  }
  if (!FSLModuleExactKeys(input, @[ @"realm", @"key", @"value" ]) ||
      ![input[@"key"] isKindOfClass:NSString.class]) {
    FSLRejectPromise(reject, FSLMakeError(FSLErrorProtocol, @"Invalid storageSet input"));
    return;
  }
  id valueObj = input[@"value"];
  if (valueObj != NSNull.null && ![valueObj isKindOfClass:NSString.class]) {
    FSLRejectPromise(reject, FSLMakeError(FSLErrorProtocol, @"Invalid storageSet value"));
    return;
  }
  FSLRealm *realm = [self parseAndMatchRealmFromInput:input error:&err];
  if (realm == nil) {
    FSLRejectPromise(reject, err);
    return;
  }
  NSString *key = input[@"key"];
  NSString *value = (valueObj == NSNull.null) ? nil : (NSString *)valueObj;
  dispatch_async(services.ioQueue, ^{
    NSError *setErr = nil;
    if (![services storageSetWithRealm:realm key:key value:value error:&setErr]) {
      FSLRejectPromise(reject, setErr);
      return;
    }
    resolve(@YES);
  });
}

RCT_EXPORT_METHOD(readScoped : (NSDictionary *)input resolve : (RCTPromiseResolveBlock)
                      resolve reject : (RCTPromiseRejectBlock)reject) {
  NSError *err = nil;
  FSLServices *services = [self currentServicesWithError:&err];
  if (services == nil) {
    FSLRejectPromise(reject, err);
    return;
  }
  if (!FSLModuleExactKeys(input, @[ @"realm", @"moduleId" ]) ||
      ![input[@"moduleId"] isKindOfClass:NSString.class]) {
    FSLRejectPromise(reject, FSLMakeError(FSLErrorProtocol, @"Invalid readScoped input"));
    return;
  }
  FSLRealm *realm = [self parseAndMatchRealmFromInput:input error:&err];
  if (realm == nil) {
    FSLRejectPromise(reject, err);
    return;
  }
  NSString *moduleId = input[@"moduleId"];
  dispatch_async(services.ioQueue, ^{
    NSError *readErr = nil;
    FSLScopedDocument *doc = [services readScopedWithRealm:realm moduleId:moduleId error:&readErr];
    if (doc == nil) {
      FSLRejectPromise(reject, readErr);
      return;
    }
    resolve([doc toDictionary]);
  });
}

RCT_EXPORT_METHOD(compareAndSetScoped : (NSDictionary *)input resolve : (RCTPromiseResolveBlock)
                      resolve reject : (RCTPromiseRejectBlock)reject) {
  NSError *err = nil;
  FSLServices *services = [self currentServicesWithError:&err];
  if (services == nil) {
    FSLRejectPromise(reject, err);
    return;
  }
  if (!FSLModuleExactKeys(input, @[ @"realm", @"moduleId", @"version", @"data" ]) ||
      ![input[@"moduleId"] isKindOfClass:NSString.class] ||
      ![input[@"data"] isKindOfClass:NSString.class]) {
    FSLRejectPromise(reject, FSLMakeError(FSLErrorProtocol, @"Invalid compareAndSetScoped input"));
    return;
  }
  int64_t version = 0;
  if (!FSLModuleNonNegativeInt64(input[@"version"], &version)) {
    FSLRejectPromise(reject, FSLMakeError(FSLErrorProtocol, @"Invalid scoped version"));
    return;
  }
  FSLRealm *realm = [self parseAndMatchRealmFromInput:input error:&err];
  if (realm == nil) {
    FSLRejectPromise(reject, err);
    return;
  }
  NSString *moduleId = input[@"moduleId"];
  NSString *data = input[@"data"];
  dispatch_async(services.ioQueue, ^{
    BOOL updated = NO;
    NSError *casErr = nil;
    if (![services compareAndSetScopedWithRealm:realm
                                       moduleId:moduleId
                                expectedVersion:version
                                           data:data
                                        updated:&updated
                                          error:&casErr]) {
      FSLRejectPromise(reject, casErr);
      return;
    }
    resolve(@(updated));
  });
}

RCT_EXPORT_METHOD(networkRequest : (NSDictionary *)input resolve : (RCTPromiseResolveBlock)
                      resolve reject : (RCTPromiseRejectBlock)reject) {
  NSError *err = nil;
  FSLServices *services = [self currentServicesWithError:&err];
  if (services == nil) {
    FSLRejectPromise(reject, err);
    return;
  }
  if (![input isKindOfClass:NSDictionary.class]) {
    FSLRejectPromise(reject, FSLMakeError(FSLErrorProtocol, @"Invalid networkRequest input"));
    return;
  }
  NSMutableArray<NSString *> *expected =
      [@[ @"realm", @"url", @"method", @"body", @"authenticated", @"download" ] mutableCopy];
  if (input[@"headers"] != nil) {
    [expected addObject:@"headers"];
  }
  if (input[@"requestId"] != nil) {
    [expected addObject:@"requestId"];
  }
  if (!FSLModuleExactKeys(input, expected) || ![input[@"url"] isKindOfClass:NSString.class] ||
      ![input[@"method"] isKindOfClass:NSString.class]) {
    FSLRejectPromise(reject, FSLMakeError(FSLErrorProtocol, @"Invalid networkRequest fields"));
    return;
  }
  BOOL authenticated = NO;
  BOOL download = NO;
  if (!FSLModuleBoolValue(input[@"authenticated"], &authenticated) ||
      !FSLModuleBoolValue(input[@"download"], &download)) {
    FSLRejectPromise(reject, FSLMakeError(FSLErrorProtocol, @"Invalid boolean network fields"));
    return;
  }
  id bodyObj = input[@"body"];
  if (bodyObj != NSNull.null && ![bodyObj isKindOfClass:NSString.class]) {
    FSLRejectPromise(reject, FSLMakeError(FSLErrorProtocol, @"Invalid network body"));
    return;
  }
  NSString *body = (bodyObj == NSNull.null) ? nil : (NSString *)bodyObj;

  NSDictionary<NSString *, NSString *> *headers = nil;
  id headersObj = input[@"headers"];
  if (headersObj != nil && headersObj != NSNull.null) {
    if (![headersObj isKindOfClass:NSDictionary.class]) {
      FSLRejectPromise(reject, FSLMakeError(FSLErrorProtocol, @"Invalid headers object"));
      return;
    }
    headers = (NSDictionary<NSString *, NSString *> *)headersObj;
  }

  NSString *requestId = nil;
  id requestIdObj = input[@"requestId"];
  if (requestIdObj != nil && requestIdObj != NSNull.null) {
    if (![requestIdObj isKindOfClass:NSString.class]) {
      FSLRejectPromise(reject, FSLMakeError(FSLErrorProtocol, @"Invalid requestId"));
      return;
    }
    requestId = (NSString *)requestIdObj;
  }

  FSLRealm *realm = [self parseAndMatchRealmFromInput:input error:&err];
  if (realm == nil) {
    FSLRejectPromise(reject, err);
    return;
  }

  NSString *url = input[@"url"];
  NSString *method = input[@"method"];
  dispatch_async(services.ioQueue, ^{
    [services
        networkRequestWithRealm:realm
                            url:url
                         method:method
                           body:body
                        headers:headers
                  authenticated:authenticated
                       download:download
                      requestId:requestId
                     completion:^(FSLNetworkResult *_Nullable result, NSError *_Nullable netErr) {
                       if (netErr != nil || result == nil) {
                         FSLRejectPromise(reject, netErr);
                         return;
                       }
                       resolve([result toDictionary]);
                     }];
  });
}

RCT_EXPORT_METHOD(cancelNetworkRequest : (NSDictionary *)input resolve : (RCTPromiseResolveBlock)
                      resolve reject : (RCTPromiseRejectBlock)reject) {
  NSError *err = nil;
  FSLServices *services = [self currentServicesWithError:&err];
  if (services == nil) {
    FSLRejectPromise(reject, err);
    return;
  }
  if (!FSLModuleExactKeys(input, @[ @"realm", @"requestId" ]) ||
      ![input[@"requestId"] isKindOfClass:NSString.class]) {
    FSLRejectPromise(reject, FSLMakeError(FSLErrorProtocol, @"Invalid cancelNetworkRequest input"));
    return;
  }
  FSLRealm *realm = [self parseAndMatchRealmFromInput:input error:&err];
  if (realm == nil) {
    FSLRejectPromise(reject, err);
    return;
  }
  NSString *requestId = input[@"requestId"];
  dispatch_async(services.ioQueue, ^{
    BOOL cancelled = NO;
    NSError *cancelErr = nil;
    if (![services cancelNetworkRequestWithRealm:realm
                                       requestId:requestId
                                       cancelled:&cancelled
                                           error:&cancelErr]) {
      FSLRejectPromise(reject, cancelErr);
      return;
    }
    resolve(@(cancelled));
  });
}

- (void)invalidate {
  FSLServices *services = nil;
  FSLRealm *previousRealm = nil;
  id<FSLSubscription> subscription = nil;
  {
    std::lock_guard<std::mutex> lock(_stateMutex);
    _closed = YES;
    _hasListeners = NO;
    services = _services;
    previousRealm = _realm;
    _realm = nil;
    subscription = _subscription;
    _subscription = nil;
  }
  [subscription cancel];
  [services revokeAndDrainRealmIfCurrent:previousRealm];
  [super invalidate];
}

@end
