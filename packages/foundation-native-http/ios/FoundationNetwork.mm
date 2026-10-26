#import "FoundationNetworkOwnerSnapshot.h"
#import "FoundationNetwork.h"
#import "FoundationNetworkHostConfiguration.h"
#import "FoundationNetworkFenceGuard.h"
#import <math.h>
#import <CommonCrypto/CommonDigest.h>
#include <fcntl.h>
#include <unistd.h>
#include <errno.h>
#include <sys/stat.h>

static const NSUInteger FoundationNetworkMaxBytes = 8 * 1024 * 1024;
static const NSUInteger FoundationNetworkMaxActive = 64;
static const NSUInteger FoundationNetworkHistorySize = 10000;

@interface FoundationNetworkTask : NSObject {
@public
  CC_SHA256_CTX digest;
}
@property(nonatomic, copy) NSString *requestId;
@property(nonatomic, copy) NSString *moduleId;
@property(nonatomic, copy) NSString *sessionId;
@property(nonatomic, strong) NSURLSessionDataTask *task;
@property(nonatomic, strong) NSMutableData *data;
@property(nonatomic, strong) NSHTTPURLResponse *response;
@property(nonatomic, copy) RCTPromiseResolveBlock resolve;
@property(nonatomic, copy) RCTPromiseRejectBlock reject;
@property(nonatomic) NSUInteger maxBytes;
@property(nonatomic) BOOL terminal;
@property(nonatomic, copy) NSDictionary *fencedIdentity;
@property(nonatomic, copy) NSDictionary *fencedSession;
@property(nonatomic, copy) NSString *authentication;
@property(nonatomic, copy) NSString *destination;
@property(nonatomic, copy) NSString *partial;
@property(nonatomic, copy) NSString *handle;
@property(nonatomic) int fileDescriptor;
@property(nonatomic) uint64_t downloaded;
@property(nonatomic) uint64_t expectedSize;
@property(nonatomic, copy) NSString *uploadFile;
@property(nonatomic, copy) NSString *uploadHash;
@property(nonatomic) uint64_t uploadSize;
@property(nonatomic) NSTimeInterval lastProgress;
@end
@implementation FoundationNetworkTask
@end

@implementation FoundationNetwork {
  NSURLSession *_session;
  FoundationNetworkHostConfiguration *_hostConfiguration;
  NSMutableDictionary<NSString *, FoundationNetworkTask *> *_tasks;
  NSMutableSet<NSString *> *_retired;
  NSMutableArray<NSString *> *_history;
  dispatch_queue_t _methodQueue;
  BOOL _closed;
  BOOL _observing;
  dispatch_queue_t _uploadQueue;
  NSMutableSet<NSString *> *_destinations;
}
RCT_EXPORT_MODULE(FoundationNetwork)
+ (BOOL)requiresMainQueueSetup {
  return NO;
}
- (instancetype)init {
  if ((self = [super init])) {
    _hostConfiguration = FoundationNetworkAcquireHostConfiguration();
    _uploadQueue = dispatch_queue_create("foundation.network.uploads", DISPATCH_QUEUE_SERIAL);
    _destinations = [NSMutableSet new];
    _tasks = [NSMutableDictionary new];
    _retired = [NSMutableSet new];
    _history = [NSMutableArray new];
    _methodQueue = dispatch_queue_create("foundation.network.methods", DISPATCH_QUEUE_SERIAL);
    NSURLSessionConfiguration *configuration =
        [NSURLSessionConfiguration ephemeralSessionConfiguration];
    configuration.HTTPCookieStorage = nil;
    configuration.HTTPShouldSetCookies = NO;
    configuration.URLCache = nil;
    configuration.requestCachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
    configuration.URLCredentialStorage = nil;
    configuration.waitsForConnectivity = NO;
    configuration.timeoutIntervalForRequest = 60;
    configuration.timeoutIntervalForResource = 60;
    NSOperationQueue *delegateQueue = [NSOperationQueue new];
    delegateQueue.maxConcurrentOperationCount = 1;
    _session = [NSURLSession sessionWithConfiguration:configuration
                                             delegate:self
                                        delegateQueue:delegateQueue];
  }
  return self;
}
- (dispatch_queue_t)methodQueue {
  return _methodQueue;
}
- (BOOL)identity:(id)value {
  return [value isKindOfClass:NSString.class] && [value length] > 0 && [value length] <= 256 &&
         [value rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location == NSNotFound;
}
- (BOOL)finishRaw:(FoundationNetworkTask *)item code:(NSString *)code value:(id)value {
  @synchronized(self) {
    if (item.terminal)
      return NO;
    item.terminal = YES;
    BOOL current = _tasks[item.requestId] == item;
    if (item.destination && item.fileDescriptor >= 0) {
      close(item.fileDescriptor);
      item.fileDescriptor = -1;
    }
    if (current) {
      if (item.uploadFile)
        unlink(item.uploadFile.fileSystemRepresentation);
      if (item.destination) {
        if (code)
          unlink(item.partial.fileSystemRepresentation);
        [_destinations removeObject:item.destination];
      }
      FDRemoveExactObject(_tasks, item.requestId, item);
      [_retired addObject:item.requestId];
      [_history addObject:item.requestId];
      if (_history.count > FoundationNetworkHistorySize) {
        [_retired removeObject:_history.firstObject];
        [_history removeObjectAtIndex:0];
      }
    }
  }
  if (code)
    item.reject(code, @"Native network request failed", nil);
  else
    item.resolve(value);
  return YES;
}
- (BOOL)finish:(FoundationNetworkTask *)item code:(NSString *)code value:(id)value {
  @synchronized(self) {
    if (item.terminal)
      return NO;
  }
  if (!item.fencedIdentity)
    return [self finishRaw:item code:code value:value];
  @try {
    return [FoundationNetworkWithSessionFence(_hostConfiguration, item.fencedIdentity,
                                              item.fencedSession, item.authentication,
                                              ^id(NSString *authorization) {
                                                return @([self finishRaw:item
                                                                    code:code
                                                                   value:value]);
                                              }) boolValue];
  } @catch (NSException *exception) {
    NSString *error = [exception.name isEqual:@"FoundationNetworkFence"] ? exception.reason
                                                                         : @"E_SESSION_UNAVAILABLE";
    return [self finishRaw:item code:error value:nil];
  }
}
RCT_EXPORT_METHOD(getCapabilities : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    FNExact(input, @[ @"protocolVersion" ]);
    FNCheck(FNInteger(input[@"protocolVersion"]) && [input[@"protocolVersion"] isEqual:@2],
            @"E_INVALID_REQUEST");
    FNCheck(_hostConfiguration.sessionFenceProvider != nil, @"E_SESSION_UNAVAILABLE");
    resolve(@{
      @"protocolVersion" : @2,
      @"nativeRequestFence" : @YES,
      @"durableIdentityRetirement" : @YES,
      @"credentialInjection" : @"native"
    });
  } @catch (NSException *exception) {
    reject([exception.name isEqual:@"FoundationNetworkFence"] ? exception.reason
                                                              : @"E_SESSION_UNAVAILABLE",
           @"Network capabilities unavailable", nil);
  }
}
RCT_EXPORT_METHOD(requestFenced : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    NSMutableArray *keys = [@[
      @"protocolVersion", @"requestId", @"taskId", @"moduleId", @"sessionId", @"url", @"method",
      @"headers", @"maxResponseBytes", @"identity", @"fence", @"authentication"
    ] mutableCopy];
    if (input[@"body"])
      [keys addObject:@"body"];
    FNExact(input, keys);
    FNCheck(FNInteger(input[@"protocolVersion"]) && [input[@"protocolVersion"] isEqual:@2] &&
                [@[ @"native-session", @"none" ] containsObject:input[@"authentication"]] &&
                FNInteger(input[@"maxResponseBytes"]) &&
                [input[@"headers"] isKindOfClass:NSDictionary.class],
            @"E_INVALID_REQUEST");
    NSDictionary *identity = FNIdentity(input[@"identity"]), *fence = FNFence(input[@"fence"]);
    FNJSHeaders(input[@"headers"]);
    if (input[@"body"])
      FNCheck([input[@"body"] isKindOfClass:NSString.class], @"E_INVALID_REQUEST");
    [self performRequest:input
                identity:identity
                   fence:fence
          authentication:input[@"authentication"]
                resolver:resolve
                rejecter:reject];
  } @catch (NSException *exception) {
    reject([exception.name isEqual:@"FoundationNetworkFence"] ? exception.reason
                                                              : @"E_SESSION_UNAVAILABLE",
           @"Fenced network request rejected", nil);
  }
}
RCT_EXPORT_METHOD(retireIdentity : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    FNExact(input, @[ @"protocolVersion", @"identity" ]);
    FNCheck(FNInteger(input[@"protocolVersion"]) && [input[@"protocolVersion"] isEqual:@2],
            @"E_INVALID_REQUEST");
    NSDictionary *identity = FNIdentity(input[@"identity"]);
    NSString *key = FNIdentityKey(identity);
    id receipt = FoundationNetworkRetireSessionIdentity(_hostConfiguration, identity, ^id {
      NSArray *owned;
      @synchronized(self) {
        NSPredicate *same = [NSPredicate
            predicateWithBlock:^BOOL(FoundationNetworkTask *item, NSDictionary *bindings) {
              return item.fencedIdentity && [FNIdentityKey(item.fencedIdentity) isEqual:key];
            }];
        owned = [self->_tasks.allValues filteredArrayUsingPredicate:same];
      }
      for (FoundationNetworkTask *item in owned) {
        [self finishRaw:item code:@"E_IDENTITY_RETIRED" value:nil];
        [item.task cancel];
      }
      return @{@"protocolVersion" : @2, @"identity" : identity, @"status" : @"retired"};
    });
    resolve(receipt);
  } @catch (NSException *exception) {
    reject([exception.name isEqual:@"FoundationNetworkFence"] ? exception.reason
                                                              : @"E_SESSION_UNAVAILABLE",
           @"Network identity retirement rejected", nil);
  }
}
- (BOOL)cancelTask:(FoundationNetworkTask *)item {
  BOOL won = [self finish:item code:@"E_CANCELLED" value:nil];
  if (won)
    [item.task cancel];
  return won;
}
RCT_EXPORT_METHOD(request : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  [self performRequest:input
              identity:nil
                 fence:nil
        authentication:nil
              resolver:resolve
              rejecter:reject];
}
- (void)performRequest:(NSDictionary *)input
              identity:(NSDictionary *)identity
                 fence:(NSDictionary *)fence
        authentication:(NSString *)authentication
              resolver:(RCTPromiseResolveBlock)resolve
              rejecter:(RCTPromiseRejectBlock)reject {
  if (!identity) {
    @try {
      FoundationNetworkValidateLegacyInput(input);
    } @catch (NSException *exception) {
      reject(@"E_INVALID_REQUEST", @"Reserved native session fields on legacy request", nil);
      return;
    }
  }
  NSString *requestId = input[@"requestId"], *moduleId = input[@"moduleId"],
           *sessionId = input[@"sessionId"];
  id protocol = input[@"protocolVersion"];
  id urlValue = input[@"url"];
  id methodValue = input[@"method"] ?: @"GET";
  id headersValue = input[@"headers"];
  id limitValue = input[@"maxResponseBytes"] ?: @(1024 * 1024);
  if (![protocol isKindOfClass:NSNumber.class] ||
      CFGetTypeID((__bridge CFTypeRef)protocol) == CFBooleanGetTypeID() ||
      [protocol doubleValue] != (identity ? 2 : 1) || ![self identity:requestId] ||
      ![self identity:moduleId] || ![self identity:sessionId] ||
      ![self identity:input[@"taskId"]] || ![urlValue isKindOfClass:NSString.class] ||
      [urlValue length] > 4096 || ![methodValue isKindOfClass:NSString.class] ||
      ![headersValue isKindOfClass:NSDictionary.class] ||
      ![limitValue isKindOfClass:NSNumber.class]) {
    reject(@"E_INVALID_REQUEST", @"Invalid native network request", nil);
    return;
  }
  double limit = [limitValue doubleValue];
  if (!isfinite(limit) || limit < 1 || limit > FoundationNetworkMaxBytes || floor(limit) != limit) {
    reject(@"E_INVALID_REQUEST", @"Invalid response limit", nil);
    return;
  }
  NSURLComponents *components = [NSURLComponents componentsWithString:urlValue];
  NSString *scheme = components.scheme.lowercaseString, *host = components.host.lowercaseString;
  BOOL allowed =
      FoundationNetworkAllowsSchemeHost(scheme, host, _hostConfiguration.transportPolicy);
  NSString *method = [methodValue uppercaseString];
  if (!components.URL || !host.length || !allowed || components.user.length ||
      components.password.length || components.fragment ||
      ![@[ @"GET", @"HEAD", @"OPTIONS", @"POST", @"PUT", @"PATCH", @"DELETE" ]
          containsObject:method] ||
      [headersValue count] > 100) {
    reject(@"E_INVALID_REQUEST", @"Invalid native URL or method", nil);
    return;
  }
  NSMutableURLRequest *request =
      [NSMutableURLRequest requestWithURL:components.URL
                              cachePolicy:NSURLRequestReloadIgnoringLocalCacheData
                          timeoutInterval:60];
  request.HTTPMethod = method;
  request.HTTPShouldHandleCookies = NO;
  NSCharacterSet *invalidHeader = NSCharacterSet.controlCharacterSet;
  NSCharacterSet *headerToken = [NSCharacterSet
      characterSetWithCharactersInString:
          @"!#$%&'*+-.^_`|~0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"];
  for (id key in headersValue) {
    id value = headersValue[key];
    if (![key isKindOfClass:NSString.class] || ![value isKindOfClass:NSString.class] ||
        ![key length] || [key length] > 256 || [value length] > 8192 ||
        [key rangeOfCharacterFromSet:headerToken.invertedSet].location != NSNotFound ||
        [value rangeOfCharacterFromSet:invalidHeader].location != NSNotFound) {
      reject(@"E_INVALID_REQUEST", @"Invalid native header", nil);
      return;
    }
    [request setValue:value forHTTPHeaderField:key];
  }
  id body = input[@"body"];
  if (body && body != NSNull.null) {
    if (![body isKindOfClass:NSString.class] || [method isEqualToString:@"GET"] ||
        [method isEqualToString:@"HEAD"]) {
      reject(@"E_INVALID_REQUEST", @"Invalid request body", nil);
      return;
    }
    request.HTTPBody = [body dataUsingEncoding:NSUTF8StringEncoding];
    if (!request.HTTPBody || request.HTTPBody.length > FoundationNetworkMaxBytes) {
      reject(@"E_INVALID_REQUEST", @"Request body too large", nil);
      return;
    }
  }
  FoundationNetworkTask *item = [FoundationNetworkTask new];
  item.requestId = requestId;
  item.moduleId = moduleId;
  item.sessionId = sessionId;
  item.resolve = resolve;
  item.reject = reject;
  item.data = [NSMutableData new];
  item.maxBytes = (NSUInteger)limit;
  item.fencedIdentity = identity;
  item.fencedSession = fence;
  item.authentication = authentication;
  id (^dispatch)(NSString *) = ^id(NSString *authorization) {
    if (authorization)
      [request setValue:authorization forHTTPHeaderField:@"Authorization"];
    @synchronized(self) {
      if (_closed) {
        [self finishRaw:item code:@"E_DISPOSED" value:nil];
        return NSNull.null;
      }
      if (_tasks[requestId] || [_retired containsObject:requestId]) {
        [self finishRaw:item code:@"E_DUPLICATE" value:nil];
        return NSNull.null;
      }
      if (_tasks.count >= FoundationNetworkMaxActive) {
        [self finishRaw:item code:@"E_BUSY" value:nil];
        return NSNull.null;
      }
      item.task = [_session dataTaskWithRequest:request];
      item.task.taskDescription = requestId;
      _tasks[requestId] = item;
    }
    [item.task resume];
    return NSNull.null;
  };
  @try {
    if (identity)
      FoundationNetworkWithSessionFence(_hostConfiguration, identity, fence, authentication,
                                        dispatch);
    else
      dispatch(nil);
  } @catch (NSException *exception) {
    NSString *code = [exception.name isEqual:@"FoundationNetworkFence"] ? exception.reason
                                                                        : @"E_SESSION_UNAVAILABLE";
    if ([self finishRaw:item code:code value:nil])
      [item.task cancel];
  }
}
- (NSString *)stagingTarget:(NSString *)handle {
  if (![handle isKindOfClass:NSString.class] || ![handle hasPrefix:@"staging/"] ||
      handle.length > 1024)
    return nil;
  NSString *base = [NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory,
                                                        NSUserDomainMask, YES) firstObject];
  NSString *root = [base stringByAppendingPathComponent:@"foundation"];
  NSFileManager *fm = NSFileManager.defaultManager;
  if (![fm createDirectoryAtPath:root withIntermediateDirectories:YES attributes:nil error:nil])
    return nil;
  if ([[fm attributesOfItemAtPath:root error:nil][NSFileType] isEqual:NSFileTypeSymbolicLink])
    return nil;
  [[NSURL fileURLWithPath:root] setResourceValue:@YES
                                          forKey:NSURLIsExcludedFromBackupKey
                                           error:nil];
  NSRegularExpression *rule =
      [NSRegularExpression regularExpressionWithPattern:@"^[A-Za-z0-9_][A-Za-z0-9._-]*$"
                                                options:0
                                                  error:nil];
  NSString *current = root;
  for (NSString *part in [handle componentsSeparatedByString:@"/"]) {
    if ([rule numberOfMatchesInString:part options:0 range:NSMakeRange(0, part.length)] != 1 ||
        [part isEqual:@"."] || [part isEqual:@".."])
      return nil;
    current = [current stringByAppendingPathComponent:part];
    if ([[fm attributesOfItemAtPath:current error:nil][NSFileType] isEqual:NSFileTypeSymbolicLink])
      return nil;
  }
  return current;
}
RCT_EXPORT_METHOD(download : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    FoundationNetworkValidateLegacyInput(input);
  } @catch (NSException *exception) {
    reject(@"E_INVALID_REQUEST", @"Reserved native session fields on legacy transfer", nil);
    return;
  }
  NSString *requestId = input[@"requestId"], *moduleId = input[@"moduleId"],
           *sessionId = input[@"sessionId"], *handle = input[@"destinationHandle"];
  id protocol = input[@"protocolVersion"], expectedValue = input[@"expectedSize"],
     maximumValue = input[@"maxBytes"], urlValue = input[@"url"];
  if (![protocol isKindOfClass:NSNumber.class] ||
      CFGetTypeID((__bridge CFTypeRef)protocol) == CFBooleanGetTypeID() ||
      [protocol doubleValue] != 1 || ![self identity:requestId] ||
      ![self identity:input[@"taskId"]] || ![self identity:moduleId] ||
      ![self identity:sessionId] || ![expectedValue isKindOfClass:NSNumber.class] ||
      ![maximumValue isKindOfClass:NSNumber.class] || ![urlValue isKindOfClass:NSString.class] ||
      [urlValue length] > 4096) {
    reject(@"E_INVALID_REQUEST", @"Invalid download", nil);
    return;
  }
  double expected = [expectedValue doubleValue], maximum = [maximumValue doubleValue];
  NSString *destination = [self stagingTarget:handle];
  NSURLComponents *components = [NSURLComponents componentsWithString:urlValue];
  NSString *scheme = components.scheme.lowercaseString, *host = components.host.lowercaseString;
  BOOL allowed =
      FoundationNetworkAllowsSchemeHost(scheme, host, _hostConfiguration.transportPolicy);
  if (!destination || !isfinite(expected) || !isfinite(maximum) || expected < 0 ||
      floor(expected) != expected || maximum < 1 || maximum > 512.0 * 1024 * 1024 ||
      floor(maximum) != maximum || expected > maximum || !components.URL || !host.length ||
      !allowed || components.user.length || components.password.length || components.fragment) {
    reject(@"E_INVALID_REQUEST", @"Invalid download bounds or URL", nil);
    return;
  }
  NSMutableURLRequest *request =
      [NSMutableURLRequest requestWithURL:components.URL
                              cachePolicy:NSURLRequestReloadIgnoringLocalCacheData
                          timeoutInterval:60];
  request.HTTPMethod = @"GET";
  request.HTTPShouldHandleCookies = NO;
  id headers = input[@"headers"] ?: @{};
  if (![headers isKindOfClass:NSDictionary.class] || [headers count] > 100) {
    reject(@"E_INVALID_REQUEST", @"Invalid download headers", nil);
    return;
  }
  NSCharacterSet *token = [NSCharacterSet
      characterSetWithCharactersInString:
          @"!#$%&'*+-.^_`|~0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"];
  for (id key in headers) {
    id value = headers[key];
    if (![key isKindOfClass:NSString.class] || ![value isKindOfClass:NSString.class] ||
        ![key length] || [key length] > 256 || [value length] > 8192 ||
        [key rangeOfCharacterFromSet:token.invertedSet].location != NSNotFound ||
        [value rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location != NSNotFound) {
      reject(@"E_INVALID_REQUEST", @"Invalid download header", nil);
      return;
    }
    [request setValue:value forHTTPHeaderField:key];
  }
  unsigned char idDigest[CC_SHA256_DIGEST_LENGTH];
  NSData *idData = [requestId dataUsingEncoding:NSUTF8StringEncoding];
  CC_SHA256(idData.bytes, (CC_LONG)idData.length, idDigest);
  NSMutableString *suffix = [NSMutableString new];
  for (NSUInteger i = 0; i < 16; i++)
    [suffix appendFormat:@"%02x", idDigest[i]];
  NSString *partial = [destination stringByAppendingFormat:@".%@.partial", suffix];
  FoundationNetworkTask *item = [FoundationNetworkTask new];
  item.fileDescriptor = -1;
  item.requestId = requestId;
  item.moduleId = moduleId;
  item.sessionId = sessionId;
  item.resolve = resolve;
  item.reject = reject;
  item.destination = destination;
  item.partial = partial;
  item.handle = handle;
  item.expectedSize = (uint64_t)expected;
  item.maxBytes = (NSUInteger)maximum;
  CC_SHA256_Init(&item->digest);
  @synchronized(self) {
    if (_closed) {
      reject(@"E_DISPOSED", @"Native module disposed", nil);
      return;
    }
    if (_tasks[requestId] || [_retired containsObject:requestId]) {
      reject(@"E_DUPLICATE", @"Duplicate request identifier", nil);
      return;
    }
    if (_tasks.count >= FoundationNetworkMaxActive) {
      reject(@"E_BUSY", @"Too many active requests", nil);
      return;
    }
    NSFileManager *fm = NSFileManager.defaultManager;
    if ([_destinations containsObject:destination] || [fm fileExistsAtPath:destination] ||
        ![fm createDirectoryAtPath:destination.stringByDeletingLastPathComponent
            withIntermediateDirectories:YES
                             attributes:nil
                                  error:nil] ||
        ![self stagingTarget:handle]) {
      reject(@"E_FILE", @"Destination must be fresh", nil);
      return;
    }
    item.fileDescriptor =
        open(partial.fileSystemRepresentation, O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW, 0600);
    if (item.fileDescriptor < 0) {
      reject(@"E_FILE", @"Cannot create partial", nil);
      return;
    }
    item.task = [_session dataTaskWithRequest:request];
    item.task.taskDescription = requestId;
    _tasks[requestId] = item;
    [_destinations addObject:destination];
  }
  [item.task resume];
}

- (NSArray<NSString *> *)supportedEvents {
  return @[ @"FoundationNetworkProgress" ];
}
- (void)startObserving {
  @synchronized(self) {
    _observing = YES;
  }
}
- (void)stopObserving {
  @synchronized(self) {
    _observing = NO;
  }
}
- (void)progress:(FoundationNetworkTask *)item
       direction:(NSString *)direction
     transferred:(uint64_t)transferred
           total:(uint64_t)total {
  @synchronized(self) {
    if (item.terminal || !_observing)
      return;
    NSTimeInterval now = NSProcessInfo.processInfo.systemUptime;
    if (transferred != total && now - item.lastProgress < 0.1)
      return;
    item.lastProgress = now;
    [self sendEventWithName:@"FoundationNetworkProgress"
                       body:@{
                         @"requestId" : item.requestId,
                         @"moduleId" : item.moduleId,
                         @"sessionId" : item.sessionId,
                         @"direction" : direction,
                         @"transferredBytes" : @(transferred),
                         @"totalBytes" : @(total)
                       }];
  }
}
- (void)URLSession:(NSURLSession *)session
                        task:(NSURLSessionTask *)task
             didSendBodyData:(int64_t)bytesSent
              totalBytesSent:(int64_t)totalBytesSent
    totalBytesExpectedToSend:(int64_t)totalBytesExpectedToSend {
  FoundationNetworkTask *item = [self activeTask:task];
  if (item.uploadFile && totalBytesSent >= 0 && totalBytesExpectedToSend >= totalBytesSent)
    [self progress:item
          direction:@"upload"
        transferred:(uint64_t)totalBytesSent
              total:(uint64_t)totalBytesExpectedToSend];
}
- (BOOL)uploadWrite:(int)fd data:(NSData *)data {
  const uint8_t *bytes = (const uint8_t *)data.bytes;
  NSUInteger offset = 0;
  while (offset < data.length) {
    ssize_t n = write(fd, bytes + offset, data.length - offset);
    if (n < 0 && errno == EINTR)
      continue;
    if (n <= 0)
      return NO;
    offset += (NSUInteger)n;
  }
  return YES;
}
RCT_EXPORT_METHOD(upload : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    FoundationNetworkValidateLegacyInput(input);
  } @catch (NSException *exception) {
    reject(@"E_INVALID_REQUEST", @"Reserved native session fields on legacy transfer", nil);
    return;
  }
  NSString *requestId = input[@"requestId"], *moduleId = input[@"moduleId"],
           *sessionId = input[@"sessionId"], *urlText = input[@"url"],
           *handle = input[@"sourceHandle"], *hash = input[@"expectedSha256"];
  id expectedValue = input[@"expectedSize"], maximumValue = input[@"maxBytes"],
     limitValue = input[@"maxResponseBytes"];
  if (![input[@"protocolVersion"] isKindOfClass:NSNumber.class] ||
      CFGetTypeID((__bridge CFTypeRef)input[@"protocolVersion"]) == CFBooleanGetTypeID() ||
      [input[@"protocolVersion"] doubleValue] != 1 || ![self identity:requestId] ||
      ![self identity:moduleId] || ![self identity:sessionId] ||
      ![self identity:input[@"taskId"]] || ![urlText isKindOfClass:NSString.class] ||
      urlText.length > 4096 || ![expectedValue isKindOfClass:NSNumber.class] ||
      ![maximumValue isKindOfClass:NSNumber.class] || ![limitValue isKindOfClass:NSNumber.class] ||
      ![hash isKindOfClass:NSString.class]) {
    reject(@"E_INVALID_REQUEST", @"Invalid upload", nil);
    return;
  }
  double expected = [expectedValue doubleValue], maximum = [maximumValue doubleValue],
         limit = [limitValue doubleValue];
  NSString *source = [self stagingTarget:handle];
  NSRegularExpression *hashRule =
      [NSRegularExpression regularExpressionWithPattern:@"^[a-f0-9]{64}$" options:0 error:nil];
  NSURLComponents *url = [NSURLComponents componentsWithString:urlText];
  NSString *scheme = url.scheme.lowercaseString, *host = url.host.lowercaseString;
  NSString *method = input[@"method"] ?: @"POST";
  if (!source || !isfinite(expected) || expected < 0 || floor(expected) != expected ||
      !isfinite(maximum) || maximum < 1 || maximum > 512.0 * 1024 * 1024 ||
      floor(maximum) != maximum || expected > maximum || !isfinite(limit) || limit < 1 ||
      limit > FoundationNetworkMaxBytes || floor(limit) != limit ||
      [hashRule numberOfMatchesInString:hash options:0 range:NSMakeRange(0, hash.length)] != 1 ||
      !url.URL || !host.length || url.user.length || url.password.length || url.fragment ||
      !FoundationNetworkAllowsSchemeHost(scheme, host, _hostConfiguration.transportPolicy) ||
      ![@[ @"POST", @"PUT", @"PATCH" ] containsObject:method]) {
    reject(@"E_INVALID_REQUEST", @"Invalid upload bounds", nil);
    return;
  }
  NSDictionary *description = input[@"body"], *headers = input[@"headers"];
  if (![description isKindOfClass:NSDictionary.class] ||
      ![headers isKindOfClass:NSDictionary.class] || headers.count > 100) {
    reject(@"E_INVALID_REQUEST", @"Invalid upload body", nil);
    return;
  }
  NSString *kind = description[@"kind"], *contentType = description[@"contentType"];
  NSRegularExpression *mime = [NSRegularExpression
      regularExpressionWithPattern:@"^[A-Za-z0-9!#$&^_.+-]+/[A-Za-z0-9!#$&^_.+-]+$"
                           options:0
                             error:nil];
  if (![@[ @"raw", @"multipart" ] containsObject:kind] ||
      ![contentType isKindOfClass:NSString.class] || contentType.length > 128 ||
      [mime numberOfMatchesInString:contentType
                            options:0
                              range:NSMakeRange(0, contentType.length)] != 1) {
    reject(@"E_INVALID_REQUEST", @"Invalid content type", nil);
    return;
  }
  NSString *boundary = [@"foundation-" stringByAppendingString:NSUUID.UUID.UUIDString];
  NSData *prefix = [NSData data], *suffix = [NSData data];
  if ([kind isEqual:@"multipart"]) {
    NSRegularExpression *rule =
        [NSRegularExpression regularExpressionWithPattern:@"^[A-Za-z0-9_.-]{1,128}$"
                                                  options:0
                                                    error:nil];
    BOOL (^validName)(id) = ^BOOL(id v) {
      return [v isKindOfClass:NSString.class] &&
             [rule numberOfMatchesInString:v options:0 range:NSMakeRange(0, [v length])] == 1;
    };
    NSString *field = description[@"fieldName"], *name = description[@"fileName"];
    NSDictionary *fields = description[@"fields"];
    if (!validName(field) || !validName(name) || ![fields isKindOfClass:NSDictionary.class] ||
        fields.count > 32) {
      reject(@"E_INVALID_REQUEST", @"Invalid multipart fields", nil);
      return;
    }
    NSMutableString *body = [NSMutableString new];
    NSUInteger size = 0;
    for (id key in fields) {
      id value = fields[key];
      if (!validName(key) || ![value isKindOfClass:NSString.class]) {
        reject(@"E_INVALID_REQUEST", @"Invalid multipart field", nil);
        return;
      }
      NSData *bytes = [value dataUsingEncoding:NSUTF8StringEncoding];
      size += bytes.length;
      if (!bytes || size > 65536 || [value rangeOfString:boundary].location != NSNotFound) {
        reject(@"E_INVALID_REQUEST", @"Multipart fields too large", nil);
        return;
      }
      [body appendFormat:@"--%@\r\nContent-Disposition: form-data; name=\"%@\"\r\n\r\n%@\r\n",
                         boundary, key, value];
    }
    [body
        appendFormat:
            @"--%@\r\nContent-Disposition: form-data; name=\"%@\"; filename=\"%@\"\r\nContent-Type: %@\r\n\r\n",
            boundary, field, name, contentType];
    prefix = [body dataUsingEncoding:NSUTF8StringEncoding];
    suffix = [[NSString stringWithFormat:@"\r\n--%@--\r\n", boundary]
        dataUsingEncoding:NSUTF8StringEncoding];
  }
  NSMutableURLRequest *request =
      [NSMutableURLRequest requestWithURL:url.URL
                              cachePolicy:NSURLRequestReloadIgnoringLocalCacheData
                          timeoutInterval:60];
  request.HTTPMethod = method;
  request.HTTPShouldHandleCookies = NO;
  NSCharacterSet *token = [NSCharacterSet
      characterSetWithCharactersInString:
          @"!#$%&'*+-.^_`|~0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"];
  for (id key in headers) {
    id value = headers[key];
    if (![key isKindOfClass:NSString.class] || ![value isKindOfClass:NSString.class] ||
        ![key length] || [key length] > 256 || [value length] > 8192 ||
        [key rangeOfCharacterFromSet:token.invertedSet].location != NSNotFound ||
        [value rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location != NSNotFound ||
        [@[ @"content-type", @"content-length", @"transfer-encoding" ]
            containsObject:[key lowercaseString]]) {
      reject(@"E_INVALID_REQUEST", @"Invalid upload header", nil);
      return;
    }
    [request setValue:value forHTTPHeaderField:key];
  }
  [request setValue:[kind isEqual:@"multipart"]
                        ? [NSString stringWithFormat:@"multipart/form-data; boundary=%@", boundary]
                        : contentType
      forHTTPHeaderField:@"Content-Type"];
  FoundationNetworkTask *item = [FoundationNetworkTask new];
  item.requestId = requestId;
  item.moduleId = moduleId;
  item.sessionId = sessionId;
  item.resolve = resolve;
  item.reject = reject;
  item.data = [NSMutableData new];
  item.maxBytes = (NSUInteger)limit;
  @synchronized(self) {
    if (_closed) {
      reject(@"E_DISPOSED", @"Native module disposed", nil);
      return;
    }
    if (_tasks[requestId] || [_retired containsObject:requestId]) {
      reject(@"E_DUPLICATE", @"Duplicate request identifier", nil);
      return;
    }
    if (_tasks.count >= FoundationNetworkMaxActive) {
      reject(@"E_BUSY", @"Too many active requests", nil);
      return;
    }
    _tasks[requestId] = item;
  }
  dispatch_async(_uploadQueue, ^{
    @autoreleasepool {
      NSString *snapshot = [NSTemporaryDirectory()
          stringByAppendingPathComponent:[NSString stringWithFormat:@"foundation-upload-%@.body",
                                                                    NSUUID.UUID.UUIDString]];
      int sourceFD = -1, output = -1;
      NSString *failure = nil;
      @try {
        @synchronized(self) {
          if (item.terminal)
            return;
          item.uploadFile = snapshot;
        }
        sourceFD = open(source.fileSystemRepresentation, O_RDONLY | O_NOFOLLOW);
        struct stat info;
        output =
            open(snapshot.fileSystemRepresentation, O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW, 0600);
        if (sourceFD < 0 || output < 0 || fstat(sourceFD, &info) != 0 || !S_ISREG(info.st_mode))
          failure = @"E_FILE";
        CC_SHA256_CTX digest;
        CC_SHA256_Init(&digest);
        uint64_t size = 0;
        if (!failure && ![self uploadWrite:output data:prefix])
          failure = @"E_FILE";
        uint8_t buffer[65536];
        while (!failure) {
          @synchronized(self) {
            if (item.terminal) {
              failure = @"E_CANCELLED";
              break;
            }
          }
          ssize_t n = read(sourceFD, buffer, sizeof(buffer));
          if (n < 0 && errno == EINTR)
            continue;
          if (n < 0) {
            failure = @"E_FILE";
            break;
          }
          if (n == 0)
            break;
          size += (uint64_t)n;
          if (size > (uint64_t)expected) {
            failure = @"E_SIZE";
            break;
          }
          CC_SHA256_Update(&digest, buffer, (CC_LONG)n);
          if (![self uploadWrite:output
                            data:[NSData dataWithBytesNoCopy:buffer
                                                      length:(NSUInteger)n
                                                freeWhenDone:NO]])
            failure = @"E_FILE";
        }
        unsigned char hashBytes[CC_SHA256_DIGEST_LENGTH];
        CC_SHA256_Final(hashBytes, &digest);
        NSMutableString *actual = [NSMutableString new];
        for (NSUInteger i = 0; i < CC_SHA256_DIGEST_LENGTH; i++)
          [actual appendFormat:@"%02x", hashBytes[i]];
        if (!failure && (size != (uint64_t)expected || ![actual isEqual:hash]))
          failure = @"E_SIZE";
        if (!failure && (![self uploadWrite:output data:suffix] || fsync(output) != 0))
          failure = @"E_FILE";
        if (sourceFD >= 0) {
          close(sourceFD);
          sourceFD = -1;
        }
        if (output >= 0) {
          close(output);
          output = -1;
        }
        if (failure) {
          [self finish:item code:failure value:nil];
          return;
        }
        @synchronized(self) {
          if (item.terminal)
            return;
          item.uploadSize = size;
          item.uploadHash = actual;
          item.task = [self->_session uploadTaskWithRequest:request
                                                   fromFile:[NSURL fileURLWithPath:snapshot]];
          item.task.taskDescription = requestId;
          [item.task resume];
        }
      } @catch (NSException *exception) {
        [self finish:item code:@"E_FILE" value:nil];
      } @finally {
        if (sourceFD >= 0)
          close(sourceFD);
        if (output >= 0)
          close(output);
        @synchronized(self) {
          if (item.terminal)
            unlink(snapshot.fileSystemRepresentation);
        }
      }
    }
  });
}

// Snapshot only task references under the caller's Session retirement transaction.
// No Network finish/Session gate re-entry and no file/module-lock waits here.
- (NSArray *)captureDebugOwnerCancellation:(NSArray<NSDictionary *> *)owners {
  @synchronized(self) {
    return FDCaptureOwnerObjects(
        _tasks.allValues.copy, owners, ^NSDictionary *(FoundationNetworkTask *item) {
          return @{@"moduleId" : item.moduleId, @"sessionId" : item.sessionId};
        });
  }
}
- (void)cancelCapturedDebugOwnerTasks:(NSArray *)captured {
  for (FoundationNetworkTask *item in captured) {
    // Captured objects, not a late owner/requestId map lookup; never settle a replacement object.
    if (![item isKindOfClass:FoundationNetworkTask.class])
      continue;
    if ([self finishRaw:item code:@"E_CANCELLED" value:nil])
      [item.task cancel];
  }
}
RCT_EXPORT_METHOD(cancel : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  if (![self identity:input[@"requestId"]] || ![self identity:input[@"moduleId"]] ||
      ![self identity:input[@"sessionId"]]) {
    reject(@"E_INVALID_REQUEST", @"Invalid cancellation", nil);
    return;
  }
  FoundationNetworkTask *item;
  @synchronized(self) {
    item = _tasks[input[@"requestId"]];
  }
  if (item && (![item.moduleId isEqualToString:input[@"moduleId"]] ||
               ![item.sessionId isEqualToString:input[@"sessionId"]])) {
    reject(@"E_OWNER", @"Task ownership mismatch", nil);
    return;
  }
  resolve(@(item ? [self cancelTask:item] : NO));
}
RCT_EXPORT_METHOD(cancelScope : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  if (![self identity:input[@"moduleId"]] || ![self identity:input[@"sessionId"]]) {
    reject(@"E_INVALID_REQUEST", @"Invalid scope cancellation", nil);
    return;
  }
  NSArray *items;
  @synchronized(self) {
    items = _tasks.allValues.copy;
  }
  NSUInteger count = 0;
  for (FoundationNetworkTask *item in items)
    if ([item.moduleId isEqualToString:input[@"moduleId"]] &&
        [item.sessionId isEqualToString:input[@"sessionId"]] && [self cancelTask:item])
      count++;
  resolve(@(count));
}
- (FoundationNetworkTask *)activeTask:(NSURLSessionTask *)task {
  if (!task.taskDescription)
    return nil;
  @synchronized(self) {
    FoundationNetworkTask *item = _tasks[task.taskDescription];
    return item.task == task ? item : nil;
  }
}
- (void)URLSession:(NSURLSession *)session
                          task:(NSURLSessionTask *)task
    willPerformHTTPRedirection:(NSHTTPURLResponse *)response
                    newRequest:(NSURLRequest *)request
             completionHandler:(void (^)(NSURLRequest *))completionHandler {
  completionHandler(nil); // Never forward authorization to a redirected origin.
}
- (void)URLSession:(NSURLSession *)session
              dataTask:(NSURLSessionDataTask *)task
    didReceiveResponse:(NSURLResponse *)response
     completionHandler:(void (^)(NSURLSessionResponseDisposition))completionHandler {
  FoundationNetworkTask *item = [self activeTask:task];
  if (!item) {
    completionHandler(NSURLSessionResponseCancel);
    return;
  }
  if (![response isKindOfClass:NSHTTPURLResponse.class]) {
    [self finish:item code:@"E_CONNECTION" value:nil];
    completionHandler(NSURLSessionResponseCancel);
    return;
  }
  if (response.expectedContentLength > (int64_t)item.maxBytes) {
    [self finish:item code:@"E_RESPONSE_TOO_LARGE" value:nil];
    completionHandler(NSURLSessionResponseCancel);
    return;
  }
  item.response = (NSHTTPURLResponse *)response;
  if (item.destination && (item.response.statusCode < 200 || item.response.statusCode >= 300)) {
    [self finish:item code:@"E_HTTP" value:nil];
    completionHandler(NSURLSessionResponseCancel);
    return;
  }
  completionHandler(NSURLSessionResponseAllow);
}
- (void)URLSession:(NSURLSession *)session
          dataTask:(NSURLSessionDataTask *)task
    didReceiveData:(NSData *)data {
  FoundationNetworkTask *item = [self activeTask:task];
  if (!item)
    return;
  if (!item.destination &&
      (data.length > item.maxBytes || item.data.length > item.maxBytes - data.length)) {
    [self finish:item code:@"E_RESPONSE_TOO_LARGE" value:nil];
    [task cancel];
    return;
  }
  if (item.destination) {
    @synchronized(self) {
      if (item.terminal)
        return;
      if (data.length > item.maxBytes || item.downloaded > item.maxBytes - data.length ||
          data.length > item.expectedSize || item.downloaded > item.expectedSize - data.length) {
        [self finish:item code:@"E_RESPONSE_TOO_LARGE" value:nil];
        [task cancel];
        return;
      }
      const uint8_t *bytes = (const uint8_t *)data.bytes;
      NSUInteger offset = 0;
      while (offset < data.length) {
        ssize_t written = write(item.fileDescriptor, bytes + offset, data.length - offset);
        if (written < 0 && errno == EINTR)
          continue;
        if (written <= 0) {
          [self finish:item code:@"E_FILE" value:nil];
          [task cancel];
          return;
        }
        offset += (NSUInteger)written;
      }
      CC_SHA256_Update(&item->digest, data.bytes, (CC_LONG)data.length);
      item.downloaded += data.length;
      [self progress:item
            direction:@"download"
          transferred:item.downloaded
                total:item.expectedSize];
    }
  } else
    [item.data appendData:data];
}
- (void)URLSession:(NSURLSession *)session
                    task:(NSURLSessionTask *)task
    didCompleteWithError:(NSError *)error {
  FoundationNetworkTask *item = [self activeTask:task];
  if (!item)
    return;
  if (error) {
    BOOL tls = [error.domain isEqual:NSURLErrorDomain] &&
               error.code >= NSURLErrorClientCertificateRequired &&
               error.code <= NSURLErrorSecureConnectionFailed;
    NSString *code = tls                                 ? @"E_TLS"
                     : error.code == NSURLErrorCancelled ? @"E_CANCELLED"
                     : error.code == NSURLErrorTimedOut  ? @"E_TIMEOUT"
                                                         : @"E_CONNECTION";
    [self finish:item code:code value:nil];
    return;
  }
  if (item.destination) {
    @synchronized(self) {
      if (item.terminal)
        return;
      if (item.downloaded != item.expectedSize) {
        [self finish:item code:@"E_SIZE" value:nil];
        return;
      }
      if (fsync(item.fileDescriptor) != 0) {
        [self finish:item code:@"E_FILE" value:nil];
        return;
      }
      close(item.fileDescriptor);
      item.fileDescriptor = -1;
      unsigned char digestBytes[CC_SHA256_DIGEST_LENGTH];
      CC_SHA256_Final(digestBytes, &item->digest);
      NSMutableString *hash = [NSMutableString new];
      for (NSUInteger i = 0; i < CC_SHA256_DIGEST_LENGTH; i++)
        [hash appendFormat:@"%02x", digestBytes[i]];
      if (![self stagingTarget:item.handle] ||
          link(item.partial.fileSystemRepresentation, item.destination.fileSystemRepresentation) !=
              0) {
        [self finish:item code:@"E_FILE" value:nil];
        return;
      }
      unlink(item.partial.fileSystemRepresentation);
      [self progress:item
            direction:@"download"
          transferred:item.downloaded
                total:item.expectedSize];
      [self finish:item
              code:nil
             value:@{
               @"requestId" : item.requestId,
               @"handle" : item.handle,
               @"size" : @(item.downloaded),
               @"sha256" : hash
             }];
    }
    return;
  }
  NSString *text = [[NSString alloc] initWithData:item.data encoding:NSUTF8StringEncoding];
  if (!text) {
    [self finish:item code:@"E_DECODE" value:nil];
    return;
  }
  if (!item.response) {
    [self finish:item code:@"E_CONNECTION" value:nil];
    return;
  }
  NSMutableDictionary *headers = [NSMutableDictionary new];
  for (id key in item.response.allHeaderFields)
    headers[[[key description] lowercaseString]] = [item.response.allHeaderFields[key] description];
  NSMutableDictionary *result = [@{
    @"requestId" : item.requestId,
    @"status" : @(item.response.statusCode),
    @"headers" : headers,
    @"bodyText" : text
  } mutableCopy];
  if (item.uploadHash) {
    result[@"size"] = @(item.uploadSize);
    result[@"sha256"] = item.uploadHash;
  }
  [self finish:item code:nil value:result];
}
- (void)invalidate {
  NSArray *items;
  @synchronized(self) {
    _closed = YES;
    items = _tasks.allValues.copy;
  }
  for (FoundationNetworkTask *item in items)
    [self cancelTask:item];
  [_session invalidateAndCancel];
  [super invalidate];
}
@end
