#import "GeTuiPushProvider.h"

static NSString *FPUXGeTuiTrimmedString(NSString *_Nullable value) {
  if (value == nil) {
    return @"";
  }
  return [value stringByTrimmingCharactersInSet:
                    [NSCharacterSet whitespaceAndNewlineCharacterSet]];
}

@implementation FPUXGeTuiConfig

- (instancetype)initWithAppId:(NSString *)appId
                       appKey:(NSString *)appKey
                    appSecret:(nullable NSString *)appSecret
         enableVendorChannels:(BOOL)enableVendorChannels {
  self = [super init];
  if (self != nil) {
    _appId = [appId copy];
    _appKey = [appKey copy];
    _appSecret = [appSecret copy];
    _enableVendorChannels = enableVendorChannels;
  }
  return self;
}

- (id)copyWithZone:(nullable NSZone *)zone {
  return [[[self class] allocWithZone:zone] initWithAppId:self.appId
                                                   appKey:self.appKey
                                                appSecret:self.appSecret
                                     enableVendorChannels:self.enableVendorChannels];
}

@end

@interface FPUXGeTuiPushProvider ()

@property (nonatomic, strong, readonly) id<FPUXGeTuiSdkDriver> driver;
@property (nonatomic, readwrite, getter=isConsentGranted) BOOL consentGranted;
@property (nonatomic, readwrite, getter=isInitialized) BOOL initialized;
@property (nonatomic, readwrite) NSInteger badgeCount;
@property (nonatomic, assign) NSUInteger sequenceCounter;

@end

@implementation FPUXGeTuiPushProvider

- (instancetype)initWithConfig:(FPUXGeTuiConfig *)config
                        driver:(id<FPUXGeTuiSdkDriver>)driver {
  self = [super init];
  if (self != nil) {
    _config = [config copy];
    _driver = driver;
    _channel = FPUXPushChannelGeTui;
    _consentGranted = NO;
    _initialized = NO;
    _badgeCount = 0;
    _sequenceCounter = 0;
  }
  return self;
}

- (void)ensureInitializedLocked {
  if (!self.consentGranted || self.initialized) {
    return;
  }
  [self.driver startWithAppId:self.config.appId
                       appKey:self.config.appKey
                    appSecret:self.config.appSecret];
  self.initialized = YES;
}

- (NSString *)nextSequenceNumberLockedWithPrefix:(NSString *)prefix
                                          userId:(NSString *)userId
                                    sessionEpoch:(NSInteger)sessionEpoch {
  self.sequenceCounter += 1;
  return [NSString stringWithFormat:@"%@_%@_%ld_%lu",
                                    prefix,
                                    userId,
                                    static_cast<long>(sessionEpoch),
                                    static_cast<unsigned long>(self.sequenceCounter)];
}

- (void)setConsentGranted:(BOOL)granted {
  @synchronized(self) {
    _consentGranted = granted;
    if (granted) {
      [self ensureInitializedLocked];
    }
  }
}

- (FPUXPushPermissionStatus)requestPermission {
  @synchronized(self) {
    if (!self.consentGranted) {
      return FPUXPushPermissionStatusDenied;
    }
    [self ensureInitializedLocked];
    return [self.driver requestPermission];
  }
}

- (nullable NSString *)fetchClientIdWithError:(NSError * _Nullable * _Nullable)error {
  @synchronized(self) {
    if (!self.consentGranted) {
      if (error != nil) {
        *error = [NSError errorWithDomain:FPUXPushBridgeErrorDomain
                                     code:FPUXPushErrorConsentRequired
                                 userInfo:@{
                                   NSLocalizedDescriptionKey:
                                       @"Privacy consent must be granted before GeTui SDK initialization.",
                                   @"errorCode": @"E_CONSENT_REQUIRED",
                                 }];
      }
      return nil;
    }
    [self ensureInitializedLocked];
    NSString *cid = FPUXGeTuiTrimmedString([self.driver clientId]);
    return cid.length > 0 ? cid : nil;
  }
}

- (BOOL)bindAliasForUserId:(nullable NSString *)userId
              sessionEpoch:(NSInteger)sessionEpoch
                     error:(NSError * _Nullable * _Nullable)error {
  @synchronized(self) {
    if (!self.consentGranted) {
      if (error != nil) {
        *error = [NSError errorWithDomain:FPUXPushBridgeErrorDomain
                                     code:FPUXPushErrorConsentRequired
                                 userInfo:@{
                                   NSLocalizedDescriptionKey:
                                       @"Privacy consent must be granted before binding GeTui alias.",
                                   @"errorCode": @"E_CONSENT_REQUIRED",
                                 }];
      }
      return NO;
    }

    NSString *trimmedUser = FPUXGeTuiTrimmedString(userId);
    if (trimmedUser.length == 0 || sessionEpoch <= 0) {
      if (error != nil) {
        *error = [NSError errorWithDomain:FPUXPushBridgeErrorDomain
                                     code:FPUXPushErrorInvalidUser
                                 userInfo:@{
                                   NSLocalizedDescriptionKey:
                                       @"Non-empty userId and positive sessionEpoch are required.",
                                   @"errorCode": @"E_PUSH_INVALID_USER",
                                 }];
      }
      return NO;
    }

    [self ensureInitializedLocked];
    NSString *sn = [self nextSequenceNumberLockedWithPrefix:@"bind"
                                                     userId:trimmedUser
                                               sessionEpoch:sessionEpoch];
    return [self.driver bindAlias:trimmedUser sequenceNum:sn];
  }
}

- (BOOL)unbindAliasForUserId:(nullable NSString *)userId
                sessionEpoch:(NSInteger)sessionEpoch {
  @synchronized(self) {
    NSString *trimmedUser = FPUXGeTuiTrimmedString(userId);
    if (trimmedUser.length == 0) {
      return NO;
    }
    NSString *sn = [self nextSequenceNumberLockedWithPrefix:@"unbind"
                                                     userId:trimmedUser
                                               sessionEpoch:sessionEpoch];
    return [self.driver unbindAlias:trimmedUser sequenceNum:sn];
  }
}

- (void)setBadgeCount:(NSInteger)count {
  @synchronized(self) {
    NSInteger clamped = (count < 0) ? 0 : count;
    _badgeCount = clamped;
    [self.driver setBadge:static_cast<NSUInteger>(clamped)];
  }
}

- (void)revokeConsent {
  @synchronized(self) {
    _consentGranted = NO;
    _initialized = NO;
    _badgeCount = 0;
    [self.driver turnOffPush];
    [self.driver setBadge:0];
  }
}

@end
