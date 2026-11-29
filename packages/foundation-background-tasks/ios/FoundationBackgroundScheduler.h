#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

FOUNDATION_EXPORT NSErrorDomain const FBGTaskSchedulerErrorDomain;

typedef NS_ERROR_ENUM(FBGTaskSchedulerErrorDomain, FBGTaskSchedulerErrorCode) {
  FBGTaskSchedulerErrorConsentRequired = 7101,
  FBGTaskSchedulerErrorAlreadyRunning = 7102,
  FBGTaskSchedulerErrorInvalidTaskId = 7103,
  FBGTaskSchedulerErrorSubmitFailed = 7104,
};

typedef NS_ENUM(NSInteger, FBGTaskRequestKind) {
  FBGTaskRequestKindAppRefresh = 0,
  FBGTaskRequestKindProcessing = 1,
};

/**
 * iOS BGTaskScheduler adapter (with macOS runtime-harness compatibility) for
 * @foundation/background-tasks:
 * - Supports BGAppRefreshTaskRequest and BGProcessingTaskRequest scheduling
 * - Enforces privacy consent gate (E_CONSENT_REQUIRED) and single-flight tracking
 * - Atomically cancels all user-scoped pending requests on session epoch change via
 *   cancelUserScopedOnSessionChangeEpoch:
 */
@interface FBGTaskScheduler : NSObject

@property (nonatomic, readonly) NSInteger sessionEpoch;
@property (nonatomic, assign, getter=isConsentGranted) BOOL consentGranted;
@property (nonatomic, copy, readonly) NSSet<NSString *> *scheduledTaskIds;
@property (nonatomic, copy, readonly) NSSet<NSString *> *userScopedTaskIds;

/**
 * Optional hooks for deterministic unit/runtime testing without live BGTaskScheduler registration.
 * When nil on iOS, FBGTaskScheduler delegates directly to [BGTaskScheduler sharedScheduler].
 */
@property (nonatomic, copy, nullable) BOOL (^submitRequestHook)(NSString *taskId,
                                                              FBGTaskRequestKind kind,
                                                              BOOL requiresNetwork,
                                                              BOOL requiresCharging,
                                                              NSTimeInterval minIntervalSec,
                                                              NSError * _Nullable * _Nullable error);
@property (nonatomic, copy, nullable) void (^cancelIdentifierHook)(NSString *taskId);

- (instancetype)init NS_DESIGNATED_INITIALIZER;

- (BOOL)scheduleTaskWithIdentifier:(NSString *)taskId
                              kind:(FBGTaskRequestKind)kind
                   requiresNetwork:(BOOL)requiresNetwork
                  requiresCharging:(BOOL)requiresCharging
                    minIntervalSec:(NSTimeInterval)minIntervalSec
            requiresPrivacyConsent:(BOOL)requiresPrivacyConsent
                        userScoped:(BOOL)userScoped
                             error:(NSError * _Nullable * _Nullable)error;

- (void)cancelTaskWithIdentifier:(NSString *)taskId;

- (NSUInteger)cancelUserScopedOnSessionChangeEpoch:(NSInteger)epoch;

@end

NS_ASSUME_NONNULL_END
