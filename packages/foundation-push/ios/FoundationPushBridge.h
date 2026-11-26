#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

FOUNDATION_EXPORT NSErrorDomain const FPUXPushBridgeErrorDomain;

typedef NS_ERROR_ENUM(FPUXPushBridgeErrorDomain, FPUXPushBridgeErrorCode) {
  FPUXPushErrorConsentRequired = 3001,
  FPUXPushErrorPermissionDenied = 3002,
  FPUXPushErrorInvalidUser = 3003,
  FPUXPushErrorUserMismatch = 3004,
  FPUXPushErrorNoDeepLink = 3005,
};

typedef NS_ENUM(NSInteger, FPUXPushChannel) {
  FPUXPushChannelAPNs = 0,
  FPUXPushChannelMock = 1,
  FPUXPushChannelGeTui = 2,
};

typedef NS_ENUM(NSInteger, FPUXPushPermissionStatus) {
  FPUXPushPermissionStatusDenied = 0,
  FPUXPushPermissionStatusGranted = 1,
};

@interface FPUXPushRegistration : NSObject <NSCopying>

@property (nonatomic, readonly) FPUXPushChannel channel;
@property (nonatomic, copy, readonly) NSString *deviceToken;
@property (nonatomic, copy, readonly) NSString *userId;
@property (nonatomic, readonly) NSInteger sessionEpoch;

- (instancetype)initWithChannel:(FPUXPushChannel)channel
                    deviceToken:(NSString *)deviceToken
                         userId:(NSString *)userId
                   sessionEpoch:(NSInteger)sessionEpoch NS_DESIGNATED_INITIALIZER;

- (instancetype)init NS_UNAVAILABLE;

@end

/**
 * iOS APNs-compatible push bridge enforcing privacy consent gating, automatic token unbind
 * and badge reset on account switch / logout, and cross-account deep-link target guards.
 */
@interface FPUXPushBridge : NSObject

@property (nonatomic, readonly) FPUXPushChannel channel;
@property (nonatomic, readonly, getter=isConsentGranted) BOOL consentGranted;
@property (nonatomic, readonly) FPUXPushPermissionStatus permissionStatus;
@property (nonatomic, readonly) NSInteger badgeCount;
@property (nonatomic, readonly) NSUInteger unbindCount;
@property (nonatomic, copy, readonly, nullable) FPUXPushRegistration *activeRegistration;
@property (nonatomic, copy, readonly, nullable) NSString *lastUnboundUserId;

- (instancetype)initWithChannel:(FPUXPushChannel)channel NS_DESIGNATED_INITIALIZER;
- (instancetype)init;

- (void)setConsentGranted:(BOOL)granted;
- (void)setPermissionStatus:(FPUXPushPermissionStatus)status;
- (FPUXPushPermissionStatus)requestPermission;

/**
 * Stores a hex-encoded APNs device token delivered by UIApplicationDelegate.
 */
- (NSString *)didRegisterForRemoteNotificationsWithDeviceToken:(NSData *)deviceToken;
- (NSString *)fetchDeviceToken;

- (nullable FPUXPushRegistration *)registerForUserId:(nullable NSString *)userId
                                        sessionEpoch:(NSInteger)sessionEpoch
                                               error:(NSError * _Nullable * _Nullable)error;

/**
 * Unbinds any previously bound user token, resets badge count to 0, and optionally binds nextUserId
 * when consent is granted.
 */
- (nullable FPUXPushRegistration *)unbindOnSessionChangeToUserId:(nullable NSString *)nextUserId
                                                       nextEpoch:(NSInteger)nextEpoch
                                                           error:(NSError * _Nullable * _Nullable)error;

- (void)revokeConsent;
- (void)setBadgeCount:(NSInteger)count;

- (nullable NSString *)routeNotificationClickWithDeepLinkUri:(nullable NSString *)deepLinkUri
                                                targetUserId:(nullable NSString *)targetUserId
                                                       error:(NSError * _Nullable * _Nullable)error;

@end

NS_ASSUME_NONNULL_END
