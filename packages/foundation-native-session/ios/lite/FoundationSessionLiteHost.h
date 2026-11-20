#import "FoundationSessionLiteOwner.h"

NS_ASSUME_NONNULL_BEGIN

@interface FSLScopedStorageDomain : NSObject <FSLCleanupDomain>
@property(nonatomic, copy, readonly) NSString *name;
@property(nonatomic, copy, readonly) NSString *rootDirectory;

- (instancetype)init NS_UNAVAILABLE;
- (instancetype)initWithRootDirectory:(NSString *)rootDirectory NS_DESIGNATED_INITIALIZER;

- (NSString *)namespaceDirectoryForIdentity:(FSLIdentity *)identity;

- (nullable NSString *)storageGetForCapture:(FSLCapture *)capture
                                  authority:(FSLIdentityAuthority *)authority
                                        key:(NSString *)key
                                      found:(BOOL *_Nullable)found
                                      error:(NSError *_Nullable *_Nullable)error;
- (BOOL)storageSetForCapture:(FSLCapture *)capture
                   authority:(FSLIdentityAuthority *)authority
                         key:(NSString *)key
                       value:(nullable NSString *)value
                       error:(NSError *_Nullable *_Nullable)error;
- (nullable FSLScopedDocument *)readScopedForCapture:(FSLCapture *)capture
                                           authority:(FSLIdentityAuthority *)authority
                                            moduleId:(NSString *)moduleId
                                               error:(NSError *_Nullable *_Nullable)error;
- (BOOL)compareAndSetScopedForCapture:(FSLCapture *)capture
                            authority:(FSLIdentityAuthority *)authority
                             moduleId:(NSString *)moduleId
                      expectedVersion:(int64_t)expectedVersion
                                 data:(NSString *)data
                              updated:(BOOL *)updated
                                error:(NSError *_Nullable *_Nullable)error;
@end

@interface FSLURLSessionNetworkExecutor : NSObject <FSLNetworkExecutor>
- (instancetype)init;
@end

typedef BOOL (^FSLTransportPolicyBlock)(NSURL *url);

@interface FSLHostConfiguration : NSObject
@property(nonatomic, copy, readonly) NSString *rootDirectory;
@property(nonatomic, copy, readonly, nullable) NSString *origin;
@property(nonatomic, copy, nullable) NSString *networkOrigin;
@property(nonatomic, strong, readonly, nullable) id<FSLAuthenticationProvider>
    authenticationProvider;
@property(nonatomic, strong, readonly, nullable) id<FSLNetworkExecutor> networkExecutor;
@property(nonatomic, copy, readonly, nullable) FSLTransportPolicyBlock transportPolicy;
@property(nonatomic, copy, readonly) NSArray<id<FSLCleanupDomain>> *additionalCleanupDomains;

- (instancetype)init NS_UNAVAILABLE;
- (instancetype)initWithRootDirectory:(NSString *)rootDirectory
                               origin:(nullable NSString *)origin
               authenticationProvider:(nullable id<FSLAuthenticationProvider>)provider
                      networkExecutor:(nullable id<FSLNetworkExecutor>)networkExecutor
                      transportPolicy:(nullable FSLTransportPolicyBlock)transportPolicy
             additionalCleanupDomains:
                 (nullable NSArray<id<FSLCleanupDomain>> *)additionalCleanupDomains
    NS_DESIGNATED_INITIALIZER;
@end

@interface FSLServices : NSObject
@property(nonatomic, strong, readonly) FSLHostConfiguration *configuration;
@property(nonatomic, strong, readonly) FSLOwner *owner;
@property(nonatomic, strong, readonly) FSLIdentityAuthority *authority;
@property(nonatomic, strong, readonly) FSLScopedStorageDomain *storage;
@property(nonatomic, strong, readonly) id<FSLNetworkExecutor> networkExecutor;
@property(nonatomic, strong, readonly) dispatch_queue_t ioQueue;

- (instancetype)init NS_UNAVAILABLE;
- (nullable instancetype)initWithConfiguration:(FSLHostConfiguration *)configuration
                                   environment:(NSString *)environment
                                         error:(NSError *_Nullable *_Nullable)error
    NS_DESIGNATED_INITIALIZER;

- (nullable FSLSnapshot *)openWithError:(NSError *_Nullable *_Nullable)error;
- (void)openWithCompletion:(void (^)(FSLSnapshot *_Nullable snapshot,
                                     NSError *_Nullable error))completion;

- (nullable FSLRealm *)createRealmWithError:(NSError *_Nullable *_Nullable)error;
- (BOOL)closeRealm:(FSLRealm *)realm error:(NSError *_Nullable *_Nullable)error;
- (FSLSnapshot *)snapshot;
- (nullable FSLCapture *)captureRealm:(FSLRealm *)realm error:(NSError *_Nullable *_Nullable)error;

- (void)loginWithRealm:(FSLRealm *)realm
         accountIdHint:(nullable NSString *)accountIdHint
            completion:
                (void (^)(FSLSnapshot *_Nullable snapshot, NSError *_Nullable error))completion;
- (void)refreshWithRealm:(FSLRealm *)realm
              completion:
                  (void (^)(FSLSnapshot *_Nullable snapshot, NSError *_Nullable error))completion;
- (nullable FSLSnapshot *)logoutWithRealm:(FSLRealm *)realm
                                    error:(NSError *_Nullable *_Nullable)error;
- (nullable FSLSnapshot *)switchRealm:(FSLRealm *)realm
                        toEnvironment:(NSString *)environment
                                error:(NSError *_Nullable *_Nullable)error;

- (nullable NSString *)storageGetWithRealm:(FSLRealm *)realm
                                       key:(NSString *)key
                                     found:(BOOL *_Nullable)found
                                     error:(NSError *_Nullable *_Nullable)error;
- (BOOL)storageSetWithRealm:(FSLRealm *)realm
                        key:(NSString *)key
                      value:(nullable NSString *)value
                      error:(NSError *_Nullable *_Nullable)error;
- (nullable FSLScopedDocument *)readScopedWithRealm:(FSLRealm *)realm
                                           moduleId:(NSString *)moduleId
                                              error:(NSError *_Nullable *_Nullable)error;
- (BOOL)compareAndSetScopedWithRealm:(FSLRealm *)realm
                            moduleId:(NSString *)moduleId
                     expectedVersion:(int64_t)expectedVersion
                                data:(NSString *)data
                             updated:(BOOL *)updated
                               error:(NSError *_Nullable *_Nullable)error;

- (void)networkRequestWithRealm:(FSLRealm *)realm
                            url:(NSString *)urlString
                         method:(NSString *)method
                           body:(nullable NSString *)body
                        headers:(nullable NSDictionary<NSString *, NSString *> *)headers
                  authenticated:(BOOL)authenticated
                       download:(BOOL)download
                      requestId:(nullable NSString *)requestId
                     completion:(void (^)(FSLNetworkResult *_Nullable result,
                                          NSError *_Nullable error))completion;
- (BOOL)cancelNetworkRequestWithRealm:(FSLRealm *)realm
                            requestId:(NSString *)requestId
                            cancelled:(BOOL *_Nullable)cancelled
                                error:(NSError *_Nullable *_Nullable)error;

- (void)revokeAndDrainRealmIfCurrent:(nullable FSLRealm *)realm;
@end

/// Native-only host installation singleton. Never exposed directly to JS.
@interface FSLHost : NSObject
+ (BOOL)installWithConfiguration:(FSLHostConfiguration *)configuration
                           error:(NSError *_Nullable *_Nullable)error;
+ (BOOL)isInstalled;
+ (nullable NSString *)networkOrigin;
+ (void)resetForTesting;
+ (nullable FSLServices *)servicesForEnvironment:(NSString *)environment
                                           error:(NSError *_Nullable *_Nullable)error;
@end

NS_ASSUME_NONNULL_END
