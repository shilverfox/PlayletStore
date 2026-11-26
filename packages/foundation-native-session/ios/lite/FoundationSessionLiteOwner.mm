#import "FoundationSessionLiteOwner.h"

#import <CommonCrypto/CommonDigest.h>
#import <Security/Security.h>
#import <TargetConditionals.h>

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <errno.h>
#include <fcntl.h>
#include <math.h>
#include <mutex>
#include <sys/stat.h>
#include <unistd.h>
#include <unordered_map>
#include <vector>

NSString *const FSLErrorDomain = @"org.foundation.session.lite";
NSString *const FSLAuthFailureReasonKey = @"reasonCode";

FSLAuthFailureReason const FSLAuthFailureReasonInvalidCredentials = @"INVALID_CREDENTIALS";
FSLAuthFailureReason const FSLAuthFailureReasonRefreshExpired = @"REFRESH_EXPIRED";
FSLAuthFailureReason const FSLAuthFailureReasonNetworkError = @"NETWORK_ERROR";
FSLAuthFailureReason const FSLAuthFailureReasonCancelled = @"CANCELLED";
FSLAuthFailureReason const FSLAuthFailureReasonUnknown = @"UNKNOWN";

NSString *const FSLStatusLoading = @"loading";
NSString *const FSLStatusCleaning = @"cleaning";
NSString *const FSLStatusReady = @"ready";
NSString *const FSLStatusBlocked = @"blocked";

static const int64_t kFSLMaxSafeInteger = 9007199254740991LL;
static const NSUInteger kFSLMaxStateFileBytes = 262144U;
static const NSInteger kFSLStoreSchemaVersion = 4;

static FSLAuthFailureReason FSLNormalizeAuthFailureReason(NSString *_Nullable raw) {
  if ([raw isEqualToString:FSLAuthFailureReasonInvalidCredentials]) {
    return FSLAuthFailureReasonInvalidCredentials;
  }
  if ([raw isEqualToString:FSLAuthFailureReasonRefreshExpired]) {
    return FSLAuthFailureReasonRefreshExpired;
  }
  if ([raw isEqualToString:FSLAuthFailureReasonNetworkError]) {
    return FSLAuthFailureReasonNetworkError;
  }
  if ([raw isEqualToString:FSLAuthFailureReasonCancelled]) {
    return FSLAuthFailureReasonCancelled;
  }
  return FSLAuthFailureReasonUnknown;
}

NSError *FSLMakeError(FSLErrorCode code, NSString *message) {
  return [NSError errorWithDomain:FSLErrorDomain
                             code:code
                         userInfo:@{NSLocalizedDescriptionKey : message ?: @"Session Lite error"}];
}

NSError *FSLMakeAuthRejectedError(FSLAuthFailureReason _Nullable reasonCode,
                                  NSString *_Nullable message) {
  FSLAuthFailureReason normalized = FSLNormalizeAuthFailureReason(reasonCode);
  return [NSError errorWithDomain:FSLErrorDomain
                             code:FSLErrorAuthRejected
                         userInfo:@{
                           NSLocalizedDescriptionKey :
                               message ?: @"Authentication rejected",
                           FSLAuthFailureReasonKey : normalized,
                         }];
}

FSLAuthFailureReason FSLAuthFailureReasonFromError(NSError *_Nullable error) {
  id raw = error.userInfo[FSLAuthFailureReasonKey];
  if ([raw isKindOfClass:NSString.class]) {
    return FSLNormalizeAuthFailureReason((NSString *)raw);
  }
  return FSLAuthFailureReasonUnknown;
}

NSString *FSLErrorCodeString(NSError *_Nullable error) {
  if (error == nil || ![error.domain isEqualToString:FSLErrorDomain]) {
    return @"E_LITE_UNAVAILABLE";
  }
  switch ((FSLErrorCode)error.code) {
  case FSLErrorStale:
    return @"E_LITE_STALE";
  case FSLErrorAuthRequired:
    return @"E_AUTHENTICATION_PROVIDER_REQUIRED";
  case FSLErrorAuthRejected:
    return @"E_AUTHENTICATION_REJECTED";
  case FSLErrorAuthExpired:
    return @"E_AUTHENTICATION_EXPIRED";
  case FSLErrorRegistrationClosed:
    return @"E_LITE_REGISTRATION_CLOSED";
  case FSLErrorProtocol:
    return @"E_LITE_REQUEST";
  case FSLErrorCorrupt:
    return @"E_LITE_CORRUPT";
  case FSLErrorUnavailable:
  default:
    return @"E_LITE_UNAVAILABLE";
  }
}

BOOL FSLIsValidEnvironment(NSString *_Nullable environment) {
  if (![environment isKindOfClass:NSString.class]) {
    return NO;
  }
  return [environment isEqualToString:@"development"] || [environment isEqualToString:@"staging"] ||
         [environment isEqualToString:@"production"];
}

NSString *FSLRandomUUIDString(void) {
  uint8_t bytes[16];
  if (SecRandomCopyBytes(kSecRandomDefault, sizeof(bytes), bytes) != errSecSuccess) {
    return [[NSUUID UUID].UUIDString lowercaseString];
  }
  bytes[6] = (uint8_t)((bytes[6] & 0x0fU) | 0x40U);
  bytes[8] = (uint8_t)((bytes[8] & 0x3fU) | 0x80U);
  return [NSString stringWithFormat:@"%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-"
                                     "%02x%02x%02x%02x%02x%02x",
                                    bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5],
                                    bytes[6], bytes[7], bytes[8], bytes[9], bytes[10], bytes[11],
                                    bytes[12], bytes[13], bytes[14], bytes[15]];
}

int64_t FSLCurrentEpochMillis(void) {
  return (int64_t)(NSDate.date.timeIntervalSince1970 * 1000.0);
}

NSString *FSLSHA256HexFromData(NSData *data) {
  unsigned char digest[CC_SHA256_DIGEST_LENGTH];
  CC_SHA256(data.bytes, (CC_LONG)data.length, digest);
  NSMutableString *hex = [NSMutableString stringWithCapacity:CC_SHA256_DIGEST_LENGTH * 2];
  for (NSUInteger i = 0; i < CC_SHA256_DIGEST_LENGTH; i++) {
    [hex appendFormat:@"%02x", digest[i]];
  }
  return [hex copy];
}

NSString *FSLSHA256HexFromString(NSString *string) {
  NSData *utf8 = [string dataUsingEncoding:NSUTF8StringEncoding] ?: [NSData data];
  return FSLSHA256HexFromData(utf8);
}

NSString *FSLIdentityNamespace(FSLIdentity *identity) {
  NSString *raw = [NSString stringWithFormat:@"%@\n%@\n%lld", identity.installation,
                                             identity.environment, identity.generation];
  return FSLSHA256HexFromString(raw);
}

static BOOL FSLIsValidString(id _Nullable value, NSUInteger maxLength) {
  if (![value isKindOfClass:NSString.class]) {
    return NO;
  }
  NSString *str = (NSString *)value;
  if (str.length == 0 || str.length > maxLength) {
    return NO;
  }
  for (NSUInteger i = 0; i < str.length; i++) {
    unichar c = [str characterAtIndex:i];
    if (c < 0x20) {
      return NO;
    }
  }
  return YES;
}

static BOOL FSLIsLowercaseUUID(NSString *value) {
  if (!FSLIsValidString(value, 36) || value.length != 36) {
    return NO;
  }
  for (NSUInteger i = 0; i < 36; i++) {
    unichar c = [value characterAtIndex:i];
    if (i == 8 || i == 13 || i == 18 || i == 23) {
      if (c != '-') {
        return NO;
      }
    } else if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) {
      return NO;
    }
  }
  return YES;
}

static BOOL FSLParseSafeInt64(id _Nullable value, int64_t minValue, int64_t *outValue) {
  if (![value isKindOfClass:NSNumber.class]) {
    return NO;
  }
  if (CFGetTypeID((__bridge CFTypeRef)value) == CFBooleanGetTypeID()) {
    return NO;
  }
  double d = [(NSNumber *)value doubleValue];
  if (!isfinite(d) || floor(d) != d || d < (double)minValue || d > (double)kFSLMaxSafeInteger) {
    return NO;
  }
  int64_t n = [(NSNumber *)value longLongValue];
  if (n < minValue || n > kFSLMaxSafeInteger) {
    return NO;
  }
  if (outValue != NULL) {
    *outValue = n;
  }
  return YES;
}

static BOOL FSLHasExactKeys(NSDictionary *dict, NSArray<NSString *> *expectedKeys) {
  if (![dict isKindOfClass:NSDictionary.class]) {
    return NO;
  }
  if (dict.count != expectedKeys.count) {
    return NO;
  }
  for (NSString *key in expectedKeys) {
    if (dict[key] == nil) {
      return NO;
    }
  }
  return YES;
}

static void FSLApplyFileProtectionIfSupported(NSString *path) {
#if TARGET_OS_IPHONE
  NSDictionary<NSFileAttributeKey, id> *attrs = @{
    NSFileProtectionKey : NSFileProtectionCompleteUntilFirstUserAuthentication,
  };
  [[NSFileManager defaultManager] setAttributes:attrs ofItemAtPath:path error:nil];
#else
  (void)path;
#endif
}

BOOL FSLEnsureSecureDirectory(NSString *directory, NSError *_Nullable *_Nullable error) {
  if (directory.length == 0) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorUnavailable, @"Directory path is empty");
    }
    return NO;
  }
  NSFileManager *fm = [NSFileManager defaultManager];
  BOOL isDir = NO;
  if ([fm fileExistsAtPath:directory isDirectory:&isDir]) {
    if (!isDir) {
      if (error != NULL) {
        *error = FSLMakeError(FSLErrorUnavailable, @"Path exists and is not a directory");
      }
      return NO;
    }
  } else {
    NSError *mkdirError = nil;
    NSDictionary<NSFileAttributeKey, id> *attrs = @{NSFilePosixPermissions : @(0700)};
    if (![fm createDirectoryAtPath:directory
            withIntermediateDirectories:YES
                             attributes:attrs
                                  error:&mkdirError]) {
      if (error != NULL) {
        *error = FSLMakeError(FSLErrorUnavailable,
                              mkdirError.localizedDescription ?: @"Failed to create directory");
      }
      return NO;
    }
  }
  if (chmod(directory.fileSystemRepresentation, 0700) != 0) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorUnavailable, @"Failed to enforce 0700 directory permissions");
    }
    return NO;
  }
  FSLApplyFileProtectionIfSupported(directory);
  return YES;
}

BOOL FSLSyncDirectory(NSString *directory, NSError *_Nullable *_Nullable error) {
  int fd = open(directory.fileSystemRepresentation, O_RDONLY);
  if (fd < 0) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorUnavailable, @"Failed to open directory for fsync");
    }
    return NO;
  }
  struct stat st;
  BOOL ok = (fstat(fd, &st) == 0 && S_ISDIR(st.st_mode) && fsync(fd) == 0);
  int savedErrno = errno;
  close(fd);
  if (!ok) {
    if (error != NULL) {
      *error = FSLMakeError(
          FSLErrorUnavailable,
          [NSString stringWithFormat:@"Directory fsync failed (errno=%d)", savedErrno]);
    }
    return NO;
  }
  return YES;
}

BOOL FSLWriteFileAtomically(NSData *data, NSString *targetPath, NSString *tempPrefix,
                            BOOL *_Nullable renamed, NSError *_Nullable *_Nullable error) {
  if (renamed != NULL) {
    *renamed = NO;
  }
  NSString *directory = [targetPath stringByDeletingLastPathComponent];
  if (!FSLEnsureSecureDirectory(directory, error)) {
    return NO;
  }
  NSString *tempName = [NSString stringWithFormat:@"%@.%@.tmp", tempPrefix, FSLRandomUUIDString()];
  NSString *tempPath = [directory stringByAppendingPathComponent:tempName];
  const char *tempCStr = tempPath.fileSystemRepresentation;
  int fd = open(tempCStr, O_WRONLY | O_CREAT | O_EXCL, 0600);
  if (fd < 0) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorUnavailable, @"Failed to create temporary file");
    }
    return NO;
  }
  const uint8_t *bytes = (const uint8_t *)data.bytes;
  NSUInteger total = data.length;
  NSUInteger written = 0;
  BOOL writeOk = YES;
  while (written < total) {
    ssize_t n = write(fd, bytes + written, total - written);
    if (n < 0) {
      if (errno == EINTR) {
        continue;
      }
      writeOk = NO;
      break;
    }
    written += (NSUInteger)n;
  }
  if (writeOk && fsync(fd) != 0) {
    writeOk = NO;
  }
  int closeResult = close(fd);
  if (!writeOk || closeResult != 0) {
    unlink(tempCStr);
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorUnavailable, @"Failed writing or syncing temporary file");
    }
    return NO;
  }
  FSLApplyFileProtectionIfSupported(tempPath);
  if (rename(tempCStr, targetPath.fileSystemRepresentation) != 0) {
    unlink(tempCStr);
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorUnavailable, @"Atomic rename failed");
    }
    return NO;
  }
  if (renamed != NULL) {
    *renamed = YES;
  }
  if (!FSLSyncDirectory(directory, error)) {
    return NO;
  }
  return YES;
}

#pragma mark - Value Types

@implementation FSLIdentity

- (instancetype)initWithInstallation:(NSString *)installation
                         environment:(NSString *)environment
                          generation:(int64_t)generation {
  self = [super init];
  if (self != nil) {
    _installation = [installation copy];
    _environment = [environment copy];
    _generation = generation;
  }
  return self;
}

- (NSString *)namespaceKey {
  return FSLIdentityNamespace(self);
}

- (id)copyWithZone:(NSZone *)zone {
  return self;
}

- (BOOL)isEqual:(id)object {
  if (self == object) {
    return YES;
  }
  if (![object isKindOfClass:FSLIdentity.class]) {
    return NO;
  }
  FSLIdentity *other = (FSLIdentity *)object;
  return _generation == other->_generation &&
         [_installation isEqualToString:other->_installation] &&
         [_environment isEqualToString:other->_environment];
}

- (NSUInteger)hash {
  return _installation.hash ^ _environment.hash ^ (NSUInteger)_generation;
}

- (NSString *)description {
  return [NSString stringWithFormat:@"FSLIdentity(installation=%@, env=%@, gen=%lld)",
                                    _installation, _environment, _generation];
}

@end

@implementation FSLRealm

- (instancetype)initWithProcessNonce:(NSString *)processNonce realmId:(NSString *)realmId {
  self = [super init];
  if (self != nil) {
    _processNonce = [processNonce copy];
    _realmId = [realmId copy];
  }
  return self;
}

- (NSDictionary<NSString *, NSString *> *)toDictionary {
  return @{
    @"processNonce" : _processNonce,
    @"realmId" : _realmId,
  };
}

- (id)copyWithZone:(NSZone *)zone {
  return self;
}

- (BOOL)isEqual:(id)object {
  if (self == object) {
    return YES;
  }
  if (![object isKindOfClass:FSLRealm.class]) {
    return NO;
  }
  FSLRealm *other = (FSLRealm *)object;
  return [_processNonce isEqualToString:other->_processNonce] &&
         [_realmId isEqualToString:other->_realmId];
}

- (NSUInteger)hash {
  return _processNonce.hash ^ _realmId.hash;
}

@end

@implementation FSLCapture

- (instancetype)initWithIdentity:(FSLIdentity *)identity realm:(FSLRealm *)realm {
  self = [super init];
  if (self != nil) {
    _identity = identity;
    _realm = realm;
  }
  return self;
}

- (id)copyWithZone:(NSZone *)zone {
  return self;
}

- (BOOL)isEqual:(id)object {
  if (self == object) {
    return YES;
  }
  if (![object isKindOfClass:FSLCapture.class]) {
    return NO;
  }
  FSLCapture *other = (FSLCapture *)object;
  return [_identity isEqual:other->_identity] && [_realm isEqual:other->_realm];
}

- (NSUInteger)hash {
  return _identity.hash ^ _realm.hash;
}

@end

@implementation FSLCredentials

- (instancetype)initWithAccessToken:(NSString *)accessToken refreshToken:(NSString *)refreshToken {
  self = [super init];
  if (self != nil) {
    _accessToken = [accessToken copy];
    _refreshToken = [refreshToken copy];
  }
  return self;
}

- (id)copyWithZone:(NSZone *)zone {
  return self;
}

- (BOOL)isEqual:(id)object {
  if (self == object) {
    return YES;
  }
  if (![object isKindOfClass:FSLCredentials.class]) {
    return NO;
  }
  FSLCredentials *other = (FSLCredentials *)object;
  return [_accessToken isEqualToString:other->_accessToken] &&
         [_refreshToken isEqualToString:other->_refreshToken];
}

- (NSUInteger)hash {
  return _accessToken.hash ^ _refreshToken.hash;
}

- (NSString *)description {
  return @"FSLCredentials(REDACTED)";
}

- (NSString *)debugDescription {
  return @"FSLCredentials(REDACTED)";
}

@end

@implementation FSLSnapshot

- (instancetype)initWithStatus:(NSString *)status
                      identity:(nullable FSLIdentity *)identity
                     accountId:(nullable NSString *)accountId
                     expiresAt:(nullable NSNumber *)expiresAt
                         error:(nullable NSString *)error {
  self = [super init];
  if (self != nil) {
    _status = [status copy];
    _identity = identity;
    _accountId = [accountId copy];
    _expiresAt = [expiresAt copy];
    _error = [error copy];
  }
  return self;
}

- (NSDictionary<NSString *, id> *)toPublicDictionary {
  return @{
    @"status" : _status,
    @"installation" : _identity != nil ? _identity.installation : NSNull.null,
    @"environment" : _identity != nil ? _identity.environment : NSNull.null,
    @"generation" : _identity != nil ? @(_identity.generation) : NSNull.null,
    @"accountId" : _accountId != nil ? _accountId : NSNull.null,
    @"expiresAt" : _expiresAt != nil ? _expiresAt : NSNull.null,
  };
}

- (id)copyWithZone:(NSZone *)zone {
  return self;
}

@end

@implementation FSLPersistedState

- (instancetype)initWithIdentity:(FSLIdentity *)identity
                       accountId:(nullable NSString *)accountId
                     credentials:(nullable FSLCredentials *)credentials
                       expiresAt:(nullable NSNumber *)expiresAt
                  pendingCleanup:(nullable NSNumber *)pendingCleanup {
  self = [super init];
  if (self != nil) {
    _identity = identity;
    _accountId = [accountId copy];
    _credentials = credentials;
    _expiresAt = [expiresAt copy];
    _pendingCleanup = [pendingCleanup copy];
  }
  return self;
}

- (id)copyWithZone:(NSZone *)zone {
  return self;
}

- (NSString *)description {
  return @"FSLPersistedState(REDACTED)";
}

- (NSString *)debugDescription {
  return @"FSLPersistedState(REDACTED)";
}

@end

@implementation FSLScopedDocument

- (instancetype)initWithVersion:(int64_t)version data:(nullable NSString *)data {
  self = [super init];
  if (self != nil) {
    _version = version;
    _data = [data copy];
  }
  return self;
}

- (NSDictionary<NSString *, id> *)toDictionary {
  return @{
    @"version" : @(_version),
    @"data" : _data != nil ? _data : NSNull.null,
  };
}

- (id)copyWithZone:(NSZone *)zone {
  return self;
}

@end

@implementation FSLNetworkRequest

- (instancetype)initWithURL:(NSURL *)url
                     method:(NSString *)method
                       body:(nullable NSString *)body
                    headers:(NSDictionary<NSString *, NSString *> *)headers
                   download:(BOOL)download
          downloadDirectory:(nullable NSString *)downloadDirectory
                  requestId:(nullable NSString *)requestId {
  self = [super init];
  if (self != nil) {
    _url = [url copy];
    _method = [method copy];
    _body = [body copy];
    _headers = [headers copy];
    _download = download;
    _downloadDirectory = [downloadDirectory copy];
    _requestId = [requestId copy];
  }
  return self;
}

@end

@implementation FSLNetworkResult

- (instancetype)initWithStatus:(NSInteger)status
                          body:(nullable NSString *)body
                        handle:(nullable NSString *)handle
                         bytes:(int64_t)bytes
                       headers:(NSDictionary<NSString *, NSString *> *)headers
                        sha256:(nullable NSString *)sha256 {
  self = [super init];
  if (self != nil) {
    _status = status;
    _body = [body copy];
    _handle = [handle copy];
    _bytes = bytes;
    _headers = [headers copy];
    _sha256 = [sha256 copy];
  }
  return self;
}

- (NSDictionary<NSString *, id> *)toDictionary {
  return @{
    @"status" : @(_status),
    @"body" : _body != nil ? _body : NSNull.null,
    @"handle" : _handle != nil ? _handle : NSNull.null,
    @"bytes" : @(_bytes),
    @"headers" : _headers ?: @{},
    @"sha256" : _sha256 != nil ? _sha256 : NSNull.null,
  };
}

- (id)copyWithZone:(NSZone *)zone {
  return self;
}

@end

@implementation FSLAuthenticationRequest

- (instancetype)initWithIntent:(NSString *)intent
                      identity:(FSLIdentity *)identity
                 accountIdHint:(nullable NSString *)accountIdHint
                   credentials:(nullable FSLCredentials *)credentials {
  self = [super init];
  if (self != nil) {
    _intent = [intent copy];
    _identity = identity;
    _accountIdHint = [accountIdHint copy];
    _credentials = credentials;
  }
  return self;
}

- (NSString *)description {
  return @"FSLAuthenticationRequest(REDACTED)";
}

- (NSString *)debugDescription {
  return @"FSLAuthenticationRequest(REDACTED)";
}

@end

@implementation FSLAuthenticationResult

- (instancetype)initWithAccountId:(NSString *)accountId
                      credentials:(FSLCredentials *)credentials
                        expiresAt:(int64_t)expiresAt {
  self = [super init];
  if (self != nil) {
    _accountId = [accountId copy];
    _credentials = credentials;
    _expiresAt = expiresAt;
  }
  return self;
}

- (NSString *)description {
  return @"FSLAuthenticationResult(REDACTED)";
}

- (NSString *)debugDescription {
  return @"FSLAuthenticationResult(REDACTED)";
}

@end

#pragma mark - State Codec & FSLFileStateStore

static BOOL FSLValidatePersistedState(FSLPersistedState *state,
                                      NSError *_Nullable *_Nullable error) {
  if (state == nil || state.identity == nil) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorCorrupt, @"Missing identity");
    }
    return NO;
  }
  if (!FSLIsLowercaseUUID(state.identity.installation) ||
      !FSLIsValidEnvironment(state.identity.environment) || state.identity.generation < 0 ||
      state.identity.generation > kFSLMaxSafeInteger) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorCorrupt, @"Malformed identity");
    }
    return NO;
  }
  BOOL hasAccount = state.accountId != nil;
  BOOL hasCredentials = state.credentials != nil;
  BOOL hasExpiry = state.expiresAt != nil;
  if (hasAccount != hasCredentials || hasAccount != hasExpiry) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorCorrupt, @"Inconsistent authenticated state fields");
    }
    return NO;
  }
  if (hasAccount) {
    int64_t expiryVal = 0;
    if (!FSLIsValidString(state.accountId, 512) ||
        !FSLIsValidString(state.credentials.accessToken, 16384) ||
        !FSLIsValidString(state.credentials.refreshToken, 16384) ||
        !FSLParseSafeInt64(state.expiresAt, 1, &expiryVal)) {
      if (error != NULL) {
        *error = FSLMakeError(FSLErrorCorrupt, @"Invalid account or credentials");
      }
      return NO;
    }
  }
  if (state.pendingCleanup != nil) {
    int64_t pendingVal = 0;
    if (!FSLParseSafeInt64(state.pendingCleanup, 0, &pendingVal) ||
        pendingVal != state.identity.generation) {
      if (error != NULL) {
        *error = FSLMakeError(FSLErrorCorrupt, @"Invalid pendingCleanup generation");
      }
      return NO;
    }
  }
  return YES;
}

static NSData *_Nullable FSLEncodePersistedState(FSLPersistedState *state,
                                                 NSError *_Nullable *_Nullable error) {
  if (!FSLValidatePersistedState(state, error)) {
    return nil;
  }
  id credentialsObj = NSNull.null;
  if (state.credentials != nil) {
    credentialsObj = @{
      @"accessToken" : state.credentials.accessToken,
      @"refreshToken" : state.credentials.refreshToken,
    };
  }
  NSDictionary<NSString *, id> *payload = @{
    @"schema" : @(kFSLStoreSchemaVersion),
    @"installation" : state.identity.installation,
    @"environment" : state.identity.environment,
    @"generation" : @(state.identity.generation),
    @"accountId" : state.accountId ?: NSNull.null,
    @"credentials" : credentialsObj,
    @"expiresAt" : state.expiresAt ?: NSNull.null,
    @"pendingCleanup" : state.pendingCleanup ?: NSNull.null,
  };
  NSError *jsonError = nil;
  NSData *data = [NSJSONSerialization dataWithJSONObject:payload
                                                 options:NSJSONWritingSortedKeys
                                                   error:&jsonError];
  if (data == nil || data.length > kFSLMaxStateFileBytes) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorCorrupt,
                            jsonError.localizedDescription ?: @"Failed to serialize state");
    }
    return nil;
  }
  return data;
}

static FSLPersistedState *_Nullable FSLDecodePersistedState(NSData *data,
                                                            NSError *_Nullable *_Nullable error) {
  if (data == nil || data.length == 0 || data.length > kFSLMaxStateFileBytes) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorCorrupt, @"State payload size out of bounds");
    }
    return nil;
  }
  NSError *jsonError = nil;
  id parsed = [NSJSONSerialization JSONObjectWithData:data options:0 error:&jsonError];
  if (![parsed isKindOfClass:NSDictionary.class]) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorCorrupt, @"State payload is not a JSON object");
    }
    return nil;
  }
  NSDictionary *dict = (NSDictionary *)parsed;
  NSArray<NSString *> *expectedKeys = @[
    @"schema", @"installation", @"environment", @"generation", @"accountId", @"credentials",
    @"expiresAt", @"pendingCleanup"
  ];
  if (!FSLHasExactKeys(dict, expectedKeys)) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorCorrupt, @"State payload has unexpected keys");
    }
    return nil;
  }
  int64_t schema = 0;
  if (!FSLParseSafeInt64(dict[@"schema"], 0, &schema) || schema != kFSLStoreSchemaVersion) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorCorrupt, @"Unsupported state schema version");
    }
    return nil;
  }
  NSString *installation = dict[@"installation"];
  NSString *environment = dict[@"environment"];
  int64_t generation = 0;
  if (!FSLIsLowercaseUUID(installation) || !FSLIsValidEnvironment(environment) ||
      !FSLParseSafeInt64(dict[@"generation"], 0, &generation)) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorCorrupt, @"Corrupt state identity");
    }
    return nil;
  }
  NSString *accountId = nil;
  if (dict[@"accountId"] != NSNull.null) {
    if (!FSLIsValidString(dict[@"accountId"], 512)) {
      if (error != NULL) {
        *error = FSLMakeError(FSLErrorCorrupt, @"Corrupt accountId");
      }
      return nil;
    }
    accountId = dict[@"accountId"];
  }
  FSLCredentials *credentials = nil;
  if (dict[@"credentials"] != NSNull.null) {
    if (![dict[@"credentials"] isKindOfClass:NSDictionary.class]) {
      if (error != NULL) {
        *error = FSLMakeError(FSLErrorCorrupt, @"Corrupt credentials");
      }
      return nil;
    }
    NSDictionary *credDict = dict[@"credentials"];
    if (!FSLHasExactKeys(credDict, @[ @"accessToken", @"refreshToken" ]) ||
        !FSLIsValidString(credDict[@"accessToken"], 16384) ||
        !FSLIsValidString(credDict[@"refreshToken"], 16384)) {
      if (error != NULL) {
        *error = FSLMakeError(FSLErrorCorrupt, @"Corrupt credential fields");
      }
      return nil;
    }
    credentials = [[FSLCredentials alloc] initWithAccessToken:credDict[@"accessToken"]
                                                 refreshToken:credDict[@"refreshToken"]];
  }
  NSNumber *expiresAt = nil;
  if (dict[@"expiresAt"] != NSNull.null) {
    int64_t expiryVal = 0;
    if (!FSLParseSafeInt64(dict[@"expiresAt"], 1, &expiryVal)) {
      if (error != NULL) {
        *error = FSLMakeError(FSLErrorCorrupt, @"Corrupt expiresAt");
      }
      return nil;
    }
    expiresAt = @(expiryVal);
  }
  NSNumber *pendingCleanup = nil;
  if (dict[@"pendingCleanup"] != NSNull.null) {
    int64_t pendingVal = 0;
    if (!FSLParseSafeInt64(dict[@"pendingCleanup"], 0, &pendingVal)) {
      if (error != NULL) {
        *error = FSLMakeError(FSLErrorCorrupt, @"Corrupt pendingCleanup");
      }
      return nil;
    }
    pendingCleanup = @(pendingVal);
  }
  FSLIdentity *identity = [[FSLIdentity alloc] initWithInstallation:installation
                                                        environment:environment
                                                         generation:generation];
  FSLPersistedState *state = [[FSLPersistedState alloc] initWithIdentity:identity
                                                               accountId:accountId
                                                             credentials:credentials
                                                               expiresAt:expiresAt
                                                          pendingCleanup:pendingCleanup];
  if (!FSLValidatePersistedState(state, error)) {
    return nil;
  }
  return state;
}

@implementation FSLFileStateStore

- (instancetype)initWithRootDirectory:(NSString *)rootDirectory {
  self = [super init];
  if (self != nil) {
    _rootDirectory = [rootDirectory copy];
    _stateFilePath = [_rootDirectory stringByAppendingPathComponent:@"state.v4.json"];
  }
  return self;
}

- (nullable FSLPersistedState *)loadWithError:(NSError *_Nullable *_Nullable)error {
  if (error != NULL) {
    *error = nil;
  }
  NSFileManager *fm = [NSFileManager defaultManager];
  BOOL isDir = NO;
  if (![fm fileExistsAtPath:_rootDirectory isDirectory:&isDir]) {
    return nil;
  }
  if (!isDir) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorUnavailable, @"State root is not a directory");
    }
    return nil;
  }
  if (![fm fileExistsAtPath:_stateFilePath isDirectory:&isDir]) {
    return nil;
  }
  if (isDir) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorCorrupt, @"State file path is a directory");
    }
    return nil;
  }
  NSError *readError = nil;
  NSData *raw = [NSData dataWithContentsOfFile:_stateFilePath options:0 error:&readError];
  if (raw == nil) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorUnavailable,
                            readError.localizedDescription ?: @"Failed to read state file");
    }
    return nil;
  }
  return FSLDecodePersistedState(raw, error);
}

- (BOOL)writeState:(FSLPersistedState *)state
           renamed:(BOOL *_Nullable)renamed
             error:(NSError *_Nullable *_Nullable)error {
  NSData *encoded = FSLEncodePersistedState(state, error);
  if (encoded == nil) {
    if (renamed != NULL) {
      *renamed = NO;
    }
    return NO;
  }
  return FSLWriteFileAtomically(encoded, _stateFilePath, @"state.v4.json", renamed, error);
}

- (BOOL)removeTempFilesWithError:(NSError *_Nullable *_Nullable)error {
  NSFileManager *fm = [NSFileManager defaultManager];
  BOOL isDir = NO;
  if (![fm fileExistsAtPath:_rootDirectory isDirectory:&isDir]) {
    return YES;
  }
  if (!isDir) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorUnavailable, @"State root is not a directory");
    }
    return NO;
  }
  NSError *listError = nil;
  NSArray<NSString *> *entries = [fm contentsOfDirectoryAtPath:_rootDirectory error:&listError];
  if (entries == nil) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorUnavailable,
                            listError.localizedDescription ?: @"Failed to list state directory");
    }
    return NO;
  }
  for (NSString *entry in entries) {
    if ([entry hasPrefix:@"state.v4.json."] && [entry hasSuffix:@".tmp"]) {
      NSString *fullPath = [_rootDirectory stringByAppendingPathComponent:entry];
      NSError *removeError = nil;
      if (![fm removeItemAtPath:fullPath error:&removeError]) {
        if (error != NULL) {
          *error = FSLMakeError(FSLErrorUnavailable,
                                removeError.localizedDescription ?: @"Failed to delete temp file");
        }
        return NO;
      }
    }
  }
  return YES;
}

- (BOOL)confirmDurabilityWithError:(NSError *_Nullable *_Nullable)error {
  NSFileManager *fm = [NSFileManager defaultManager];
  if (![fm fileExistsAtPath:_rootDirectory]) {
    return YES;
  }
  return FSLSyncDirectory(_rootDirectory, error);
}

@end

#pragma mark - Subscription Helper

@interface FSLBlockSubscription : NSObject <FSLSubscription>
- (instancetype)initWithCancelBlock:(void (^)(void))cancelBlock;
@end

@implementation FSLBlockSubscription {
  std::atomic<bool> _cancelled;
  void (^_cancelBlock)(void);
}

- (instancetype)initWithCancelBlock:(void (^)(void))cancelBlock {
  self = [super init];
  if (self != nil) {
    _cancelled.store(false);
    _cancelBlock = [cancelBlock copy];
  }
  return self;
}

- (void)cancel {
  bool expected = false;
  if (_cancelled.compare_exchange_strong(expected, true)) {
    void (^block)(void) = _cancelBlock;
    _cancelBlock = nil;
    if (block != nil) {
      block();
    }
  }
}

- (void)dealloc {
  [self cancel];
}

@end

#pragma mark - FSLOwner

@implementation FSLOwner {
  id<FSLStateStore> _store;
  NSString *_environment;
  NSString *_processNonce;
  NSMutableArray<id<FSLCleanupDomain>> *_domains;

  // _opMutex serializes disk persistence and cleanup transitions.
  // _atomicMutex is held ONLY for trivial pointer reads/writes so draining workers
  // calling snapshot / isCurrentCapture / credentialsForCapture / revokeRealm never deadlock.
  std::recursive_mutex _opMutex;
  std::mutex _atomicMutex;
  std::mutex _observerMutex;

  FSLPersistedState *_Nullable _state;
  FSLSnapshot *_snapshot;
  FSLRealm *_Nullable _realm;

  BOOL _registrationClosed;
  BOOL _busy;
  BOOL _uncertain;

  uint64_t _nextObserverId;
  std::unordered_map<uint64_t, void (^)(FSLSnapshot *)> _observers;
}

- (nullable instancetype)initWithStore:(id<FSLStateStore>)store
                           environment:(NSString *)environment
                        cleanupDomains:(nullable NSArray<id<FSLCleanupDomain>> *)domains
                                 error:(NSError *_Nullable *_Nullable)error {
  if (store == nil || !FSLIsValidEnvironment(environment)) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorProtocol, @"Invalid store or environment");
    }
    return nil;
  }
  NSMutableArray<id<FSLCleanupDomain>> *validated = [NSMutableArray array];
  NSMutableSet<NSString *> *seenNames = [NSMutableSet set];
  for (id<FSLCleanupDomain> domain in domains ?: @[]) {
    NSString *name = domain.name;
    if (!FSLIsValidString(name, 128) || [seenNames containsObject:name]) {
      if (error != NULL) {
        *error = FSLMakeError(FSLErrorProtocol, @"Invalid or duplicate cleanup domain name");
      }
      return nil;
    }
    [seenNames addObject:name];
    [validated addObject:domain];
  }
  self = [super init];
  if (self != nil) {
    _store = store;
    _environment = [environment copy];
    _processNonce = FSLRandomUUIDString();
    _domains = validated;
    _snapshot = [[FSLSnapshot alloc] initWithStatus:FSLStatusLoading
                                           identity:nil
                                          accountId:nil
                                          expiresAt:nil
                                              error:nil];
    _registrationClosed = NO;
    _busy = NO;
    _uncertain = NO;
    _nextObserverId = 1;
  }
  return self;
}

- (FSLSnapshot *)snapshot {
  std::lock_guard<std::mutex> lock(_atomicMutex);
  return _snapshot;
}

- (BOOL)registerCleanupDomain:(id<FSLCleanupDomain>)domain
                        error:(NSError *_Nullable *_Nullable)error {
  std::lock_guard<std::recursive_mutex> lock(_opMutex);
  FSLSnapshot *currentView = self.snapshot;
  if (_registrationClosed || _state != nil ||
      ![currentView.status isEqualToString:FSLStatusLoading] || _busy) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorRegistrationClosed, @"Cleanup domain registration is closed");
    }
    return NO;
  }
  NSString *name = domain.name;
  if (!FSLIsValidString(name, 128)) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorProtocol, @"Invalid cleanup domain name");
    }
    return NO;
  }
  for (id<FSLCleanupDomain> existing in _domains) {
    if ([existing.name isEqualToString:name]) {
      if (error != NULL) {
        *error = FSLMakeError(FSLErrorProtocol, @"Duplicate cleanup domain name");
      }
      return NO;
    }
  }
  [_domains addObject:domain];
  return YES;
}

- (void)publishStatus:(NSString *)status errorText:(nullable NSString *)errorText {
  FSLSnapshot *nextSnapshot = nil;
  {
    std::lock_guard<std::mutex> lock(_atomicMutex);
    BOOL isReady = [status isEqualToString:FSLStatusReady];
    // A blocked/cleaning/loading snapshot must never advertise an authenticated account.
    nextSnapshot = [[FSLSnapshot alloc] initWithStatus:status
                                              identity:_state.identity
                                             accountId:isReady ? _state.accountId : nil
                                             expiresAt:isReady ? _state.expiresAt : nil
                                                 error:errorText];
    _snapshot = nextSnapshot;
  }
  std::vector<void (^)(FSLSnapshot *)> callbacks;
  {
    std::lock_guard<std::mutex> lock(_observerMutex);
    callbacks.reserve(_observers.size());
    for (const auto &entry : _observers) {
      callbacks.push_back(entry.second);
    }
  }
  for (auto &callback : callbacks) {
    @try {
      callback(nextSnapshot);
    } @catch (NSException *ignored) {
      (void)ignored;
    }
  }
}

- (void)setStateAtomically:(nullable FSLPersistedState *)state {
  std::lock_guard<std::mutex> lock(_atomicMutex);
  _state = state;
}

- (BOOL)persistState:(FSLPersistedState *)next
             renamed:(BOOL *_Nullable)outRenamed
               error:(NSError *_Nullable *_Nullable)error {
  BOOL renamed = NO;
  NSError *writeError = nil;
  if ([_store writeState:next renamed:&renamed error:&writeError]) {
    if (outRenamed != NULL) {
      *outRenamed = YES;
    }
    [self setStateAtomically:next];
    return YES;
  }
  if (outRenamed != NULL) {
    *outRenamed = renamed;
  }
  if (renamed) {
    _uncertain = YES;
    NSError *reloadError = nil;
    FSLPersistedState *reloaded = [_store loadWithError:&reloadError];
    if (reloadError == nil && reloaded != nil) {
      [self setStateAtomically:reloaded];
    }
    [self publishStatus:FSLStatusBlocked errorText:@"lite-write-uncertain"];
  }
  if (error != NULL) {
    *error = writeError ?: FSLMakeError(FSLErrorUnavailable, @"State write failed");
  }
  return NO;
}

- (BOOL)finishCleanupWithError:(NSError *_Nullable *_Nullable)error {
  FSLPersistedState *target = nil;
  {
    std::lock_guard<std::mutex> lock(_atomicMutex);
    target = _state;
  }
  if (target == nil) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorUnavailable, @"No state for cleanup");
    }
    return NO;
  }
  [self publishStatus:FSLStatusCleaning errorText:nil];
  for (id<FSLCleanupDomain> domain in _domains) {
    NSError *domainError = nil;
    if (![domain cleanupForTargetIdentity:target.identity error:&domainError]) {
      if (error != NULL) {
        *error = domainError ?: FSLMakeError(FSLErrorUnavailable, @"Cleanup domain failed");
      }
      return NO;
    }
  }
  FSLPersistedState *cleared = [[FSLPersistedState alloc] initWithIdentity:target.identity
                                                                 accountId:target.accountId
                                                               credentials:target.credentials
                                                                 expiresAt:target.expiresAt
                                                            pendingCleanup:nil];
  if (![self persistState:cleared renamed:NULL error:error]) {
    return NO;
  }
  [self publishStatus:FSLStatusReady errorText:nil];
  return YES;
}

- (nullable FSLSnapshot *)openWithError:(NSError *_Nullable *_Nullable)error {
  std::lock_guard<std::recursive_mutex> lock(_opMutex);
  _registrationClosed = YES;
  if (_busy) {
    return self.snapshot;
  }
  if ([self.snapshot.status isEqualToString:FSLStatusReady]) {
    return self.snapshot;
  }
  _busy = YES;
  NSError *opError = nil;
  BOOL ok = YES;
  do {
    if (_uncertain) {
      NSError *reloadError = nil;
      FSLPersistedState *reloaded = [_store loadWithError:&reloadError];
      if (reloadError != nil && reloadError.code == FSLErrorCorrupt) {
        [self setStateAtomically:nil];
      } else if (reloadError != nil) {
        opError = reloadError;
        ok = NO;
        break;
      } else {
        [self setStateAtomically:reloaded];
      }
      if (![_store confirmDurabilityWithError:&opError]) {
        ok = NO;
        break;
      }
      _uncertain = NO;
    }
    if (_state == nil) {
      NSError *loadError = nil;
      FSLPersistedState *loaded = [_store loadWithError:&loadError];
      if (loadError != nil) {
        if (loadError.code == FSLErrorCorrupt) {
          loaded = nil;
        } else {
          opError = loadError;
          ok = NO;
          break;
        }
      }
      [self setStateAtomically:loaded];
      if (![_store removeTempFilesWithError:&opError]) {
        ok = NO;
        break;
      }
      if (loaded == nil) {
        FSLIdentity *freshId = [[FSLIdentity alloc] initWithInstallation:FSLRandomUUIDString()
                                                             environment:_environment
                                                              generation:0];
        FSLPersistedState *fresh = [[FSLPersistedState alloc] initWithIdentity:freshId
                                                                     accountId:nil
                                                                   credentials:nil
                                                                     expiresAt:nil
                                                                pendingCleanup:@0];
        if (![self persistState:fresh renamed:NULL error:&opError]) {
          ok = NO;
          break;
        }
      }
    }
    if (_state.pendingCleanup != nil) {
      if (![self finishCleanupWithError:&opError]) {
        ok = NO;
        break;
      }
    } else {
      [self publishStatus:FSLStatusReady errorText:nil];
    }
  } while (NO);

  _busy = NO;
  if (!ok) {
    if (![self.snapshot.error isEqualToString:@"lite-write-uncertain"]) {
      NSString *reason = (opError.code == FSLErrorUnavailable) ? @"lite-unavailable"
                                                               : @"lite-cleanup-or-write-failed";
      [self publishStatus:FSLStatusBlocked errorText:reason];
    }
    if (error != NULL) {
      *error = opError ?: FSLMakeError(FSLErrorUnavailable, @"Open failed");
    }
    return nil;
  }
  return self.snapshot;
}

- (BOOL)ensureReadyWithError:(NSError *_Nullable *_Nullable)error {
  if (_busy || ![self.snapshot.status isEqualToString:FSLStatusReady] || _state == nil) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorUnavailable, @"Session owner is not ready");
    }
    return NO;
  }
  return YES;
}

- (nullable FSLRealm *)createRealmWithError:(NSError *_Nullable *_Nullable)error {
  std::lock_guard<std::recursive_mutex> lock(_opMutex);
  if (![self ensureReadyWithError:error]) {
    return nil;
  }
  FSLRealm *nextRealm = [[FSLRealm alloc] initWithProcessNonce:_processNonce
                                                       realmId:FSLRandomUUIDString()];
  {
    std::lock_guard<std::mutex> atomLock(_atomicMutex);
    _realm = nextRealm;
  }
  return nextRealm;
}

- (nullable FSLCapture *)captureRealm:(FSLRealm *)realm error:(NSError *_Nullable *_Nullable)error {
  std::lock_guard<std::recursive_mutex> lock(_opMutex);
  if (![self ensureReadyWithError:error]) {
    return nil;
  }
  FSLRealm *currentRealm = nil;
  FSLIdentity *currentIdentity = nil;
  {
    std::lock_guard<std::mutex> atomLock(_atomicMutex);
    currentRealm = _realm;
    currentIdentity = _state.identity;
  }
  if (realm == nil || currentRealm == nil || ![realm isEqual:currentRealm] ||
      ![realm.processNonce isEqualToString:_processNonce] || currentIdentity == nil) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorStale, @"Realm is stale");
    }
    return nil;
  }
  return [[FSLCapture alloc] initWithIdentity:currentIdentity realm:realm];
}

- (void)revokeRealm {
  // Never acquires _opMutex so cleanup draining workers cannot deadlock.
  std::lock_guard<std::mutex> lock(_atomicMutex);
  _realm = nil;
}

- (BOOL)isCurrentCapture:(FSLCapture *)capture {
  if (capture == nil) {
    return NO;
  }
  std::lock_guard<std::mutex> lock(_atomicMutex);
  return [_snapshot.status isEqualToString:FSLStatusReady] && _snapshot.identity != nil &&
         [_snapshot.identity isEqual:capture.identity] && _realm != nil &&
         [_realm isEqual:capture.realm] &&
         [capture.realm.processNonce isEqualToString:_processNonce];
}

- (nullable FSLCredentials *)credentialsForCapture:(FSLCapture *)capture
                                             error:(NSError *_Nullable *_Nullable)error {
  if (capture == nil) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorStale, @"Capture is nil");
    }
    return nil;
  }
  // Never acquires _opMutex so workers draining under cleanup cannot deadlock.
  std::lock_guard<std::mutex> lock(_atomicMutex);
  BOOL current = [_snapshot.status isEqualToString:FSLStatusReady] && _snapshot.identity != nil &&
                 [_snapshot.identity isEqual:capture.identity] && _realm != nil &&
                 [_realm isEqual:capture.realm] &&
                 [capture.realm.processNonce isEqualToString:_processNonce];
  if (!current) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorStale, @"Capture is stale");
    }
    return nil;
  }
  if (_state == nil) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorUnavailable, @"Session state unavailable");
    }
    return nil;
  }
  if (![_state.identity isEqual:capture.identity] || _state.credentials == nil) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorStale, @"Credentials unavailable for capture");
    }
    return nil;
  }
  return _state.credentials;
}

- (BOOL)ensureCurrentCaptureLocked:(FSLCapture *)capture
                             error:(NSError *_Nullable *_Nullable)error {
  if (![self ensureReadyWithError:error]) {
    return NO;
  }
  if (![self isCurrentCapture:capture]) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorStale, @"Capture is stale");
    }
    return NO;
  }
  return YES;
}

- (nullable FSLIdentity *)nextIdentityWithEnvironment:(NSString *)environment
                                    resetInstallation:(BOOL)reset
                                                error:(NSError *_Nullable *_Nullable)error {
  if (!FSLIsValidEnvironment(environment)) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorProtocol, @"Invalid environment");
    }
    return nil;
  }
  FSLIdentity *old = _state.identity;
  if (old == nil || old.generation >= kFSLMaxSafeInteger) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorUnavailable, @"Generation overflow");
    }
    return nil;
  }
  NSString *installation = reset ? FSLRandomUUIDString() : old.installation;
  return [[FSLIdentity alloc] initWithInstallation:installation
                                       environment:environment
                                        generation:old.generation + 1];
}

- (nullable FSLSnapshot *)transitionToState:(FSLPersistedState *)next
                                      error:(NSError *_Nullable *_Nullable)error {
  // Reject malformed state before revoking current admission.
  NSError *validateError = nil;
  if (!FSLValidatePersistedState(next, &validateError)) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorProtocol, validateError.localizedDescription);
    }
    return nil;
  }
  _busy = YES;
  [self revokeRealm];
  [self publishStatus:FSLStatusCleaning errorText:nil];

  FSLPersistedState *pendingState =
      [[FSLPersistedState alloc] initWithIdentity:next.identity
                                        accountId:next.accountId
                                      credentials:next.credentials
                                        expiresAt:next.expiresAt
                                   pendingCleanup:@(next.identity.generation)];
  NSError *opError = nil;
  BOOL ok = [self persistState:pendingState renamed:NULL error:&opError] &&
            [self finishCleanupWithError:&opError];
  _busy = NO;
  if (!ok) {
    if (![self.snapshot.error isEqualToString:@"lite-write-uncertain"]) {
      NSString *reason = (opError.code == FSLErrorUnavailable) ? @"lite-unavailable"
                                                               : @"lite-cleanup-or-write-failed";
      [self publishStatus:FSLStatusBlocked errorText:reason];
    }
    if (error != NULL) {
      *error = opError ?: FSLMakeError(FSLErrorUnavailable, @"State transition failed");
    }
    return nil;
  }
  return self.snapshot;
}

- (nullable FSLSnapshot *)loginWithCapture:(FSLCapture *)capture
                                 accountId:(NSString *)accountId
                               credentials:(FSLCredentials *)credentials
                                 expiresAt:(int64_t)expiresAt
                                     error:(NSError *_Nullable *_Nullable)error {
  std::lock_guard<std::recursive_mutex> lock(_opMutex);
  if (![self ensureCurrentCaptureLocked:capture error:error]) {
    return nil;
  }
  if (!FSLIsValidString(accountId, 512) || credentials == nil || expiresAt <= 0 ||
      expiresAt > kFSLMaxSafeInteger) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorProtocol, @"Invalid login arguments");
    }
    return nil;
  }
  FSLIdentity *nextId = [self nextIdentityWithEnvironment:_state.identity.environment
                                        resetInstallation:NO
                                                    error:error];
  if (nextId == nil) {
    return nil;
  }
  FSLPersistedState *nextState = [[FSLPersistedState alloc] initWithIdentity:nextId
                                                                   accountId:accountId
                                                                 credentials:credentials
                                                                   expiresAt:@(expiresAt)
                                                              pendingCleanup:nil];
  return [self transitionToState:nextState error:error];
}

- (nullable FSLSnapshot *)logoutWithError:(NSError *_Nullable *_Nullable)error {
  std::lock_guard<std::recursive_mutex> lock(_opMutex);
  if (![self ensureReadyWithError:error]) {
    return nil;
  }
  FSLIdentity *nextId = [self nextIdentityWithEnvironment:_state.identity.environment
                                        resetInstallation:NO
                                                    error:error];
  if (nextId == nil) {
    return nil;
  }
  FSLPersistedState *nextState = [[FSLPersistedState alloc] initWithIdentity:nextId
                                                                   accountId:nil
                                                                 credentials:nil
                                                                   expiresAt:nil
                                                              pendingCleanup:nil];
  return [self transitionToState:nextState error:error];
}

- (nullable FSLSnapshot *)switchEnvironment:(NSString *)environment
                                      error:(NSError *_Nullable *_Nullable)error {
  std::lock_guard<std::recursive_mutex> lock(_opMutex);
  if (![self ensureReadyWithError:error]) {
    return nil;
  }
  if (!FSLIsValidEnvironment(environment)) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorProtocol, @"Invalid environment");
    }
    return nil;
  }
  if ([environment isEqualToString:_state.identity.environment]) {
    return self.snapshot;
  }
  FSLIdentity *nextId = [self nextIdentityWithEnvironment:environment
                                        resetInstallation:NO
                                                    error:error];
  if (nextId == nil) {
    return nil;
  }
  FSLPersistedState *nextState = [[FSLPersistedState alloc] initWithIdentity:nextId
                                                                   accountId:nil
                                                                 credentials:nil
                                                                   expiresAt:nil
                                                              pendingCleanup:nil];
  return [self transitionToState:nextState error:error];
}

- (nullable FSLSnapshot *)installationResetWithError:(NSError *_Nullable *_Nullable)error {
  std::lock_guard<std::recursive_mutex> lock(_opMutex);
  if (![self ensureReadyWithError:error]) {
    return nil;
  }
  FSLIdentity *nextId = [self nextIdentityWithEnvironment:_state.identity.environment
                                        resetInstallation:YES
                                                    error:error];
  if (nextId == nil) {
    return nil;
  }
  FSLPersistedState *nextState = [[FSLPersistedState alloc] initWithIdentity:nextId
                                                                   accountId:nil
                                                                 credentials:nil
                                                                   expiresAt:nil
                                                              pendingCleanup:nil];
  return [self transitionToState:nextState error:error];
}

- (nullable FSLSnapshot *)refreshWithCapture:(FSLCapture *)capture
                                 credentials:(FSLCredentials *)credentials
                                   expiresAt:(int64_t)expiresAt
                                       error:(NSError *_Nullable *_Nullable)error {
  std::lock_guard<std::recursive_mutex> lock(_opMutex);
  if (![self ensureCurrentCaptureLocked:capture error:error]) {
    return nil;
  }
  if (_state.accountId == nil) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorStale, @"Cannot refresh unauthenticated session");
    }
    return nil;
  }
  if (credentials == nil || expiresAt <= 0 || expiresAt > kFSLMaxSafeInteger) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorProtocol, @"Invalid refresh credentials");
    }
    return nil;
  }
  FSLPersistedState *nextState = [[FSLPersistedState alloc] initWithIdentity:_state.identity
                                                                   accountId:_state.accountId
                                                                 credentials:credentials
                                                                   expiresAt:@(expiresAt)
                                                              pendingCleanup:nil];
  NSError *validateError = nil;
  if (!FSLValidatePersistedState(nextState, &validateError)) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorProtocol, validateError.localizedDescription);
    }
    return nil;
  }
  BOOL renamed = NO;
  NSError *writeError = nil;
  if (![self persistState:nextState renamed:&renamed error:&writeError]) {
    if (!renamed) {
      if (error != NULL) {
        *error = FSLMakeError(FSLErrorUnavailable,
                              writeError.localizedDescription ?: @"Refresh write failed");
      }
      return nil;
    }
    if (![self.snapshot.error isEqualToString:@"lite-write-uncertain"]) {
      [self publishStatus:FSLStatusBlocked errorText:@"lite-cleanup-or-write-failed"];
    }
    if (error != NULL) {
      *error = writeError ?: FSLMakeError(FSLErrorUnavailable, @"Refresh write uncertain");
    }
    return nil;
  }
  [self publishStatus:FSLStatusReady errorText:nil];
  return self.snapshot;
}

- (id<FSLSubscription>)subscribe:(void (^)(FSLSnapshot *snapshot))observer {
  uint64_t observerId = 0;
  {
    std::lock_guard<std::mutex> lock(_observerMutex);
    observerId = _nextObserverId++;
    _observers[observerId] = [observer copy];
  }
  __weak FSLOwner *weakSelf = self;
  return [[FSLBlockSubscription alloc] initWithCancelBlock:^{
    FSLOwner *strongSelf = weakSelf;
    if (strongSelf == nil) {
      return;
    }
    std::lock_guard<std::mutex> lock(strongSelf->_observerMutex);
    strongSelf->_observers.erase(observerId);
  }];
}

@end

#pragma mark - FSLLease & FSLIdentityAuthority

@interface FSLLease ()
- (instancetype)initWithCloseBlock:(void (^)(void))closeBlock;
@end

@implementation FSLLease {
  std::atomic<bool> _closed;
  void (^_closeBlock)(void);
}

- (instancetype)initWithCloseBlock:(void (^)(void))closeBlock {
  self = [super init];
  if (self != nil) {
    _closed.store(false);
    _closeBlock = [closeBlock copy];
  }
  return self;
}

- (void)close {
  bool expected = false;
  if (_closed.compare_exchange_strong(expected, true)) {
    void (^block)(void) = _closeBlock;
    _closeBlock = nil;
    if (block != nil) {
      block();
    }
  }
}

- (void)dealloc {
  [self close];
}

@end

@implementation FSLIdentityAuthority {
  FSLOwner *_owner;
  NSTimeInterval _drainTimeoutSeconds;
  std::mutex _mutex;
  std::condition_variable _cv;
  std::unordered_map<uint64_t, void (^)(void)> _leases;
  uint64_t _nextLeaseId;
  bool _revoking;
}

- (instancetype)initWithOwner:(FSLOwner *)owner {
  return [self initWithOwner:owner drainTimeoutSeconds:30.0];
}

- (instancetype)initWithOwner:(FSLOwner *)owner
          drainTimeoutSeconds:(NSTimeInterval)drainTimeoutSeconds {
  self = [super init];
  if (self != nil) {
    _owner = owner;
    _name = @"authority";
    _drainTimeoutSeconds = drainTimeoutSeconds > 0 ? drainTimeoutSeconds : 30.0;
    _nextLeaseId = 1;
    _revoking = false;
  }
  return self;
}

- (BOOL)registerCleanupDomain:(id<FSLCleanupDomain>)domain
                        error:(NSError *_Nullable *_Nullable)error {
  return [_owner registerCleanupDomain:domain error:error];
}

- (nullable FSLCapture *)captureRealm:(FSLRealm *)realm error:(NSError *_Nullable *_Nullable)error {
  return [_owner captureRealm:realm error:error];
}

- (BOOL)assertCurrentCapture:(FSLCapture *)capture error:(NSError *_Nullable *_Nullable)error {
  if (![_owner isCurrentCapture:capture]) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorStale, @"Capture is no longer current");
    }
    return NO;
  }
  return YES;
}

- (nullable FSLLease *)enterCapture:(FSLCapture *)capture
                      cancelHandler:(void (^_Nullable)(void))cancelHandler
                              error:(NSError *_Nullable *_Nullable)error {
  uint64_t leaseId = 0;
  {
    std::lock_guard<std::mutex> lock(_mutex);
    if (_revoking) {
      if (error != NULL) {
        *error = FSLMakeError(FSLErrorStale, @"Authority is revoking active leases");
      }
      return nil;
    }
    if (![self assertCurrentCapture:capture error:error]) {
      return nil;
    }
    leaseId = _nextLeaseId++;
    void (^copiedHandler)(void) = cancelHandler != nil ? (void (^)(void))[cancelHandler copy] : ^{
    };
    _leases[leaseId] = copiedHandler;
  }
  __weak FSLIdentityAuthority *weakSelf = self;
  return [[FSLLease alloc] initWithCloseBlock:^{
    FSLIdentityAuthority *strongSelf = weakSelf;
    if (strongSelf == nil) {
      return;
    }
    std::lock_guard<std::mutex> lock(strongSelf->_mutex);
    strongSelf->_leases.erase(leaseId);
    strongSelf->_cv.notify_all();
  }];
}

- (nullable FSLCredentials *)credentialsForCapture:(FSLCapture *)capture
                                             error:(NSError *_Nullable *_Nullable)error {
  return [_owner credentialsForCapture:capture error:error];
}

- (BOOL)revokeAndDrainWithError:(NSError *_Nullable *_Nullable)error {
  [_owner revokeRealm];

  std::vector<void (^)(void)> pendingCancels;
  {
    std::lock_guard<std::mutex> lock(_mutex);
    _revoking = true;
    pendingCancels.reserve(_leases.size());
    for (const auto &entry : _leases) {
      pendingCancels.push_back(entry.second);
    }
  }

  struct RevokingReset {
    std::mutex &mutex;
    bool &revoking;
    ~RevokingReset() {
      std::lock_guard<std::mutex> lock(mutex);
      revoking = false;
    }
  } resetGuard{_mutex, _revoking};

  // Invoke cancellation handlers OUTSIDE the registry lock so workers can close their leases.
  for (auto &cancelBlock : pendingCancels) {
    @try {
      cancelBlock();
    } @catch (NSException *ignored) {
      (void)ignored;
    }
  }

  auto timeoutDuration = std::chrono::duration_cast<std::chrono::steady_clock::duration>(
      std::chrono::duration<double>(_drainTimeoutSeconds));
  auto deadline = std::chrono::steady_clock::now() + timeoutDuration;
  std::unique_lock<std::mutex> lock(_mutex);
  bool drained = _cv.wait_until(lock, deadline, [self]() { return self->_leases.empty(); });
  if (!drained) {
    if (error != NULL) {
      *error = FSLMakeError(FSLErrorUnavailable, @"Timed out draining identity authority leases");
    }
    return NO;
  }
  return YES;
}

- (BOOL)cleanupForTargetIdentity:(FSLIdentity *)targetIdentity
                           error:(NSError *_Nullable *_Nullable)error {
  (void)targetIdentity;
  return [self revokeAndDrainWithError:error];
}

@end
