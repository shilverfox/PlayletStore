#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

extern NSString *const FSLErrorDomain;
extern NSString *const FSLAuthFailureReasonKey;

typedef NSString *FSLAuthFailureReason NS_TYPED_ENUM;
extern FSLAuthFailureReason const FSLAuthFailureReasonInvalidCredentials;
extern FSLAuthFailureReason const FSLAuthFailureReasonRefreshExpired;
extern FSLAuthFailureReason const FSLAuthFailureReasonNetworkError;
extern FSLAuthFailureReason const FSLAuthFailureReasonCancelled;
extern FSLAuthFailureReason const FSLAuthFailureReasonUnknown;

extern NSString *const FSLStatusLoading;
extern NSString *const FSLStatusCleaning;
extern NSString *const FSLStatusReady;
extern NSString *const FSLStatusBlocked;

typedef NS_ERROR_ENUM(FSLErrorDomain, FSLErrorCode){
    FSLErrorStale = 1,        FSLErrorUnavailable = 2,        FSLErrorCorrupt = 3,
    FSLErrorProtocol = 4,     FSLErrorRegistrationClosed = 5, FSLErrorAuthRequired = 6,
    FSLErrorAuthRejected = 7, FSLErrorAuthExpired = 8,
};

FOUNDATION_EXPORT NSError *FSLMakeError(FSLErrorCode code, NSString *message);
FOUNDATION_EXPORT NSError *FSLMakeAuthRejectedError(FSLAuthFailureReason _Nullable reasonCode,
                                                    NSString *_Nullable message);
FOUNDATION_EXPORT FSLAuthFailureReason FSLAuthFailureReasonFromError(NSError *_Nullable error);
FOUNDATION_EXPORT NSString *FSLErrorCodeString(NSError *_Nullable error);
FOUNDATION_EXPORT BOOL FSLIsValidEnvironment(NSString *_Nullable environment);
FOUNDATION_EXPORT NSString *FSLRandomUUIDString(void);
FOUNDATION_EXPORT int64_t FSLCurrentEpochMillis(void);
FOUNDATION_EXPORT NSString *FSLSHA256HexFromData(NSData *data);
FOUNDATION_EXPORT NSString *FSLSHA256HexFromString(NSString *string);

@interface FSLIdentity : NSObject <NSCopying>
@property(nonatomic, copy, readonly) NSString *installation;
@property(nonatomic, copy, readonly) NSString *environment;
@property(nonatomic, assign, readonly) int64_t generation;

- (instancetype)init NS_UNAVAILABLE;
- (instancetype)initWithInstallation:(NSString *)installation
                         environment:(NSString *)environment
                          generation:(int64_t)generation NS_DESIGNATED_INITIALIZER;
- (NSString *)namespaceKey;
@end

FOUNDATION_EXPORT NSString *FSLIdentityNamespace(FSLIdentity *identity);

@interface FSLRealm : NSObject <NSCopying>
@property(nonatomic, copy, readonly) NSString *processNonce;
@property(nonatomic, copy, readonly) NSString *realmId;

- (instancetype)init NS_UNAVAILABLE;
- (instancetype)initWithProcessNonce:(NSString *)processNonce
                             realmId:(NSString *)realmId NS_DESIGNATED_INITIALIZER;
- (NSDictionary<NSString *, NSString *> *)toDictionary;
@end

@interface FSLCapture : NSObject <NSCopying>
@property(nonatomic, strong, readonly) FSLIdentity *identity;
@property(nonatomic, strong, readonly) FSLRealm *realm;

- (instancetype)init NS_UNAVAILABLE;
- (instancetype)initWithIdentity:(FSLIdentity *)identity
                           realm:(FSLRealm *)realm NS_DESIGNATED_INITIALIZER;
@end

@interface FSLCredentials : NSObject <NSCopying>
@property(nonatomic, copy, readonly) NSString *accessToken;
@property(nonatomic, copy, readonly) NSString *refreshToken;

- (instancetype)init NS_UNAVAILABLE;
- (instancetype)initWithAccessToken:(NSString *)accessToken
                       refreshToken:(NSString *)refreshToken NS_DESIGNATED_INITIALIZER;
@end

@interface FSLSnapshot : NSObject <NSCopying>
@property(nonatomic, copy, readonly) NSString *status;
@property(nonatomic, strong, readonly, nullable) FSLIdentity *identity;
@property(nonatomic, copy, readonly, nullable) NSString *accountId;
@property(nonatomic, copy, readonly, nullable) NSNumber *expiresAt;
@property(nonatomic, copy, readonly, nullable) NSString *error;

- (instancetype)init NS_UNAVAILABLE;
- (instancetype)initWithStatus:(NSString *)status
                      identity:(nullable FSLIdentity *)identity
                     accountId:(nullable NSString *)accountId
                     expiresAt:(nullable NSNumber *)expiresAt
                         error:(nullable NSString *)error NS_DESIGNATED_INITIALIZER;
- (NSDictionary<NSString *, id> *)toPublicDictionary;
@end

@interface FSLPersistedState : NSObject <NSCopying>
@property(nonatomic, strong, readonly) FSLIdentity *identity;
@property(nonatomic, copy, readonly, nullable) NSString *accountId;
@property(nonatomic, strong, readonly, nullable) FSLCredentials *credentials;
@property(nonatomic, copy, readonly, nullable) NSNumber *expiresAt;
@property(nonatomic, copy, readonly, nullable) NSNumber *pendingCleanup;

- (instancetype)init NS_UNAVAILABLE;
- (instancetype)initWithIdentity:(FSLIdentity *)identity
                       accountId:(nullable NSString *)accountId
                     credentials:(nullable FSLCredentials *)credentials
                       expiresAt:(nullable NSNumber *)expiresAt
                  pendingCleanup:(nullable NSNumber *)pendingCleanup NS_DESIGNATED_INITIALIZER;
@end

@interface FSLScopedDocument : NSObject <NSCopying>
@property(nonatomic, assign, readonly) int64_t version;
@property(nonatomic, copy, readonly, nullable) NSString *data;

- (instancetype)init NS_UNAVAILABLE;
- (instancetype)initWithVersion:(int64_t)version
                           data:(nullable NSString *)data NS_DESIGNATED_INITIALIZER;
- (NSDictionary<NSString *, id> *)toDictionary;
@end

@interface FSLNetworkRequest : NSObject
@property(nonatomic, copy, readonly) NSURL *url;
@property(nonatomic, copy, readonly) NSString *method;
@property(nonatomic, copy, readonly, nullable) NSString *body;
@property(nonatomic, copy, readonly) NSDictionary<NSString *, NSString *> *headers;
@property(nonatomic, assign, readonly) BOOL download;
@property(nonatomic, copy, readonly, nullable) NSString *downloadDirectory;
@property(nonatomic, copy, readonly, nullable) NSString *requestId;

- (instancetype)init NS_UNAVAILABLE;
- (instancetype)initWithURL:(NSURL *)url
                     method:(NSString *)method
                       body:(nullable NSString *)body
                    headers:(NSDictionary<NSString *, NSString *> *)headers
                   download:(BOOL)download
          downloadDirectory:(nullable NSString *)downloadDirectory
                  requestId:(nullable NSString *)requestId NS_DESIGNATED_INITIALIZER;
@end

@interface FSLNetworkResult : NSObject <NSCopying>
@property(nonatomic, assign, readonly) NSInteger status;
@property(nonatomic, copy, readonly, nullable) NSString *body;
@property(nonatomic, copy, readonly, nullable) NSString *handle;
@property(nonatomic, assign, readonly) int64_t bytes;
@property(nonatomic, copy, readonly) NSDictionary<NSString *, NSString *> *headers;
@property(nonatomic, copy, readonly, nullable) NSString *sha256;

- (instancetype)init NS_UNAVAILABLE;
- (instancetype)initWithStatus:(NSInteger)status
                          body:(nullable NSString *)body
                        handle:(nullable NSString *)handle
                         bytes:(int64_t)bytes
                       headers:(NSDictionary<NSString *, NSString *> *)headers
                        sha256:(nullable NSString *)sha256 NS_DESIGNATED_INITIALIZER;
- (NSDictionary<NSString *, id> *)toDictionary;
@end

@interface FSLAuthenticationRequest : NSObject
@property(nonatomic, copy, readonly) NSString *intent;
@property(nonatomic, strong, readonly) FSLIdentity *identity;
@property(nonatomic, copy, readonly, nullable) NSString *accountIdHint;
/// Native-only: never serialize or expose to JS or logs.
@property(nonatomic, strong, readonly, nullable) FSLCredentials *credentials;

- (instancetype)init NS_UNAVAILABLE;
- (instancetype)initWithIntent:(NSString *)intent
                      identity:(FSLIdentity *)identity
                 accountIdHint:(nullable NSString *)accountIdHint
                   credentials:(nullable FSLCredentials *)credentials NS_DESIGNATED_INITIALIZER;
@end

@interface FSLAuthenticationResult : NSObject
@property(nonatomic, copy, readonly) NSString *accountId;
@property(nonatomic, strong, readonly) FSLCredentials *credentials;
@property(nonatomic, assign, readonly) int64_t expiresAt;

- (instancetype)init NS_UNAVAILABLE;
- (instancetype)initWithAccountId:(NSString *)accountId
                      credentials:(FSLCredentials *)credentials
                        expiresAt:(int64_t)expiresAt NS_DESIGNATED_INITIALIZER;
@end

@protocol FSLSubscription <NSObject>
- (void)cancel;
@end

@protocol FSLCleanupDomain <NSObject>
@property(nonatomic, copy, readonly) NSString *name;
- (BOOL)cleanupForTargetIdentity:(FSLIdentity *)targetIdentity
                           error:(NSError *_Nullable *_Nullable)error;
@end

@protocol FSLStateStore <NSObject>
- (nullable FSLPersistedState *)loadWithError:(NSError *_Nullable *_Nullable)error;
- (BOOL)writeState:(FSLPersistedState *)state
           renamed:(BOOL *_Nullable)renamed
             error:(NSError *_Nullable *_Nullable)error;
- (BOOL)removeTempFilesWithError:(NSError *_Nullable *_Nullable)error;
- (BOOL)confirmDurabilityWithError:(NSError *_Nullable *_Nullable)error;
@end

@protocol FSLAuthenticationProvider <NSObject>
- (void)authenticateWithRequest:(FSLAuthenticationRequest *)request
                     completion:(void (^)(FSLAuthenticationResult *_Nullable result,
                                          NSError *_Nullable error))completion;
@end

@protocol FSLNetworkCancellation <NSObject>
- (void)cancel;
@end

@protocol FSLNetworkExecutor <NSObject>
- (id<FSLNetworkCancellation>)executeRequest:(FSLNetworkRequest *)request
                                  completion:(void (^)(FSLNetworkResult *_Nullable result,
                                                       NSError *_Nullable error))completion;
@end

NS_ASSUME_NONNULL_END
