#import "FoundationBiometricsBridge.h"

#import <LocalAuthentication/LocalAuthentication.h>
#import <TargetConditionals.h>
#import <mach-o/dyld.h>
#import <sys/sysctl.h>
#import <unistd.h>

NSString *const FBMErrorUnavailable = @"E_BIOMETRICS_UNAVAILABLE";
NSString *const FBMErrorLockedOut = @"E_BIOMETRICS_LOCKED_OUT";
NSString *const FBMErrorCancelled = @"E_BIOMETRICS_CANCELLED";
NSString *const FBMErrorEpochStale = @"E_BIOMETRICS_EPOCH_STALE";
NSString *const FBMErrorRiskEnvironmentBlocked = @"E_RISK_ENVIRONMENT_BLOCKED";

@implementation FBMRiskAssessment

- (instancetype)initWithLevel:(NSString *)level
                        score:(NSInteger)score
                      signals:(NSArray<NSString *> *)signals
                      blocked:(BOOL)blocked {
  self = [super init];
  if (self != nil) {
    _level = [level copy];
    _score = score;
    _signals = [signals copy];
    _blocked = blocked;
  }
  return self;
}

@end

@implementation FBMBiometricAuthResult

- (instancetype)initWithOk:(BOOL)ok
                      kind:(nullable NSString *)kind
                 errorCode:(nullable NSString *)errorCode
                   message:(nullable NSString *)message {
  self = [super init];
  if (self != nil) {
    _ok = ok;
    _kind = [kind copy];
    _errorCode = [errorCode copy];
    _message = [message copy];
  }
  return self;
}

+ (instancetype)successWithKind:(NSString *)kind {
  return [[self alloc] initWithOk:YES kind:kind errorCode:nil message:nil];
}

+ (instancetype)failureWithCode:(NSString *)errorCode message:(nullable NSString *)message {
  return [[self alloc] initWithOk:NO kind:nil errorCode:errorCode message:message];
}

@end

namespace {

BOOL FBMIsDebuggerAttached() {
  int mib[4] = {CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()};
  struct kinfo_proc info;
  memset(&info, 0, sizeof(info));
  size_t size = sizeof(info);
  if (sysctl(mib, 4, &info, &size, nullptr, 0) != 0) {
    return NO;
  }
  return (info.kp_proc.p_flag & P_TRACED) != 0;
}

BOOL FBMIsJailbreakArtifactPresent() {
#if TARGET_OS_IPHONE && !TARGET_OS_SIMULATOR
  NSArray<NSString *> *paths = @[
    @"/Applications/Cydia.app",
    @"/Library/MobileSubstrate/MobileSubstrate.dylib",
    @"/usr/sbin/sshd",
    @"/etc/apt",
    @"/private/var/lib/apt/",
  ];
  NSFileManager *fm = [NSFileManager defaultManager];
  for (NSString *path in paths) {
    if ([fm fileExistsAtPath:path]) {
      return YES;
    }
  }
#endif
  return NO;
}

BOOL FBMIsHookDylibLoaded() {
  const uint32_t count = _dyld_image_count();
  for (uint32_t i = 0; i < count; ++i) {
    const char *name = _dyld_get_image_name(i);
    if (name == nullptr) {
      continue;
    }
    NSString *imageName = [NSString stringWithUTF8String:name];
    if (imageName == nil) {
      continue;
    }
    NSString *lower = [imageName lowercaseString];
    if ([lower containsString:@"fridagadget"] ||
        [lower containsString:@"mobilesubstrate"] ||
        [lower containsString:@"libhooker"] ||
        [lower containsString:@"substitute"]) {
      return YES;
    }
  }
  return NO;
}

NSString *FBMKindFromContext(LAContext *context) {
  switch (context.biometryType) {
    case LABiometryTypeFaceID:
      return @"face_id";
    case LABiometryTypeTouchID:
      return @"touch_id";
    default:
      return @"none";
  }
}

NSString *FBMMapLAErrorCode(NSError *error) {
  if (error == nil) {
    return FBMErrorUnavailable;
  }
  switch (error.code) {
    case LAErrorUserCancel:
    case LAErrorAppCancel:
    case LAErrorSystemCancel:
      return FBMErrorCancelled;
    case LAErrorBiometryLockout:
      return FBMErrorLockedOut;
    case LAErrorBiometryNotAvailable:
    case LAErrorBiometryNotEnrolled:
    default:
      return FBMErrorUnavailable;
  }
}

}  // namespace

@interface FBMContextBridge ()
@property(nonatomic, assign, readwrite) NSInteger sessionEpoch;
@property(nonatomic, assign, readwrite) NSInteger contextInvalidationCount;
@property(nonatomic, strong, nullable) LAContext *activeContext;
@end

@implementation FBMContextBridge

- (instancetype)init {
  return [self initWithSessionEpoch:0];
}

- (instancetype)initWithSessionEpoch:(NSInteger)sessionEpoch {
  self = [super init];
  if (self != nil) {
    _sessionEpoch = sessionEpoch;
    _contextInvalidationCount = 0;
  }
  return self;
}

- (NSString *)availableBiometricKind {
  LAContext *context = [[LAContext alloc] init];
  NSError *error = nil;
  if (![context canEvaluatePolicy:LAPolicyDeviceOwnerAuthenticationWithBiometrics error:&error]) {
    return @"none";
  }
  return FBMKindFromContext(context);
}

- (NSArray<NSString *> *)collectRiskSignals {
  if (self.riskProbeHook != nil) {
    return self.riskProbeHook();
  }
  NSMutableArray<NSString *> *signals = [NSMutableArray array];
  if (FBMIsJailbreakArtifactPresent()) {
    [signals addObject:@"jailbroken"];
  }
  if (FBMIsHookDylibLoaded()) {
    [signals addObject:@"hook_detected"];
  }
  if (FBMIsDebuggerAttached()) {
    [signals addObject:@"debugger_attached"];
  }
#if TARGET_OS_SIMULATOR
  [signals addObject:@"emulator"];
#endif
  return [signals copy];
}

+ (FBMRiskAssessment *)evaluateRiskSignals:(NSArray<NSString *> *)signals
                           blockOnCritical:(BOOL)blockOnCritical {
  NSMutableArray<NSString *> *unique = [NSMutableArray array];
  NSMutableSet<NSString *> *seen = [NSMutableSet set];
  for (NSString *signal in signals) {
    if (![seen containsObject:signal]) {
      [seen addObject:signal];
      [unique addObject:signal];
    }
  }

  NSInteger score = 0;
  BOOL hasCritical = NO;
  BOOL hasHigh = NO;
  BOOL hasMedium = NO;

  for (NSString *signal in unique) {
    if ([signal isEqualToString:@"rooted"] || [signal isEqualToString:@"jailbroken"]) {
      score = MIN(100, score + 95);
      hasCritical = YES;
    } else if ([signal isEqualToString:@"hook_detected"]) {
      score = MIN(100, score + 90);
      hasCritical = YES;
    } else if ([signal isEqualToString:@"debugger_attached"]) {
      score = MIN(100, score + 70);
      hasHigh = YES;
    } else if ([signal isEqualToString:@"emulator"]) {
      score = MIN(100, score + 40);
      hasMedium = YES;
    }
  }

  NSString *level = @"low";
  if (hasCritical) {
    level = @"critical";
  } else if (hasHigh) {
    level = @"high";
  } else if (hasMedium) {
    level = @"medium";
  }

  BOOL blocked = hasCritical && blockOnCritical;
  return [[FBMRiskAssessment alloc] initWithLevel:level
                                            score:score
                                          signals:unique
                                          blocked:blocked];
}

- (void)onSessionChangedEpoch:(NSInteger)epoch {
  @synchronized(self) {
    self.sessionEpoch = epoch;
    if (self.activeContext != nil) {
      [self.activeContext invalidate];
      self.activeContext = nil;
      self.contextInvalidationCount += 1;
    }
  }
}

- (void)authenticateWithReason:(NSString *)reason
                        userId:(NSString *)userId
                  sessionEpoch:(NSInteger)sessionEpoch
   allowDevicePasscodeFallback:(BOOL)allowDevicePasscodeFallback
                requireLowRisk:(BOOL)requireLowRisk
                    completion:(FBMAuthCompletion)completion {
  (void)userId;
  NSInteger currentEpoch = 0;
  @synchronized(self) {
    currentEpoch = self.sessionEpoch;
  }

  if (sessionEpoch != currentEpoch) {
    completion([FBMBiometricAuthResult
        failureWithCode:FBMErrorEpochStale
                message:@"Session epoch mismatch"]);
    return;
  }

  if (requireLowRisk) {
    NSArray<NSString *> *signals = [self collectRiskSignals];
    FBMRiskAssessment *assessment = [FBMContextBridge evaluateRiskSignals:signals
                                                          blockOnCritical:YES];
    if (assessment.blocked || ![assessment.level isEqualToString:@"low"]) {
      completion([FBMBiometricAuthResult
          failureWithCode:FBMErrorRiskEnvironmentBlocked
                  message:@"Biometric authentication blocked due to device risk"]);
      return;
    }
  }

  if (self.biometricEvaluateHook != nil) {
    __weak FBMContextBridge *weakSelf = self;
    self.biometricEvaluateHook(
        reason, allowDevicePasscodeFallback, ^(FBMBiometricAuthResult *result) {
          __strong FBMContextBridge *strongSelf = weakSelf;
          if (strongSelf == nil) {
            completion([FBMBiometricAuthResult failureWithCode:FBMErrorEpochStale
                                                       message:@"Bridge deallocated"]);
            return;
          }
          NSInteger afterEpoch = 0;
          @synchronized(strongSelf) {
            afterEpoch = strongSelf.sessionEpoch;
          }
          if (afterEpoch != sessionEpoch) {
            completion([FBMBiometricAuthResult
                failureWithCode:FBMErrorEpochStale
                        message:@"Session changed during biometric authentication"]);
            return;
          }
          completion(result);
        });
    return;
  }

  LAContext *context = [[LAContext alloc] init];
  @synchronized(self) {
    self.activeContext = context;
  }

  LAPolicy policy = allowDevicePasscodeFallback
                        ? LAPolicyDeviceOwnerAuthentication
                        : LAPolicyDeviceOwnerAuthenticationWithBiometrics;

  NSError *canEvalError = nil;
  if (![context canEvaluatePolicy:policy error:&canEvalError]) {
    @synchronized(self) {
      if (self.activeContext == context) {
        self.activeContext = nil;
      }
    }
    completion([FBMBiometricAuthResult
        failureWithCode:FBMMapLAErrorCode(canEvalError)
                message:canEvalError.localizedDescription]);
    return;
  }

  NSString *kind = FBMKindFromContext(context);
  __weak FBMContextBridge *weakSelf = self;
  [context evaluatePolicy:policy
          localizedReason:reason
                    reply:^(BOOL success, NSError *_Nullable evalError) {
                      __strong FBMContextBridge *strongSelf = weakSelf;
                      NSInteger afterEpoch = -1;
                      if (strongSelf != nil) {
                        @synchronized(strongSelf) {
                          if (strongSelf.activeContext == context) {
                            strongSelf.activeContext = nil;
                          }
                          afterEpoch = strongSelf.sessionEpoch;
                        }
                      }
                      if (strongSelf == nil || afterEpoch != sessionEpoch) {
                        completion([FBMBiometricAuthResult
                            failureWithCode:FBMErrorEpochStale
                                    message:@"Session changed during biometric authentication"]);
                        return;
                      }
                      if (success) {
                        completion([FBMBiometricAuthResult successWithKind:kind]);
                      } else {
                        completion([FBMBiometricAuthResult
                            failureWithCode:FBMMapLAErrorCode(evalError)
                                    message:evalError.localizedDescription]);
                      }
                    }];
}

@end
