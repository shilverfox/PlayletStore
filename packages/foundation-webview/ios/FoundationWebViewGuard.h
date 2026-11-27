#import <Foundation/Foundation.h>
#import <WebKit/WebKit.h>

NS_ASSUME_NONNULL_BEGIN

FOUNDATION_EXPORT NSErrorDomain const FVWWebViewGuardErrorDomain;

typedef NS_ERROR_ENUM(FVWWebViewGuardErrorDomain, FVWWebViewGuardErrorCode) {
  FVWWebViewErrorUrlBlocked = 5001,
  FVWWebViewErrorBridgeMethodDenied = 5002,
  FVWWebViewErrorAuthOriginDenied = 5003,
  FVWWebViewErrorNoAuthSession = 5004,
};

@interface FVWWebViewSecurityPolicy : NSObject <NSCopying>

@property (nonatomic, copy, readonly) NSArray<NSString *> *allowedHosts;
@property (nonatomic, copy, readonly) NSArray<NSString *> *authTrustedHosts;
@property (nonatomic, readonly) BOOL allowLoopbackHttp;
@property (nonatomic, copy, readonly) NSSet<NSString *> *allowedBridgeMethods;

- (instancetype)initWithAllowedHosts:(NSArray<NSString *> *)allowedHosts
                    authTrustedHosts:(nullable NSArray<NSString *> *)authTrustedHosts
                   allowLoopbackHttp:(BOOL)allowLoopbackHttp
                allowedBridgeMethods:(NSArray<NSString *> *)allowedBridgeMethods
    NS_DESIGNATED_INITIALIZER;

- (instancetype)init NS_UNAVAILABLE;

@end

@interface FVWWebViewBridgeResult : NSObject

@property (nonatomic, copy, readonly) NSString *requestId;
@property (nonatomic, readonly, getter=isOk) BOOL ok;
@property (nonatomic, copy, readonly, nullable) NSDictionary<NSString *, id> *data;
@property (nonatomic, copy, readonly, nullable) NSString *errorCode;
@property (nonatomic, copy, readonly, nullable) NSString *errorMessage;

- (instancetype)initWithRequestId:(NSString *)requestId
                               ok:(BOOL)ok
                             data:(nullable NSDictionary<NSString *, id> *)data
                        errorCode:(nullable NSString *)errorCode
                     errorMessage:(nullable NSString *)errorMessage NS_DESIGNATED_INITIALIZER;

- (instancetype)init NS_UNAVAILABLE;

@end

/**
 * iOS WKWebView security guard implementing WKNavigationDelegate + WKScriptMessageHandler with
 * strict URL allowlisting, auth origin isolation, JSBridge method allowlisting, and session-epoch
 * cookie/WebStorage revocation.
 */
@interface FVWWebViewGuard : NSObject <WKNavigationDelegate, WKScriptMessageHandler>

@property (nonatomic, copy, readonly) FVWWebViewSecurityPolicy *policy;
@property (nonatomic, readonly) NSInteger sessionEpoch;
@property (nonatomic, copy, readonly, nullable) NSString *cachedAuthHeader;
@property (nonatomic, readonly) NSUInteger teardownCount;
@property (nonatomic, strong, nullable) WKWebsiteDataStore *websiteDataStore;
@property (nonatomic, copy, nullable) void (^onSessionTeardown)(NSInteger previousEpoch,
                                                                NSInteger nextEpoch);
@property (nonatomic, copy, nullable) void (^onBridgeResult)(FVWWebViewBridgeResult *result);

- (instancetype)initWithPolicy:(FVWWebViewSecurityPolicy *)policy
           initialSessionEpoch:(NSInteger)initialSessionEpoch NS_DESIGNATED_INITIALIZER;
- (instancetype)initWithPolicy:(FVWWebViewSecurityPolicy *)policy;
- (instancetype)init NS_UNAVAILABLE;

- (void)setAuthHeader:(nullable NSString *)authHeader;

- (BOOL)validateNavigationUrl:(nullable NSString *)rawUrl
                        error:(NSError * _Nullable * _Nullable)error;

- (BOOL)canInjectAuthHeaderForUrl:(nullable NSString *)rawUrl;

- (FVWWebViewBridgeResult *)dispatchBridgeRequestId:(NSString *)requestId
                                             method:(NSString *)method
                                          originUrl:(NSString *)originUrl
                                             params:(nullable NSDictionary<NSString *, id> *)params;

- (void)revokeSessionEpoch:(NSInteger)nextEpoch;

@end

NS_ASSUME_NONNULL_END
