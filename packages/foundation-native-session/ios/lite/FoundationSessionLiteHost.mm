#import "FoundationSessionLiteHost.h"

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <memory>
#include <mutex>
#include <string>
#include <unordered_map>

static const NSUInteger kFSLMaxStorageKeyLength = 512U;
static const NSUInteger kFSLMaxModuleIdLength = 128U;
static const NSUInteger kFSLMaxRequestIdLength = 128U;
static const NSUInteger kFSLMaxStorageFileBytes = 1048576U;
static const NSTimeInterval kFSLDefaultAuthTimeoutSeconds = 30.0;
static const NSTimeInterval kFSLDefaultCancelDrainTimeoutSeconds = 30.0;

static BOOL FSLIsValidStorageKey(NSString *_Nullable key) {
  if (![key isKindOfClass:NSString.class] || key.length == 0 ||
      key.length > kFSLMaxStorageKeyLength) {
    return NO;
  }
  for (NSUInteger i = 0; i < key.length; i++) {
    if ([key characterAtIndex:i] < 0x20) {
      return NO;
    }
  }
  return YES;
}

static BOOL FSLIsValidIdentifierToken(NSString *_Nullable value, NSUInteger maxLen, BOOL allowDot) {
  if (![value isKindOfClass:NSString.class] || value.length == 0 || value.length > maxLen) {
    return NO;
  }
  for (NSUInteger i = 0; i < value.length; i++) {
    unichar c = [value characterAtIndex:i];
    BOOL ok = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') ||
              c == '-' || (allowDot && (c == '.' || c == '_'));
    if (!ok) {
      return NO;
    }
  }
  return YES;
}

static NSInteger FSLEffectivePortForURL(NSURL *url) {
  if (url.port != nil) {
    return url.port.integerValue;
  }
  NSString *scheme = url.scheme.lowercaseString;
  if ([scheme isEqualToString:@"https"]) {
    return 443;
  }
  if ([scheme isEqualToString:@"http"]) {
    return 80;
  }
  return -1;
}

static BOOL FSLURLMatchesOrigin(NSURL *url, NSString *_Nullable origin) {
  if (origin == nil || origin.length == 0) {
    return NO;
  }
  NSURL *expected = [NSURL URLWithString:origin];
  if (expected == nil || expected.scheme.length == 0 || expected.host.length == 0) {
    return NO;
  }
  return [url.scheme.lowercaseString isEqualToString:expected.scheme.lowercaseString] &&
         [url.host.lowercaseString isEqualToString:expected.host.lowercaseString] &&
         FSLEffectivePortForURL(url) == FSLEffectivePortForURL(expected);
}

static NSString *_Nullable FSLCanonicalizeNetworkOrigin(
    NSString *_Nullable rawOrigin, FSLTransportPolicyBlock _Nullable transportPolicy) {
  if (![rawOrigin isKindOfClass:NSString.class] || rawOrigin.length == 0) {
    return nil;
  }
  for (NSUInteger i = 0; i < rawOrigin.length; i++) {
    unichar c = [rawOrigin characterAtIndex:i];
    if (c <= 0x20 || c == 0x7F || c == '\\' || c == '@' || c == '?' || c == '#' || c == '%') {
      return nil;
    }
  }
  NSString *lowerRaw = rawOrigin.lowercaseString;
  BOOL isHttps = [lowerRaw hasPrefix:@"https://"];
  BOOL isHttp = [lowerRaw hasPrefix:@"http://"];
  if (!isHttps && !isHttp) {
    return nil;
  }
  NSURLComponents *components = [NSURLComponents componentsWithString:rawOrigin];
  NSString *scheme = components.scheme.lowercaseString;
  if (components == nil || (isHttps && ![scheme isEqualToString:@"https"]) ||
      (isHttp && ![scheme isEqualToString:@"http"])) {
    return nil;
  }
  if (components.user != nil || components.password != nil ||
      components.rangeOfUser.location != NSNotFound ||
      components.rangeOfPassword.location != NSNotFound || components.query != nil ||
      components.rangeOfQuery.location != NSNotFound || components.fragment != nil ||
      components.rangeOfFragment.location != NSNotFound) {
    return nil;
  }
  NSString *path = components.path;
  if (path != nil && path.length > 0 && ![path isEqualToString:@"/"]) {
    return nil;
  }
  NSString *encodedPath = components.percentEncodedPath;
  if (encodedPath != nil && encodedPath.length > 0 && ![encodedPath isEqualToString:@"/"]) {
    return nil;
  }
  NSString *host = components.host;
  if (host == nil || host.length == 0) {
    return nil;
  }
  NSString *lowerHost = host.lowercaseString;
  if ([lowerHost hasPrefix:@"."] || [lowerHost hasSuffix:@"."] ||
      [lowerHost containsString:@".."]) {
    return nil;
  }
  if (isHttp) {
    BOOL isLoopback =
        [lowerHost isEqualToString:@"127.0.0.1"] || [lowerHost isEqualToString:@"localhost"];
    NSURL *candidateURL = components.URL;
    if (!isLoopback || transportPolicy == nil || candidateURL == nil ||
        !transportPolicy(candidateURL)) {
      return nil;
    }
  }
  for (NSUInteger i = 0; i < lowerHost.length; i++) {
    unichar c = [lowerHost characterAtIndex:i];
    BOOL ok = (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-' || c == '.' ||
              c == ':' || c == '[' || c == ']';
    if (!ok) {
      return nil;
    }
  }
  NSString *authority = [rawOrigin substringFromIndex:(isHttps ? 8 : 7)];
  if ([authority hasSuffix:@"/"]) {
    authority = [authority substringToIndex:authority.length - 1];
  }
  if (authority.length == 0 || [authority containsString:@"/"] || [authority hasSuffix:@":"]) {
    return nil;
  }
  NSString *formattedHost = ([lowerHost containsString:@":"] && ![lowerHost hasPrefix:@"["])
                                ? [NSString stringWithFormat:@"[%@]", lowerHost]
                                : lowerHost;
  NSString *canonical = nil;
  NSNumber *port = components.port;
  NSInteger defaultPort = isHttps ? 443 : 80;
  if (port != nil) {
    NSInteger portVal = port.integerValue;
    if (portVal <= 0 || portVal > 65535) {
      return nil;
    }
    NSString *expectedAuthority =
        [NSString stringWithFormat:@"%@:%ld", formattedHost, (long)portVal];
    if (![authority.lowercaseString isEqualToString:expectedAuthority]) {
      return nil;
    }
    if (portVal == defaultPort) {
      canonical = [NSString stringWithFormat:@"%@://%@/", scheme, formattedHost];
    } else {
      canonical = [NSString stringWithFormat:@"%@://%@:%ld/", scheme, formattedHost, (long)portVal];
    }
  } else {
    if (![authority.lowercaseString isEqualToString:formattedHost]) {
      return nil;
    }
    canonical = [NSString stringWithFormat:@"%@://%@/", scheme, formattedHost];
  }
  NSURL *verified = [NSURL URLWithString:canonical];
  if (verified == nil || ![verified.scheme.lowercaseString isEqualToString:@"https"] ||
      verified.host.length == 0) {
    return nil;
  }
  return canonical;
}

#pragma mark - FSLScopedStorageDomain

@implementation FSLScopedStorageDomain {
  std::mutex _mutex;
}

- (instancetype)initWithRootDirectory:(NSString *)rootDirectory {
  self = [super init];
  if (self != nil) {
    _name = @"storage";
    _rootDirectory = [rootDirectory copy];
  }
  return self;
}

- (NSString *)namespaceDirectoryForIdentity:(FSLIdentity *)identity {
  return [_rootDirectory stringByAppendingPathComponent:[identity namespaceKey]];
}

- (NSString *)kvFilePathForIdentity:(FSLIdentity *)identity {
  return [[self namespaceDirectoryForIdentity:identity] stringByAppendingPathComponent:@"kv.json"];
}

- (NSString *)scopedFilePathForIdentity:(FSLIdentity *)identity moduleId:(NSString *)moduleId {
  NSString *scopedDir =
      [[self namespaceDirectoryForIdentity:identity] stringByAppendingPathComponent:@"scoped"];
  NSString *fileName = [NSString stringWithFormat:@"%@.json", FSLSHA256HexFromString(moduleId)];
  return [scopedDir stringByAppendingPathComponent:fileName];
}

- (nullable NSMutableDictionary<NSString *, NSString *> *)
    loadKVLockedForIdentity:(FSLIdentity *)identity
                      error:(NSError *_Nullable *_Nullable)error {
  NSString *path = [self kvFilePathForIdentity:identity];
  NSFileManager *fm = [NSFileManager defaultManager];
  if (![fm fileExistsAtPath:path]) {
    return [NSMutableDictionary dictionary];
  }
  NSError *readError = nil;
  NSData *data = [NSData dataWithContentsOfFile:path options:0 error:&readError];
  if (data == nil) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorUnavailable,
                            readError.localizedDescription ?: @"Failed reading KV file");
    }
    return nil;
  }
  if (data.length > kFSLMaxStorageFileBytes) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorCorrupt, @"KV file exceeds size limit");
    }
    return nil;
  }
  id parsed = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
  if (![parsed isKindOfClass:NSDictionary.class]) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorCorrupt, @"Corrupt KV JSON");
    }
    return nil;
  }
  NSMutableDictionary<NSString *, NSString *> *result = [NSMutableDictionary dictionary];
  NSDictionary *dict = (NSDictionary *)parsed;
  for (id key in dict) {
    id val = dict[key];
    if (![key isKindOfClass:NSString.class] || ![val isKindOfClass:NSString.class]) {
      if (error != NULL) {
        *error = FSLMakeError(FSLErrorCorrupt, @"Corrupt KV entry types");
      }
      return nil;
    }
    result[(NSString *)key] = (NSString *)val;
  }
  return result;
}

- (nullable NSString *)storageGetForCapture:(FSLCapture *)capture
                                  authority:(FSLIdentityAuthority *)authority
                                        key:(NSString *)key
                                      found:(BOOL *_Nullable)found
                                      error:(NSError *_Nullable *_Nullable)error {
  if (found != NULL) {
    *found = NO;
  }
  if (!FSLIsValidStorageKey(key)) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorProtocol, @"Invalid storage key");
    }
    return nil;
  }
  FSLLease *lease = [authority enterCapture:capture cancelHandler:nil error:error];
  if (lease == nil) {
    return nil;
  }
  NSString *value = nil;
  BOOL didFind = NO;
  NSError *localError = nil;
  {
    std::lock_guard<std::mutex> lock(_mutex);
    if ([authority assertCurrentCapture:capture error:&localError]) {
      NSMutableDictionary<NSString *, NSString *> *kv =
          [self loadKVLockedForIdentity:capture.identity error:&localError];
      if (kv != nil && [authority assertCurrentCapture:capture error:&localError]) {
        value = kv[key];
        didFind = (value != nil);
      }
    }
  }
  [lease close];
  if (localError != nil) {
    if (error != NULL) {
      *error = localError;
    }
    return nil;
  }
  if (found != NULL) {
    *found = didFind;
  }
  return value;
}

- (BOOL)storageSetForCapture:(FSLCapture *)capture
                   authority:(FSLIdentityAuthority *)authority
                         key:(NSString *)key
                       value:(nullable NSString *)value
                       error:(NSError *_Nullable *_Nullable)error {
  if (!FSLIsValidStorageKey(key)) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorProtocol, @"Invalid storage key");
    }
    return NO;
  }
  if (value != nil && ![value isKindOfClass:NSString.class]) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorProtocol, @"Invalid storage value");
    }
    return NO;
  }
  FSLLease *lease = [authority enterCapture:capture cancelHandler:nil error:error];
  if (lease == nil) {
    return NO;
  }
  NSError *localError = nil;
  BOOL ok = NO;
  {
    std::lock_guard<std::mutex> lock(_mutex);
    if ([authority assertCurrentCapture:capture error:&localError]) {
      NSMutableDictionary<NSString *, NSString *> *kv =
          [self loadKVLockedForIdentity:capture.identity error:&localError];
      if (kv != nil) {
        if (value == nil) {
          [kv removeObjectForKey:key];
        } else {
          kv[key] = value;
        }
        NSData *encoded = [NSJSONSerialization dataWithJSONObject:kv
                                                          options:NSJSONWritingSortedKeys
                                                            error:&localError];
        if (encoded == nil || encoded.length > kFSLMaxStorageFileBytes) {
          localError = FSLMakeError(FSLErrorProtocol, @"KV payload exceeds limit");
        } else if ([authority assertCurrentCapture:capture error:&localError]) {
          NSString *path = [self kvFilePathForIdentity:capture.identity];
          if (FSLWriteFileAtomically(encoded, path, @"kv.json", NULL, &localError) &&
              [authority assertCurrentCapture:capture error:&localError]) {
            ok = YES;
          }
        }
      }
    }
  }
  [lease close];
  if (!ok && error != NULL) {
    *error = localError ?: FSLMakeError(FSLErrorUnavailable, @"Storage write failed");
  }
  return ok;
}

- (nullable FSLScopedDocument *)loadScopedLockedForIdentity:(FSLIdentity *)identity
                                                   moduleId:(NSString *)moduleId
                                                      error:(NSError *_Nullable *_Nullable)error {
  NSString *path = [self scopedFilePathForIdentity:identity moduleId:moduleId];
  NSFileManager *fm = [NSFileManager defaultManager];
  if (![fm fileExistsAtPath:path]) {
    return [[FSLScopedDocument alloc] initWithVersion:0 data:nil];
  }
  NSError *readError = nil;
  NSData *raw = [NSData dataWithContentsOfFile:path options:0 error:&readError];
  if (raw == nil) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorUnavailable,
                            readError.localizedDescription ?: @"Failed reading scoped document");
    }
    return nil;
  }
  if (raw.length > kFSLMaxStorageFileBytes) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorCorrupt, @"Scoped document exceeds limit");
    }
    return nil;
  }
  id parsed = [NSJSONSerialization JSONObjectWithData:raw options:0 error:nil];
  if (![parsed isKindOfClass:NSDictionary.class]) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorCorrupt, @"Corrupt scoped document JSON");
    }
    return nil;
  }
  NSDictionary *dict = (NSDictionary *)parsed;
  NSNumber *versionObj = dict[@"version"];
  id dataObj = dict[@"data"];
  if (![versionObj isKindOfClass:NSNumber.class] ||
      CFGetTypeID((__bridge CFTypeRef)versionObj) == CFBooleanGetTypeID() ||
      versionObj.longLongValue < 0 ||
      (dataObj != NSNull.null && ![dataObj isKindOfClass:NSString.class])) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorCorrupt, @"Corrupt scoped document fields");
    }
    return nil;
  }
  NSString *dataStr = (dataObj == NSNull.null) ? nil : (NSString *)dataObj;
  return [[FSLScopedDocument alloc] initWithVersion:versionObj.longLongValue data:dataStr];
}

- (nullable FSLScopedDocument *)readScopedForCapture:(FSLCapture *)capture
                                           authority:(FSLIdentityAuthority *)authority
                                            moduleId:(NSString *)moduleId
                                               error:(NSError *_Nullable *_Nullable)error {
  if (!FSLIsValidIdentifierToken(moduleId, kFSLMaxModuleIdLength, YES)) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorProtocol, @"Invalid scoped moduleId");
    }
    return nil;
  }
  FSLLease *lease = [authority enterCapture:capture cancelHandler:nil error:error];
  if (lease == nil) {
    return nil;
  }
  FSLScopedDocument *doc = nil;
  NSError *localError = nil;
  {
    std::lock_guard<std::mutex> lock(_mutex);
    if ([authority assertCurrentCapture:capture error:&localError]) {
      doc = [self loadScopedLockedForIdentity:capture.identity moduleId:moduleId error:&localError];
      if (doc != nil && ![authority assertCurrentCapture:capture error:&localError]) {
        doc = nil;
      }
    }
  }
  [lease close];
  if (doc == nil && error != NULL) {
    *error = localError ?: FSLMakeError(FSLErrorUnavailable, @"Scoped read failed");
  }
  return doc;
}

- (BOOL)compareAndSetScopedForCapture:(FSLCapture *)capture
                            authority:(FSLIdentityAuthority *)authority
                             moduleId:(NSString *)moduleId
                      expectedVersion:(int64_t)expectedVersion
                                 data:(NSString *)data
                              updated:(BOOL *)updated
                                error:(NSError *_Nullable *_Nullable)error {
  if (updated != NULL) {
    *updated = NO;
  }
  if (!FSLIsValidIdentifierToken(moduleId, kFSLMaxModuleIdLength, YES) || expectedVersion < 0 ||
      ![data isKindOfClass:NSString.class]) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorProtocol, @"Invalid compareAndSetScoped parameters");
    }
    return NO;
  }
  FSLLease *lease = [authority enterCapture:capture cancelHandler:nil error:error];
  if (lease == nil) {
    return NO;
  }
  NSError *localError = nil;
  BOOL ok = NO;
  BOOL didUpdate = NO;
  {
    std::lock_guard<std::mutex> lock(_mutex);
    if ([authority assertCurrentCapture:capture error:&localError]) {
      FSLScopedDocument *current = [self loadScopedLockedForIdentity:capture.identity
                                                            moduleId:moduleId
                                                               error:&localError];
      if (current != nil) {
        if (current.version != expectedVersion) {
          if ([authority assertCurrentCapture:capture error:&localError]) {
            didUpdate = NO;
            ok = YES;
          }
        } else {
          NSDictionary *payload = @{
            @"version" : @(current.version + 1),
            @"data" : data,
          };
          NSData *encoded = [NSJSONSerialization dataWithJSONObject:payload
                                                            options:NSJSONWritingSortedKeys
                                                              error:&localError];
          if (encoded == nil || encoded.length > kFSLMaxStorageFileBytes) {
            localError = FSLMakeError(FSLErrorProtocol, @"Scoped payload exceeds limit");
          } else if ([authority assertCurrentCapture:capture error:&localError]) {
            NSString *path = [self scopedFilePathForIdentity:capture.identity moduleId:moduleId];
            if (FSLWriteFileAtomically(encoded, path, @"scoped.json", NULL, &localError) &&
                [authority assertCurrentCapture:capture error:&localError]) {
              didUpdate = YES;
              ok = YES;
            }
          }
        }
      }
    }
  }
  [lease close];
  if (!ok) {
    if (error != NULL) {
      *error = localError ?: FSLMakeError(FSLErrorUnavailable, @"Scoped CAS failed");
    }
    return NO;
  }
  if (updated != NULL) {
    *updated = didUpdate;
  }
  return YES;
}

- (BOOL)cleanupForTargetIdentity:(FSLIdentity *)targetIdentity
                           error:(NSError *_Nullable *_Nullable)error {
  std::lock_guard<std::mutex> lock(_mutex);
  NSFileManager *fm = [NSFileManager defaultManager];
  BOOL isDir = NO;
  if (![fm fileExistsAtPath:_rootDirectory isDirectory:&isDir]) {
    return YES;
  }
  if (!isDir) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorUnavailable, @"Storage root is not a directory");
    }
    return NO;
  }
  NSString *targetNamespace = [targetIdentity namespaceKey];
  NSError *listError = nil;
  NSArray<NSString *> *entries = [fm contentsOfDirectoryAtPath:_rootDirectory error:&listError];
  if (entries == nil) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorUnavailable,
                            listError.localizedDescription ?: @"Failed to list storage root");
    }
    return NO;
  }
  for (NSString *entry in entries) {
    if ([entry isEqualToString:targetNamespace]) {
      continue;
    }
    NSString *fullPath = [_rootDirectory stringByAppendingPathComponent:entry];
    NSError *removeError = nil;
    if (![fm removeItemAtPath:fullPath error:&removeError]) {
      if (error != NULL) {
        *error = FSLMakeError(FSLErrorUnavailable, removeError.localizedDescription
                                                       ?: @"Failed to delete stale namespace");
      }
      return NO;
    }
  }
  return FSLSyncDirectory(_rootDirectory, error);
}

@end

#pragma mark - Transfer Directory Cleanup Domain

@interface FSLTransferCleanupDomain : NSObject <FSLCleanupDomain>
@property(nonatomic, copy, readonly) NSString *name;
@property(nonatomic, copy, readonly) NSString *rootDirectory;
- (instancetype)initWithRootDirectory:(NSString *)rootDirectory;
- (NSString *)namespaceDirectoryForIdentity:(FSLIdentity *)identity;
@end

@implementation FSLTransferCleanupDomain {
  std::mutex _mutex;
}

- (instancetype)initWithRootDirectory:(NSString *)rootDirectory {
  self = [super init];
  if (self != nil) {
    _name = @"network";
    _rootDirectory = [rootDirectory copy];
  }
  return self;
}

- (NSString *)namespaceDirectoryForIdentity:(FSLIdentity *)identity {
  return [_rootDirectory stringByAppendingPathComponent:[identity namespaceKey]];
}

- (BOOL)cleanupForTargetIdentity:(FSLIdentity *)targetIdentity
                           error:(NSError *_Nullable *_Nullable)error {
  std::lock_guard<std::mutex> lock(_mutex);
  NSFileManager *fm = [NSFileManager defaultManager];
  BOOL isDir = NO;
  if (![fm fileExistsAtPath:_rootDirectory isDirectory:&isDir]) {
    return YES;
  }
  if (!isDir) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorUnavailable, @"Transfer root is not a directory");
    }
    return NO;
  }
  NSString *targetNamespace = [targetIdentity namespaceKey];
  NSError *listError = nil;
  NSArray<NSString *> *entries = [fm contentsOfDirectoryAtPath:_rootDirectory error:&listError];
  if (entries == nil) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorUnavailable,
                            listError.localizedDescription ?: @"Failed to list transfer root");
    }
    return NO;
  }
  for (NSString *entry in entries) {
    if ([entry isEqualToString:targetNamespace]) {
      continue;
    }
    NSString *fullPath = [_rootDirectory stringByAppendingPathComponent:entry];
    NSError *removeError = nil;
    if (![fm removeItemAtPath:fullPath error:&removeError]) {
      if (error != NULL) {
        *error = FSLMakeError(FSLErrorUnavailable, removeError.localizedDescription
                                                       ?: @"Failed to delete stale transfer dir");
      }
      return NO;
    }
  }
  return FSLSyncDirectory(_rootDirectory, error);
}

@end

#pragma mark - FSLURLSessionNetworkExecutor

@interface FSLURLSessionTaskCancellation : NSObject <FSLNetworkCancellation>
- (instancetype)initWithTask:(NSURLSessionTask *)task;
@end

@implementation FSLURLSessionTaskCancellation {
  NSURLSessionTask *_task;
}

- (instancetype)initWithTask:(NSURLSessionTask *)task {
  self = [super init];
  if (self != nil) {
    _task = task;
  }
  return self;
}

- (void)cancel {
  [_task cancel];
}

@end

@implementation FSLURLSessionNetworkExecutor {
  NSURLSession *_session;
}

- (instancetype)init {
  self = [super init];
  if (self != nil) {
    NSURLSessionConfiguration *config = [NSURLSessionConfiguration ephemeralSessionConfiguration];
    config.URLCache = nil;
    config.HTTPCookieStorage = nil;
    config.requestCachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
    _session = [NSURLSession sessionWithConfiguration:config];
  }
  return self;
}

- (void)dealloc {
  [_session invalidateAndCancel];
}

- (id<FSLNetworkCancellation>)executeRequest:(FSLNetworkRequest *)request
                                  completion:(void (^)(FSLNetworkResult *_Nullable result,
                                                       NSError *_Nullable error))completion {
  NSMutableURLRequest *urlRequest = [NSMutableURLRequest requestWithURL:request.url];
  urlRequest.HTTPMethod = request.method;
  for (NSString *key in request.headers) {
    [urlRequest setValue:request.headers[key] forHTTPHeaderField:key];
  }
  if (request.body != nil) {
    urlRequest.HTTPBody = [request.body dataUsingEncoding:NSUTF8StringEncoding];
  }

  NSURLSessionDataTask *task = [_session
      dataTaskWithRequest:urlRequest
        completionHandler:^(NSData *data, NSURLResponse *response, NSError *taskError) {
          if (taskError != nil) {
            if ([taskError.domain isEqualToString:NSURLErrorDomain] &&
                taskError.code == NSURLErrorCancelled) {
              completion(nil, FSLMakeError(FSLErrorStale, @"Network request cancelled"));
            } else {
              completion(nil, FSLMakeError(FSLErrorUnavailable, taskError.localizedDescription
                                                                    ?: @"Network request failed"));
            }
            return;
          }
          NSHTTPURLResponse *http = [response isKindOfClass:NSHTTPURLResponse.class]
                                        ? (NSHTTPURLResponse *)response
                                        : nil;
          NSInteger status = http != nil ? http.statusCode : 0;
          NSMutableDictionary<NSString *, NSString *> *respHeaders =
              [NSMutableDictionary dictionary];
          if (http != nil) {
            for (id key in http.allHeaderFields) {
              id val = http.allHeaderFields[key];
              if ([key isKindOfClass:NSString.class] && [val isKindOfClass:NSString.class]) {
                respHeaders[((NSString *)key).lowercaseString] = (NSString *)val;
              }
            }
          }
          NSData *payload = data ?: [NSData data];
          NSString *sha256 = FSLSHA256HexFromData(payload);
          if (request.download) {
            NSString *dir = request.downloadDirectory;
            if (dir.length == 0) {
              completion(nil, FSLMakeError(FSLErrorUnavailable, @"Missing download directory"));
              return;
            }
            NSString *filePath = [dir
                stringByAppendingPathComponent:[NSString stringWithFormat:@"dl-%@.bin",
                                                                          FSLRandomUUIDString()]];
            NSError *writeError = nil;
            if (!FSLWriteFileAtomically(payload, filePath, @"dl", NULL, &writeError)) {
              completion(nil, writeError);
              return;
            }
            int64_t byteCount = (int64_t)payload.length;
            FSLNetworkResult *result = [[FSLNetworkResult alloc] initWithStatus:status
                                                                           body:nil
                                                                         handle:filePath
                                                                          bytes:byteCount
                                                                        headers:respHeaders
                                                                         sha256:sha256];
            completion(result, nil);
          } else {
            NSString *bodyStr =
                [[NSString alloc] initWithData:payload encoding:NSUTF8StringEncoding] ?: @"";
            int64_t byteCount = (int64_t)payload.length;
            FSLNetworkResult *result = [[FSLNetworkResult alloc] initWithStatus:status
                                                                           body:bodyStr
                                                                         handle:nil
                                                                          bytes:byteCount
                                                                        headers:respHeaders
                                                                         sha256:sha256];
            completion(result, nil);
          }
        }];
  [task resume];
  return [[FSLURLSessionTaskCancellation alloc] initWithTask:task];
}

@end

#pragma mark - FSLHostConfiguration

@implementation FSLHostConfiguration

- (instancetype)initWithRootDirectory:(NSString *)rootDirectory
                               origin:(nullable NSString *)origin
               authenticationProvider:(nullable id<FSLAuthenticationProvider>)provider
                      networkExecutor:(nullable id<FSLNetworkExecutor>)networkExecutor
                      transportPolicy:(nullable FSLTransportPolicyBlock)transportPolicy
             additionalCleanupDomains:
                 (nullable NSArray<id<FSLCleanupDomain>> *)additionalCleanupDomains {
  self = [super init];
  if (self != nil) {
    _rootDirectory = [rootDirectory copy];
    _origin = [origin copy];
    _networkOrigin = [origin copy];
    _authenticationProvider = provider;
    _networkExecutor = networkExecutor;
    _transportPolicy = [transportPolicy copy];
    _additionalCleanupDomains =
        additionalCleanupDomains != nil ? [additionalCleanupDomains copy] : @[];
  }
  return self;
}

- (void)setNetworkOrigin:(nullable NSString *)networkOrigin {
  _networkOrigin = [networkOrigin copy];
  _origin = [networkOrigin copy];
}

@end

#pragma mark - Active Request Tracking

namespace {

struct FSLActiveRequest {
  std::mutex mutex;
  std::condition_variable cv;
  bool cancelled = false;
  bool drained = false;
  id<FSLNetworkCancellation> cancellation = nil;
};

} // namespace

#pragma mark - FSLServices

@implementation FSLServices {
  FSLTransferCleanupDomain *_transfers;
  dispatch_queue_t _authQueue;
  dispatch_semaphore_t _authSlots;
  std::mutex _requestsMutex;
  std::unordered_map<std::string, std::shared_ptr<FSLActiveRequest>> _inFlightRequests;
}

- (nullable instancetype)initWithConfiguration:(FSLHostConfiguration *)configuration
                                   environment:(NSString *)environment
                                         error:(NSError *_Nullable *_Nullable)error {
  if (configuration == nil || configuration.rootDirectory.length == 0 ||
      !FSLIsValidEnvironment(environment)) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorProtocol, @"Invalid host configuration or environment");
    }
    return nil;
  }
  self = [super init];
  if (self != nil) {
    _configuration = configuration;
    _ioQueue = dispatch_queue_create("com.foundation.session.lite.io", DISPATCH_QUEUE_SERIAL);
    _authQueue =
        dispatch_queue_create("com.foundation.session.lite.auth", DISPATCH_QUEUE_CONCURRENT);
    _authSlots = dispatch_semaphore_create(8);

    NSString *stateDir = [configuration.rootDirectory stringByAppendingPathComponent:@"state"];
    NSString *storageDir = [configuration.rootDirectory stringByAppendingPathComponent:@"storage"];
    NSString *transferDir =
        [configuration.rootDirectory stringByAppendingPathComponent:@"transfers"];

    FSLFileStateStore *store = [[FSLFileStateStore alloc] initWithRootDirectory:stateDir];
    _storage = [[FSLScopedStorageDomain alloc] initWithRootDirectory:storageDir];
    _transfers = [[FSLTransferCleanupDomain alloc] initWithRootDirectory:transferDir];
    _networkExecutor = configuration.networkExecutor ?: [[FSLURLSessionNetworkExecutor alloc] init];

    _owner = [[FSLOwner alloc] initWithStore:store
                                 environment:environment
                              cleanupDomains:@[]
                                       error:error];
    if (_owner == nil) {
      return nil;
    }
    _authority = [[FSLIdentityAuthority alloc] initWithOwner:_owner];

    // Order is critical: authority drains active workers FIRST before storage/network wipe disk.
    if (![_owner registerCleanupDomain:_authority error:error] ||
        ![_owner registerCleanupDomain:_transfers error:error] ||
        ![_owner registerCleanupDomain:_storage error:error]) {
      return nil;
    }
    for (id<FSLCleanupDomain> domain in configuration.additionalCleanupDomains) {
      if (![_owner registerCleanupDomain:domain error:error]) {
        return nil;
      }
    }
  }
  return self;
}

- (nullable FSLSnapshot *)openWithError:(NSError *_Nullable *_Nullable)error {
  return [_owner openWithError:error];
}

- (void)openWithCompletion:(void (^)(FSLSnapshot *_Nullable snapshot,
                                     NSError *_Nullable error))completion {
  dispatch_async(_ioQueue, ^{
    NSError *err = nil;
    FSLSnapshot *snap = [self->_owner openWithError:&err];
    completion(snap, err);
  });
}

- (nullable FSLRealm *)createRealmWithError:(NSError *_Nullable *_Nullable)error {
  [_owner revokeRealm];
  if (![_authority revokeAndDrainWithError:error]) {
    return nil;
  }
  return [_owner createRealmWithError:error];
}

- (BOOL)closeRealm:(FSLRealm *)realm error:(NSError *_Nullable *_Nullable)error {
  NSError *captureError = nil;
  FSLCapture *capture = [_authority captureRealm:realm error:&captureError];
  if (capture == nil) {
    if (captureError.code == FSLErrorStale) {
      return YES;
    }
    if (error != NULL) {
      *error = captureError;
    }
    return NO;
  }
  [_owner revokeRealm];
  return [_authority revokeAndDrainWithError:error];
}

- (FSLSnapshot *)snapshot {
  return _owner.snapshot;
}

- (nullable FSLCapture *)captureRealm:(FSLRealm *)realm error:(NSError *_Nullable *_Nullable)error {
  return [_authority captureRealm:realm error:error];
}

- (void)authenticateWithRealm:(FSLRealm *)realm
                       intent:(NSString *)intent
                accountIdHint:(nullable NSString *)accountIdHint
                   completion:(void (^)(FSLSnapshot *_Nullable snapshot,
                                        NSError *_Nullable error))completion {
  dispatch_async(_ioQueue, ^{
    NSError *err = nil;
    FSLCapture *capture = [self->_authority captureRealm:realm error:&err];
    if (capture == nil) {
      completion(nil, err);
      return;
    }
    id<FSLAuthenticationProvider> provider = self->_configuration.authenticationProvider;
    if (provider == nil) {
      completion(nil, FSLMakeError(FSLErrorAuthRequired, @"Authentication provider is required"));
      return;
    }
    FSLCredentials *existing = nil;
    if ([intent isEqualToString:@"refresh"]) {
      existing = [self->_authority credentialsForCapture:capture error:&err];
      if (existing == nil) {
        completion(nil, err ?: FSLMakeError(FSLErrorStale, @"Session not authenticated"));
        return;
      }
    }
    if (dispatch_semaphore_wait(self->_authSlots, DISPATCH_TIME_NOW) != 0) {
      completion(nil, FSLMakeError(FSLErrorUnavailable, @"Authentication busy"));
      return;
    }

    auto once = std::make_shared<std::atomic<bool>>(false);
    void (^finishOnce)(FSLSnapshot *_Nullable, NSError *_Nullable) =
        ^(FSLSnapshot *_Nullable snap, NSError *_Nullable finalErr) {
          bool expected = false;
          if (once->compare_exchange_strong(expected, true)) {
            dispatch_semaphore_signal(self->_authSlots);
            completion(snap, finalErr);
          }
        };

    FSLAuthenticationRequest *request =
        [[FSLAuthenticationRequest alloc] initWithIntent:intent
                                                identity:capture.identity
                                           accountIdHint:accountIdHint
                                             credentials:existing];

    dispatch_after(
        dispatch_time(DISPATCH_TIME_NOW, (int64_t)(kFSLDefaultAuthTimeoutSeconds * NSEC_PER_SEC)),
        self->_authQueue, ^{
          finishOnce(nil, FSLMakeError(FSLErrorUnavailable, @"Authentication timed out"));
        });

    dispatch_async(self->_authQueue, ^{
      @try {
        [provider
            authenticateWithRequest:request
                         completion:^(FSLAuthenticationResult *_Nullable verified,
                                      NSError *_Nullable providerError) {
                           if (once->load()) {
                             return;
                           }
                           dispatch_async(self->_ioQueue, ^{
                             if (providerError != nil) {
                               finishOnce(nil, providerError);
                               return;
                             }
                             if (verified == nil || verified.expiresAt <= FSLCurrentEpochMillis()) {
                               FSLAuthFailureReason fallbackReason =
                                   (verified != nil && [intent isEqualToString:@"refresh"])
                                       ? FSLAuthFailureReasonRefreshExpired
                                       : FSLAuthFailureReasonUnknown;
                               finishOnce(nil, FSLMakeAuthRejectedError(
                                                   fallbackReason,
                                                   @"Authentication rejected or expired"));
                               return;
                             }
                             NSError *commitErr = nil;
                             FSLSnapshot *updated = nil;
                             if ([intent isEqualToString:@"refresh"]) {
                               NSString *currentAccount = self->_owner.snapshot.accountId;
                               if (currentAccount == nil ||
                                   ![currentAccount isEqualToString:verified.accountId]) {
                                 finishOnce(nil,
                                            FSLMakeError(FSLErrorStale,
                                                         @"Refresh account mismatch or stale"));
                                 return;
                               }
                               updated = [self->_owner refreshWithCapture:capture
                                                              credentials:verified.credentials
                                                                expiresAt:verified.expiresAt
                                                                    error:&commitErr];
                             } else {
                               updated = [self->_owner loginWithCapture:capture
                                                              accountId:verified.accountId
                                                            credentials:verified.credentials
                                                              expiresAt:verified.expiresAt
                                                                  error:&commitErr];
                             }
                             finishOnce(updated, commitErr);
                           });
                         }];
      } @catch (NSException *exception) {
        finishOnce(nil, FSLMakeError(FSLErrorUnavailable,
                                     exception.reason ?: @"Authentication provider threw"));
      }
    });
  });
}

- (void)loginWithRealm:(FSLRealm *)realm
         accountIdHint:(nullable NSString *)accountIdHint
            completion:
                (void (^)(FSLSnapshot *_Nullable snapshot, NSError *_Nullable error))completion {
  [self authenticateWithRealm:realm
                       intent:@"login"
                accountIdHint:accountIdHint
                   completion:completion];
}

- (void)refreshWithRealm:(FSLRealm *)realm
              completion:
                  (void (^)(FSLSnapshot *_Nullable snapshot, NSError *_Nullable error))completion {
  [self authenticateWithRealm:realm intent:@"refresh" accountIdHint:nil completion:completion];
}

- (nullable FSLSnapshot *)logoutWithRealm:(FSLRealm *)realm
                                    error:(NSError *_Nullable *_Nullable)error {
  if ([_authority captureRealm:realm error:error] == nil) {
    return nil;
  }
  return [_owner logoutWithError:error];
}

- (nullable FSLSnapshot *)switchRealm:(FSLRealm *)realm
                        toEnvironment:(NSString *)environment
                                error:(NSError *_Nullable *_Nullable)error {
  if ([_authority captureRealm:realm error:error] == nil) {
    return nil;
  }
  return [_owner switchEnvironment:environment error:error];
}

- (nullable NSString *)storageGetWithRealm:(FSLRealm *)realm
                                       key:(NSString *)key
                                     found:(BOOL *_Nullable)found
                                     error:(NSError *_Nullable *_Nullable)error {
  FSLCapture *capture = [_authority captureRealm:realm error:error];
  if (capture == nil) {
    return nil;
  }
  return [_storage storageGetForCapture:capture
                              authority:_authority
                                    key:key
                                  found:found
                                  error:error];
}

- (BOOL)storageSetWithRealm:(FSLRealm *)realm
                        key:(NSString *)key
                      value:(nullable NSString *)value
                      error:(NSError *_Nullable *_Nullable)error {
  FSLCapture *capture = [_authority captureRealm:realm error:error];
  if (capture == nil) {
    return NO;
  }
  return [_storage storageSetForCapture:capture
                              authority:_authority
                                    key:key
                                  value:value
                                  error:error];
}

- (nullable FSLScopedDocument *)readScopedWithRealm:(FSLRealm *)realm
                                           moduleId:(NSString *)moduleId
                                              error:(NSError *_Nullable *_Nullable)error {
  FSLCapture *capture = [_authority captureRealm:realm error:error];
  if (capture == nil) {
    return nil;
  }
  return [_storage readScopedForCapture:capture authority:_authority moduleId:moduleId error:error];
}

- (BOOL)compareAndSetScopedWithRealm:(FSLRealm *)realm
                            moduleId:(NSString *)moduleId
                     expectedVersion:(int64_t)expectedVersion
                                data:(NSString *)data
                             updated:(BOOL *)updated
                               error:(NSError *_Nullable *_Nullable)error {
  FSLCapture *capture = [_authority captureRealm:realm error:error];
  if (capture == nil) {
    return NO;
  }
  return [_storage compareAndSetScopedForCapture:capture
                                       authority:_authority
                                        moduleId:moduleId
                                 expectedVersion:expectedVersion
                                            data:data
                                         updated:updated
                                           error:error];
}

- (void)networkRequestWithRealm:(FSLRealm *)realm
                            url:(NSString *)urlString
                         method:(NSString *)method
                           body:(nullable NSString *)body
                        headers:(nullable NSDictionary<NSString *, NSString *> *)headers
                  authenticated:(BOOL)authenticated
                       download:(BOOL)download
                      requestId:(nullable NSString *)requestId
                     completion:(void (^)(FSLNetworkResult *_Nullable result,
                                          NSError *_Nullable error))completion {
  NSError *captureError = nil;
  FSLCapture *capture = [_authority captureRealm:realm error:&captureError];
  if (capture == nil) {
    completion(nil, captureError);
    return;
  }
  NSURL *url = [urlString isKindOfClass:NSString.class] ? [NSURL URLWithString:urlString] : nil;
  if (url == nil || url.scheme.length == 0 || url.host.length == 0) {
    completion(nil, FSLMakeError(FSLErrorProtocol, @"Invalid request URL"));
    return;
  }
  BOOL allowedTransport = _configuration.transportPolicy != nil
                              ? _configuration.transportPolicy(url)
                              : [url.scheme.lowercaseString isEqualToString:@"https"];
  if (!allowedTransport) {
    completion(nil, FSLMakeError(FSLErrorProtocol, @"Transport policy rejected URL scheme"));
    return;
  }
  if (!FSLIsValidIdentifierToken(method, 16, NO)) {
    completion(nil, FSLMakeError(FSLErrorProtocol, @"Invalid HTTP method"));
    return;
  }
  if (requestId != nil && !FSLIsValidIdentifierToken(requestId, kFSLMaxRequestIdLength, NO)) {
    completion(nil, FSLMakeError(FSLErrorProtocol, @"Invalid requestId"));
    return;
  }

  NSMutableDictionary<NSString *, NSString *> *effectiveHeaders = [NSMutableDictionary dictionary];
  for (id key in headers ?: @{}) {
    id val = headers[key];
    if (![key isKindOfClass:NSString.class] || ![val isKindOfClass:NSString.class]) {
      completion(nil, FSLMakeError(FSLErrorProtocol, @"Headers must be string-to-string"));
      return;
    }
    if (authenticated && [((NSString *)key).lowercaseString isEqualToString:@"authorization"]) {
      // Never allow JS-supplied Authorization headers on authenticated requests.
      continue;
    }
    effectiveHeaders[(NSString *)key] = (NSString *)val;
  }

  // Must precede enterCapture: so a worker draining under cleanup never waits for credentials.
  if (authenticated) {
    NSString *configuredOrigin = _configuration.origin;
    if (configuredOrigin.length > 0 && !FSLURLMatchesOrigin(url, configuredOrigin)) {
      NSError *originErr = FSLMakeError(FSLErrorProtocol, @"Authenticated request origin mismatch");
      completion(nil, originErr);
      return;
    }
    FSLSnapshot *snap = _owner.snapshot;
    if (snap.expiresAt == nil) {
      completion(nil, FSLMakeError(FSLErrorStale, @"Session is not authenticated"));
      return;
    }
    if (snap.expiresAt.longLongValue <= FSLCurrentEpochMillis()) {
      completion(nil, FSLMakeError(FSLErrorAuthExpired, @"Session credentials have expired"));
      return;
    }
    NSError *credError = nil;
    FSLCredentials *creds = [_authority credentialsForCapture:capture error:&credError];
    if (creds == nil) {
      completion(nil, credError ?: FSLMakeError(FSLErrorStale, @"Credentials unavailable"));
      return;
    }
    effectiveHeaders[@"Authorization"] =
        [NSString stringWithFormat:@"Bearer %@", creds.accessToken];
  }

  auto active = std::make_shared<FSLActiveRequest>();
  std::string requestKey;
  if (requestId != nil) {
    requestKey = requestId.UTF8String;
    std::lock_guard<std::mutex> lock(_requestsMutex);
    if (_inFlightRequests.find(requestKey) != _inFlightRequests.end()) {
      completion(nil, FSLMakeError(FSLErrorProtocol, @"Duplicate active requestId"));
      return;
    }
    _inFlightRequests[requestKey] = active;
  }

  NSError *leaseError = nil;
  FSLLease *lease = [_authority enterCapture:capture
                               cancelHandler:^{
                                 id<FSLNetworkCancellation> token = nil;
                                 {
                                   std::lock_guard<std::mutex> lock(active->mutex);
                                   active->cancelled = true;
                                   token = active->cancellation;
                                 }
                                 [token cancel];
                               }
                                       error:&leaseError];
  if (lease == nil) {
    if (!requestKey.empty()) {
      std::lock_guard<std::mutex> lock(_requestsMutex);
      auto it = _inFlightRequests.find(requestKey);
      if (it != _inFlightRequests.end() && it->second == active) {
        _inFlightRequests.erase(it);
      }
    }
    completion(nil, leaseError);
    return;
  }

  NSString *downloadDir =
      download ? [_transfers namespaceDirectoryForIdentity:capture.identity] : nil;
  FSLNetworkRequest *netReq = [[FSLNetworkRequest alloc] initWithURL:url
                                                              method:method.uppercaseString
                                                                body:body
                                                             headers:effectiveHeaders
                                                            download:download
                                                   downloadDirectory:downloadDir
                                                           requestId:requestId];

  auto completedOnce = std::make_shared<std::atomic<bool>>(false);
  __weak FSLServices *weakSelf = self;
  id<FSLNetworkCancellation> token = [_networkExecutor
      executeRequest:netReq
          completion:^(FSLNetworkResult *_Nullable result, NSError *_Nullable execError) {
            bool expected = false;
            if (!completedOnce->compare_exchange_strong(expected, true)) {
              return;
            }
            [lease close];

            FSLServices *strongSelf = weakSelf;
            if (strongSelf != nil && !requestKey.empty()) {
              std::lock_guard<std::mutex> lock(strongSelf->_requestsMutex);
              auto it = strongSelf->_inFlightRequests.find(requestKey);
              if (it != strongSelf->_inFlightRequests.end() && it->second == active) {
                strongSelf->_inFlightRequests.erase(it);
              }
            }

            bool wasCancelled = false;
            {
              std::lock_guard<std::mutex> lock(active->mutex);
              wasCancelled = active->cancelled;
              active->drained = true;
            }
            active->cv.notify_all();

            if (wasCancelled) {
              completion(nil, FSLMakeError(FSLErrorStale, @"Network request was cancelled"));
              return;
            }
            if (strongSelf == nil) {
              completion(nil, FSLMakeError(FSLErrorStale, @"Session services deallocated"));
              return;
            }
            NSError *staleErr = nil;
            if (![strongSelf->_authority assertCurrentCapture:capture error:&staleErr]) {
              completion(nil, staleErr);
              return;
            }
            completion(result, execError);
          }];

  bool alreadyCancelled = false;
  {
    std::lock_guard<std::mutex> lock(active->mutex);
    active->cancellation = token;
    alreadyCancelled = active->cancelled;
  }
  if (alreadyCancelled) {
    [token cancel];
  }
}

- (BOOL)cancelNetworkRequestWithRealm:(FSLRealm *)realm
                            requestId:(NSString *)requestId
                            cancelled:(BOOL *_Nullable)cancelled
                                error:(NSError *_Nullable *_Nullable)error {
  if (cancelled != NULL) {
    *cancelled = NO;
  }
  if ([_authority captureRealm:realm error:error] == nil) {
    return NO;
  }
  if (!FSLIsValidIdentifierToken(requestId, kFSLMaxRequestIdLength, NO)) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorProtocol, @"Invalid requestId");
    }
    return NO;
  }

  std::shared_ptr<FSLActiveRequest> active;
  {
    std::lock_guard<std::mutex> lock(_requestsMutex);
    auto it = _inFlightRequests.find(requestId.UTF8String);
    if (it != _inFlightRequests.end()) {
      active = it->second;
    }
  }
  if (!active) {
    if (cancelled != NULL) {
      *cancelled = NO;
    }
    return YES;
  }

  id<FSLNetworkCancellation> token = nil;
  {
    std::lock_guard<std::mutex> lock(active->mutex);
    active->cancelled = true;
    token = active->cancellation;
  }
  [token cancel];

  auto timeout = std::chrono::duration_cast<std::chrono::steady_clock::duration>(
      std::chrono::duration<double>(kFSLDefaultCancelDrainTimeoutSeconds));
  auto deadline = std::chrono::steady_clock::now() + timeout;
  std::unique_lock<std::mutex> lock(active->mutex);
  bool drained = active->cv.wait_until(lock, deadline, [&]() { return active->drained; });
  if (!drained) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorUnavailable, @"Timed out waiting for cancelled request drain");
    }
    return NO;
  }
  if (cancelled != NULL) {
    *cancelled = YES;
  }
  return YES;
}

- (void)revokeAndDrainRealmIfCurrent:(nullable FSLRealm *)realm {
  if (realm == nil) {
    return;
  }
  dispatch_async(_ioQueue, ^{
    NSError *err = nil;
    if ([self->_authority captureRealm:realm error:&err] != nil) {
      [self->_owner revokeRealm];
      [self->_authority revokeAndDrainWithError:nil];
    }
  });
}

@end

#pragma mark - FSLHost Singleton

namespace {
std::mutex gFSLHostMutex;
FSLHostConfiguration *gFSLHostConfig = nil;
FSLServices *gFSLHostServices = nil;
} // namespace

@implementation FSLHost

+ (BOOL)installWithConfiguration:(FSLHostConfiguration *)configuration
                           error:(NSError *_Nullable *_Nullable)error {
  if (configuration == nil || configuration.rootDirectory.length == 0) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorProtocol, @"Host configuration is invalid");
    }
    return NO;
  }
  NSString *rawOrigin = configuration.networkOrigin;
  NSString *canonicalOrigin = nil;
  if (rawOrigin != nil) {
    canonicalOrigin = FSLCanonicalizeNetworkOrigin(rawOrigin, configuration.transportPolicy);
    if (canonicalOrigin == nil) {
      if (error != NULL) {
        *error = FSLMakeError(FSLErrorProtocol, @"Invalid host networkOrigin");
      }
      return NO;
    }
  }
  std::lock_guard<std::mutex> lock(gFSLHostMutex);
  if (gFSLHostConfig != nil) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorUnavailable, @"FSLHost is already installed");
    }
    return NO;
  }
  gFSLHostConfig =
      [[FSLHostConfiguration alloc] initWithRootDirectory:configuration.rootDirectory
                                                   origin:canonicalOrigin
                                   authenticationProvider:configuration.authenticationProvider
                                          networkExecutor:configuration.networkExecutor
                                          transportPolicy:configuration.transportPolicy
                                 additionalCleanupDomains:configuration.additionalCleanupDomains];
  return YES;
}

+ (BOOL)isInstalled {
  std::lock_guard<std::mutex> lock(gFSLHostMutex);
  return gFSLHostConfig != nil;
}

+ (nullable NSString *)networkOrigin {
  std::lock_guard<std::mutex> lock(gFSLHostMutex);
  return gFSLHostConfig.networkOrigin;
}

+ (void)resetForTesting {
  std::lock_guard<std::mutex> lock(gFSLHostMutex);
  gFSLHostConfig = nil;
  gFSLHostServices = nil;
}

+ (nullable FSLServices *)servicesForEnvironment:(NSString *)environment
                                           error:(NSError *_Nullable *_Nullable)error {
  std::lock_guard<std::mutex> lock(gFSLHostMutex);
  if (gFSLHostServices != nil) {
    return gFSLHostServices;
  }
  if (gFSLHostConfig == nil) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorUnavailable, @"FSLHost is not installed");
    }
    return nil;
  }
  FSLServices *services = [[FSLServices alloc] initWithConfiguration:gFSLHostConfig
                                                         environment:environment
                                                               error:error];
  if (services != nil) {
    gFSLHostServices = services;
  }
  return services;
}

@end
