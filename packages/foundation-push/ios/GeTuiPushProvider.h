#import <Foundation/Foundation.h>
#import "FoundationPushBridge.h"

NS_ASSUME_NONNULL_BEGIN

/**
 * Configuration for GeTui (个推) iOS Push SDK.
 */
@interface FPUXGeTuiConfig : NSObject <NSCopying>

@property (nonatomic, copy, readonly) NSString *appId;
@property (nonatomic, copy, readonly) NSString *appKey;
@property (nonatomic, copy, readonly, nullable) NSString *appSecret;
@property (nonatomic, readonly) BOOL enableVendorChannels;

- (instancetype)initWithAppId:(NSString *)appId
                       appKey:(NSString *)appKey
                    appSecret:(nullable NSString *)appSecret
         enableVendorChannels:(BOOL)enableVendorChannels NS_DESIGNATED_INITIALIZER;

- (instancetype)init NS_UNAVAILABLE;

@end

/**
 * Thin driver protocol wrapping GeTui iOS SDK (GeTuiSdk) methods:
 * - startWithAppId:appKey:appSecret:
 * - clientId
 * - bindAlias:sequenceNum:
 * - unbindAlias:sequenceNum:
 * - setBadge:
 * - turnOffPush
 */
@protocol FPUXGeTuiSdkDriver <NSObject>

- (void)startWithAppId:(NSString *)appId
                appKey:(NSString *)appKey
             appSecret:(nullable NSString *)appSecret;
- (nullable NSString *)clientId;
- (BOOL)bindAlias:(NSString *)alias sequenceNum:(NSString *)sequenceNum;
- (BOOL)unbindAlias:(NSString *)alias sequenceNum:(NSString *)sequenceNum;
- (void)setBadge:(NSUInteger)badge;
- (void)turnOffPush;
- (FPUXPushPermissionStatus)requestPermission;

@end

/**
 * iOS GeTui (个推) push provider enforcing MIIT privacy compliance:
 * - startWithAppId:appKey:appSecret: is strictly blocked before consentGranted == YES.
 * - fetchClientIdWithError: and bindAliasForUserId:sessionEpoch:error: fail with
 *   FPUXPushErrorConsentRequired ("E_CONSENT_REQUIRED") before consent.
 * - revokeConsent immediately calls turnOffPush and resets badge count to 0.
 */
@interface FPUXGeTuiPushProvider : NSObject

@property (nonatomic, copy, readonly) FPUXGeTuiConfig *config;
@property (nonatomic, readonly) FPUXPushChannel channel;
@property (nonatomic, readonly, getter=isConsentGranted) BOOL consentGranted;
@property (nonatomic, readonly, getter=isInitialized) BOOL initialized;
@property (nonatomic, readonly) NSInteger badgeCount;

- (instancetype)initWithConfig:(FPUXGeTuiConfig *)config
                        driver:(id<FPUXGeTuiSdkDriver>)driver NS_DESIGNATED_INITIALIZER;

- (instancetype)init NS_UNAVAILABLE;

- (void)setConsentGranted:(BOOL)granted;
- (FPUXPushPermissionStatus)requestPermission;

- (nullable NSString *)fetchClientIdWithError:(NSError * _Nullable * _Nullable)error;

- (BOOL)bindAliasForUserId:(nullable NSString *)userId
              sessionEpoch:(NSInteger)sessionEpoch
                     error:(NSError * _Nullable * _Nullable)error;

- (BOOL)unbindAliasForUserId:(nullable NSString *)userId
                sessionEpoch:(NSInteger)sessionEpoch;

- (void)setBadgeCount:(NSInteger)count;
- (void)revokeConsent;

@end

NS_ASSUME_NONNULL_END
