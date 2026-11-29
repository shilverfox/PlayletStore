#import "FoundationBackgroundScheduler.h"
#import <TargetConditionals.h>

#if TARGET_OS_IOS
#import <BackgroundTasks/BackgroundTasks.h>
#endif

NSErrorDomain const FBGTaskSchedulerErrorDomain = @"org.foundation.backgroundtasks.error";

static NSString *const kErrorCodeConsentRequired = @"E_CONSENT_REQUIRED";
static NSString *const kErrorCodeAlreadyRunning = @"E_BG_TASK_ALREADY_RUNNING";
static NSString *const kErrorCodeInvalidTaskId = @"E_BG_TASK_NOT_FOUND";
static NSString *const kErrorCodeSubmitFailed = @"E_BG_TASK_FAILED";

static NSError *FBGMakeError(FBGTaskSchedulerErrorCode code,
                             NSString *wireCode,
                             NSString *message) {
  return [NSError errorWithDomain:FBGTaskSchedulerErrorDomain
                             code:code
                         userInfo:@{
                           NSLocalizedDescriptionKey: message,
                           @"errorCode": wireCode,
                         }];
}

@interface FBGTaskScheduler ()

@property (nonatomic, assign) NSInteger sessionEpoch;
@property (nonatomic, strong) NSMutableSet<NSString *> *mutableScheduledTaskIds;
@property (nonatomic, strong) NSMutableSet<NSString *> *mutableUserScopedTaskIds;

@end

@implementation FBGTaskScheduler

- (instancetype)init {
  self = [super init];
  if (self != nil) {
    _sessionEpoch = 0;
    _consentGranted = NO;
    _mutableScheduledTaskIds = [NSMutableSet set];
    _mutableUserScopedTaskIds = [NSMutableSet set];
  }
  return self;
}

- (NSSet<NSString *> *)scheduledTaskIds {
  @synchronized(self) {
    return [self.mutableScheduledTaskIds copy];
  }
}

- (NSSet<NSString *> *)userScopedTaskIds {
  @synchronized(self) {
    return [self.mutableUserScopedTaskIds copy];
  }
}

- (BOOL)scheduleTaskWithIdentifier:(NSString *)taskId
                              kind:(FBGTaskRequestKind)kind
                   requiresNetwork:(BOOL)requiresNetwork
                  requiresCharging:(BOOL)requiresCharging
                    minIntervalSec:(NSTimeInterval)minIntervalSec
            requiresPrivacyConsent:(BOOL)requiresPrivacyConsent
                        userScoped:(BOOL)userScoped
                             error:(NSError * _Nullable * _Nullable)error {
  NSString *trimmed =
      [taskId stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  if (trimmed.length == 0) {
    if (error != NULL) {
      *error = FBGMakeError(FBGTaskSchedulerErrorInvalidTaskId,
                            kErrorCodeInvalidTaskId,
                            @"Background task identifier must not be empty");
    }
    return NO;
  }

  @synchronized(self) {
    if (requiresPrivacyConsent && !self.consentGranted) {
      if (error != NULL) {
        NSString *msg =
            [NSString stringWithFormat:@"Task \"%@\" skipped: privacy consent required", trimmed];
        *error = FBGMakeError(FBGTaskSchedulerErrorConsentRequired, kErrorCodeConsentRequired, msg);
      }
      return NO;
    }

    if ([self.mutableScheduledTaskIds containsObject:trimmed]) {
      if (error != NULL) {
        NSString *msg =
            [NSString stringWithFormat:@"Task \"%@\" is already scheduled or running", trimmed];
        *error = FBGMakeError(FBGTaskSchedulerErrorAlreadyRunning, kErrorCodeAlreadyRunning, msg);
      }
      return NO;
    }

    if (self.submitRequestHook != nil) {
      NSError *hookError = nil;
      BOOL ok = self.submitRequestHook(trimmed,
                                       kind,
                                       requiresNetwork,
                                       requiresCharging,
                                       minIntervalSec,
                                       &hookError);
      if (!ok) {
        if (error != NULL) {
          *error = hookError ?: FBGMakeError(FBGTaskSchedulerErrorSubmitFailed,
                                             kErrorCodeSubmitFailed,
                                             @"Background task submit hook returned NO");
        }
        return NO;
      }
    } else {
#if TARGET_OS_IOS
      if (@available(iOS 13.0, *)) {
        BGTaskRequest *request = nil;
        if (kind == FBGTaskRequestKindProcessing) {
          BGProcessingTaskRequest *processing =
              [[BGProcessingTaskRequest alloc] initWithIdentifier:trimmed];
          processing.requiresNetworkConnectivity = requiresNetwork;
          processing.requiresExternalPower = requiresCharging;
          request = processing;
        } else {
          BGAppRefreshTaskRequest *refresh =
              [[BGAppRefreshTaskRequest alloc] initWithIdentifier:trimmed];
          request = refresh;
        }

        if (minIntervalSec > 0.0) {
          request.earliestBeginDate = [NSDate dateWithTimeIntervalSinceNow:minIntervalSec];
        }

        NSError *submitError = nil;
        BOOL submitted = [[BGTaskScheduler sharedScheduler] submitTaskRequest:request
                                                                        error:&submitError];
        if (!submitted) {
          if (error != NULL) {
            *error = submitError ?: FBGMakeError(FBGTaskSchedulerErrorSubmitFailed,
                                                 kErrorCodeSubmitFailed,
                                                 @"BGTaskScheduler submitTaskRequest failed");
          }
          return NO;
        }
      }
#else
      (void)kind;
      (void)requiresNetwork;
      (void)requiresCharging;
      (void)minIntervalSec;
#endif
    }

    [self.mutableScheduledTaskIds addObject:trimmed];
    if (userScoped) {
      [self.mutableUserScopedTaskIds addObject:trimmed];
    } else {
      [self.mutableUserScopedTaskIds removeObject:trimmed];
    }
    return YES;
  }
}

- (void)cancelTaskWithIdentifier:(NSString *)taskId {
  NSString *trimmed =
      [taskId stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  if (trimmed.length == 0) {
    return;
  }

  @synchronized(self) {
    [self.mutableScheduledTaskIds removeObject:trimmed];
    [self.mutableUserScopedTaskIds removeObject:trimmed];
    [self cancelPlatformTaskIdentifierLocked:trimmed];
  }
}

- (NSUInteger)cancelUserScopedOnSessionChangeEpoch:(NSInteger)epoch {
  @synchronized(self) {
    self.sessionEpoch = epoch;
    NSArray<NSString *> *toCancel = [self.mutableUserScopedTaskIds allObjects];
    for (NSString *taskId in toCancel) {
      [self.mutableScheduledTaskIds removeObject:taskId];
      [self.mutableUserScopedTaskIds removeObject:taskId];
      [self cancelPlatformTaskIdentifierLocked:taskId];
    }
    return toCancel.count;
  }
}

- (void)cancelPlatformTaskIdentifierLocked:(NSString *)taskId {
  if (self.cancelIdentifierHook != nil) {
    self.cancelIdentifierHook(taskId);
    return;
  }
#if TARGET_OS_IOS
  if (@available(iOS 13.0, *)) {
    [[BGTaskScheduler sharedScheduler] cancelTaskRequestWithIdentifier:taskId];
  }
#else
  (void)taskId;
#endif
}

@end
