#import "FoundationPushBridge.h"

NSErrorDomain const FPUXPushBridgeErrorDomain =
    @"org.foundation.push.FPUXPushBridgeErrorDomain";

static NSString *FPUXTrimmedString(NSString *_Nullable value) {
  if (value == nil) {
    return @"";
  }
  return [value stringByTrimmingCharactersInSet:
                    [NSCharacterSet whitespaceAndNewlineCharacterSet]];
}

@implementation FPUXPushRegistration

- (instancetype)initWithChannel:(FPUXPushChannel)channel
                    deviceToken:(NSString *)deviceToken
                         userId:(NSString *)userId
                   sessionEpoch:(NSInteger)sessionEpoch {
  self = [super init];
  if (self != nil) {
    _channel = channel;
    _deviceToken = [deviceToken copy];
    _userId = [userId copy];
    _sessionEpoch = sessionEpoch;
  }
  return self;
}

- (id)copyWithZone:(nullable NSZone *)zone {
  return [[[self class] allocWithZone:zone] initWithChannel:self.channel
                                                deviceToken:self.deviceToken
                                                     userId:self.userId
                                               sessionEpoch:self.sessionEpoch];
}

@end

@interface FPUXPushBridge ()

@property (nonatomic, readwrite, getter=isConsentGranted) BOOL consentGranted;
@property (nonatomic, readwrite) FPUXPushPermissionStatus permissionStatus;
@property (nonatomic, readwrite) NSInteger badgeCount;
@property (nonatomic, readwrite) NSUInteger unbindCount;
@property (nonatomic, copy, readwrite, nullable) FPUXPushRegistration *activeRegistration;
@property (nonatomic, copy, readwrite, nullable) NSString *lastUnboundUserId;
@property (nonatomic, copy, nullable) NSString *apnsDeviceToken;
@property (nonatomic, copy, nullable) NSString *currentUserId;

@end

@implementation FPUXPushBridge

- (instancetype)init {
  return [self initWithChannel:FPUXPushChannelAPNs];
}

- (instancetype)initWithChannel:(FPUXPushChannel)channel {
  self = [super init];
  if (self != nil) {
    _channel = channel;
    _consentGranted = NO;
    _permissionStatus = FPUXPushPermissionStatusGranted;
    _badgeCount = 0;
    _unbindCount = 0;
    _activeRegistration = nil;
    _lastUnboundUserId = nil;
    _apnsDeviceToken = nil;
    _currentUserId = nil;
  }
  return self;
}

- (void)setConsentGranted:(BOOL)granted {
  @synchronized(self) {
    _consentGranted = granted;
  }
}

- (void)setPermissionStatus:(FPUXPushPermissionStatus)status {
  @synchronized(self) {
    _permissionStatus = status;
  }
}

- (FPUXPushPermissionStatus)requestPermission {
  @synchronized(self) {
    if (!self.consentGranted) {
      return FPUXPushPermissionStatusDenied;
    }
    return self.permissionStatus;
  }
}

- (NSString *)didRegisterForRemoteNotificationsWithDeviceToken:(NSData *)deviceToken {
  @synchronized(self) {
    const unsigned char *bytes = static_cast<const unsigned char *>(deviceToken.bytes);
    NSUInteger length = deviceToken.length;
    NSMutableString *hex = [NSMutableString stringWithCapacity:length * 2];
    for (NSUInteger i = 0; i < length; ++i) {
      [hex appendFormat:@"%02x", bytes[i]];
    }
    self.apnsDeviceToken = [hex copy];
    return self.apnsDeviceToken;
  }
}

- (NSString *)fetchDeviceToken {
  @synchronized(self) {
    if (self.apnsDeviceToken != nil && self.apnsDeviceToken.length > 0) {
      return self.apnsDeviceToken;
    }
    switch (self.channel) {
      case FPUXPushChannelAPNs:
        return @"apns_device_token_default";
      case FPUXPushChannelGeTui:
        return @"getui_cid_default";
      case FPUXPushChannelMock:
        return @"mock_apns_token_default";
    }
  }
}

- (nullable FPUXPushRegistration *)registerForUserId:(nullable NSString *)userId
                                        sessionEpoch:(NSInteger)sessionEpoch
                                               error:(NSError * _Nullable * _Nullable)error {
  @synchronized(self) {
    if (!self.consentGranted) {
      if (error != nil) {
        *error = [NSError errorWithDomain:FPUXPushBridgeErrorDomain
                                     code:FPUXPushErrorConsentRequired
                                 userInfo:@{
                                   NSLocalizedDescriptionKey:
                                       @"Privacy consent must be granted before APNs registration.",
                                   @"errorCode": @"E_CONSENT_REQUIRED",
                                 }];
      }
      return nil;
    }

    NSString *trimmedUser = FPUXTrimmedString(userId);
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
      return nil;
    }

    if ([self requestPermission] != FPUXPushPermissionStatusGranted) {
      if (error != nil) {
        *error = [NSError errorWithDomain:FPUXPushBridgeErrorDomain
                                     code:FPUXPushErrorPermissionDenied
                                 userInfo:@{
                                   NSLocalizedDescriptionKey:
                                       @"APNs notification permission was denied.",
                                   @"errorCode": @"E_PUSH_PERMISSION_DENIED",
                                 }];
      }
      return nil;
    }

    if (self.activeRegistration != nil &&
        (![self.activeRegistration.userId isEqualToString:trimmedUser] ||
         self.activeRegistration.sessionEpoch != sessionEpoch)) {
      BOOL userChanged = ![self.activeRegistration.userId isEqualToString:trimmedUser];
      self.lastUnboundUserId = self.activeRegistration.userId;
      self.unbindCount += 1;
      self.activeRegistration = nil;
      if (userChanged) {
        self.badgeCount = 0;
      }
    }

    NSString *token = [self fetchDeviceToken];
    FPUXPushRegistration *registration =
        [[FPUXPushRegistration alloc] initWithChannel:self.channel
                                          deviceToken:token
                                               userId:trimmedUser
                                         sessionEpoch:sessionEpoch];
    self.activeRegistration = registration;
    self.currentUserId = trimmedUser;
    return [registration copy];
  }
}

- (nullable FPUXPushRegistration *)unbindOnSessionChangeToUserId:(nullable NSString *)nextUserId
                                                       nextEpoch:(NSInteger)nextEpoch
                                                           error:(NSError * _Nullable * _Nullable)error {
  @synchronized(self) {
    if (self.activeRegistration != nil) {
      self.lastUnboundUserId = self.activeRegistration.userId;
      self.unbindCount += 1;
      self.activeRegistration = nil;
    }

    self.badgeCount = 0;
    NSString *trimmedNext = FPUXTrimmedString(nextUserId);
    self.currentUserId = trimmedNext.length > 0 ? trimmedNext : nil;

    if (trimmedNext.length > 0 && self.consentGranted) {
      return [self registerForUserId:trimmedNext sessionEpoch:nextEpoch error:error];
    }
    return nil;
  }
}

- (void)revokeConsent {
  @synchronized(self) {
    self.consentGranted = NO;
    if (self.activeRegistration != nil) {
      self.lastUnboundUserId = self.activeRegistration.userId;
      self.unbindCount += 1;
      self.activeRegistration = nil;
    }
    self.currentUserId = nil;
    self.badgeCount = 0;
  }
}

- (void)setBadgeCount:(NSInteger)count {
  @synchronized(self) {
    _badgeCount = (count < 0) ? 0 : count;
  }
}

- (nullable NSString *)routeNotificationClickWithDeepLinkUri:(nullable NSString *)deepLinkUri
                                                targetUserId:(nullable NSString *)targetUserId
                                                       error:(NSError * _Nullable * _Nullable)error {
  @synchronized(self) {
    NSString *trimmedTarget = FPUXTrimmedString(targetUserId);
    if (trimmedTarget.length > 0 &&
        (self.currentUserId == nil || ![trimmedTarget isEqualToString:self.currentUserId])) {
      if (error != nil) {
        *error = [NSError errorWithDomain:FPUXPushBridgeErrorDomain
                                     code:FPUXPushErrorUserMismatch
                                 userInfo:@{
                                   NSLocalizedDescriptionKey:
                                       @"Notification targetUserId does not match the active user.",
                                   @"errorCode": @"E_PUSH_USER_MISMATCH",
                                 }];
      }
      return nil;
    }

    NSString *trimmedUri = FPUXTrimmedString(deepLinkUri);
    if (trimmedUri.length == 0) {
      if (error != nil) {
        *error = [NSError errorWithDomain:FPUXPushBridgeErrorDomain
                                     code:FPUXPushErrorNoDeepLink
                                 userInfo:@{
                                   NSLocalizedDescriptionKey:
                                       @"Notification payload does not contain a deepLinkUri.",
                                   @"errorCode": @"E_PUSH_NO_DEEPLINK",
                                 }];
      }
      return nil;
    }

    return trimmedUri;
  }
}

@end
