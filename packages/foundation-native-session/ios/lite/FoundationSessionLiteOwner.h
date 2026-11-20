#import "FoundationSessionLiteTypes.h"

NS_ASSUME_NONNULL_BEGIN

FOUNDATION_EXPORT BOOL FSLEnsureSecureDirectory(NSString *directory,
                                                NSError *_Nullable *_Nullable error);
FOUNDATION_EXPORT BOOL FSLSyncDirectory(NSString *directory, NSError *_Nullable *_Nullable error);
FOUNDATION_EXPORT BOOL FSLWriteFileAtomically(NSData *data, NSString *targetPath,
                                              NSString *tempPrefix, BOOL *_Nullable renamed,
                                              NSError *_Nullable *_Nullable error);

@interface FSLFileStateStore : NSObject <FSLStateStore>
@property(nonatomic, copy, readonly) NSString *rootDirectory;
@property(nonatomic, copy, readonly) NSString *stateFilePath;

- (instancetype)init NS_UNAVAILABLE;
- (instancetype)initWithRootDirectory:(NSString *)rootDirectory NS_DESIGNATED_INITIALIZER;
@end

@interface FSLOwner : NSObject
@property(nonatomic, strong, readonly) FSLSnapshot *snapshot;

- (instancetype)init NS_UNAVAILABLE;
- (nullable instancetype)initWithStore:(id<FSLStateStore>)store
                           environment:(NSString *)environment
                        cleanupDomains:(nullable NSArray<id<FSLCleanupDomain>> *)domains
                                 error:(NSError *_Nullable *_Nullable)error
    NS_DESIGNATED_INITIALIZER;

- (BOOL)registerCleanupDomain:(id<FSLCleanupDomain>)domain
                        error:(NSError *_Nullable *_Nullable)error;
- (nullable FSLSnapshot *)openWithError:(NSError *_Nullable *_Nullable)error;
- (nullable FSLRealm *)createRealmWithError:(NSError *_Nullable *_Nullable)error;
- (nullable FSLCapture *)captureRealm:(FSLRealm *)realm error:(NSError *_Nullable *_Nullable)error;
- (void)revokeRealm;
- (BOOL)isCurrentCapture:(FSLCapture *)capture;
- (nullable FSLCredentials *)credentialsForCapture:(FSLCapture *)capture
                                             error:(NSError *_Nullable *_Nullable)error;

- (nullable FSLSnapshot *)loginWithCapture:(FSLCapture *)capture
                                 accountId:(NSString *)accountId
                               credentials:(FSLCredentials *)credentials
                                 expiresAt:(int64_t)expiresAt
                                     error:(NSError *_Nullable *_Nullable)error;
- (nullable FSLSnapshot *)logoutWithError:(NSError *_Nullable *_Nullable)error;
- (nullable FSLSnapshot *)switchEnvironment:(NSString *)environment
                                      error:(NSError *_Nullable *_Nullable)error;
- (nullable FSLSnapshot *)installationResetWithError:(NSError *_Nullable *_Nullable)error;
- (nullable FSLSnapshot *)refreshWithCapture:(FSLCapture *)capture
                                 credentials:(FSLCredentials *)credentials
                                   expiresAt:(int64_t)expiresAt
                                       error:(NSError *_Nullable *_Nullable)error;

- (id<FSLSubscription>)subscribe:(void (^)(FSLSnapshot *snapshot))observer;
@end

@interface FSLLease : NSObject
- (instancetype)init NS_UNAVAILABLE;
- (void)close;
@end

@interface FSLIdentityAuthority : NSObject <FSLCleanupDomain>
@property(nonatomic, copy, readonly) NSString *name;

- (instancetype)init NS_UNAVAILABLE;
- (instancetype)initWithOwner:(FSLOwner *)owner;
- (instancetype)initWithOwner:(FSLOwner *)owner
          drainTimeoutSeconds:(NSTimeInterval)drainTimeoutSeconds NS_DESIGNATED_INITIALIZER;

- (BOOL)registerCleanupDomain:(id<FSLCleanupDomain>)domain
                        error:(NSError *_Nullable *_Nullable)error;
- (nullable FSLCapture *)captureRealm:(FSLRealm *)realm error:(NSError *_Nullable *_Nullable)error;
- (BOOL)assertCurrentCapture:(FSLCapture *)capture error:(NSError *_Nullable *_Nullable)error;
- (nullable FSLLease *)enterCapture:(FSLCapture *)capture
                      cancelHandler:(void (^_Nullable)(void))cancelHandler
                              error:(NSError *_Nullable *_Nullable)error;
- (nullable FSLCredentials *)credentialsForCapture:(FSLCapture *)capture
                                             error:(NSError *_Nullable *_Nullable)error;
- (BOOL)revokeAndDrainWithError:(NSError *_Nullable *_Nullable)error;
- (BOOL)cleanupForTargetIdentity:(FSLIdentity *)targetIdentity
                           error:(NSError *_Nullable *_Nullable)error;
@end

NS_ASSUME_NONNULL_END
