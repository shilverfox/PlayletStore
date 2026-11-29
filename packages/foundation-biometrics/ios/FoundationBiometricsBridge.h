#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

extern NSString *const FBMErrorUnavailable;
extern NSString *const FBMErrorLockedOut;
extern NSString *const FBMErrorCancelled;
extern NSString *const FBMErrorEpochStale;
extern NSString *const FBMErrorRiskEnvironmentBlocked;

@interface FBMRiskAssessment : NSObject
@property(nonatomic, copy, readonly) NSString *level;
@property(nonatomic, assign, readonly) NSInteger score;
@property(nonatomic, copy, readonly) NSArray<NSString *> *signals;
@property(nonatomic, assign, readonly) BOOL blocked;

- (instancetype)initWithLevel:(NSString *)level
                        score:(NSInteger)score
                      signals:(NSArray<NSString *> *)signals
                      blocked:(BOOL)blocked;
@end

@interface FBMBiometricAuthResult : NSObject
@property(nonatomic, assign, readonly) BOOL ok;
@property(nonatomic, copy, readonly, nullable) NSString *kind;
@property(nonatomic, copy, readonly, nullable) NSString *errorCode;
@property(nonatomic, copy, readonly, nullable) NSString *message;

+ (instancetype)successWithKind:(NSString *)kind;
+ (instancetype)failureWithCode:(NSString *)errorCode message:(nullable NSString *)message;
@end

typedef void (^FBMAuthCompletion)(FBMBiometricAuthResult *result);
typedef NSArray<NSString *> *_Nonnull (^FBMRiskProbeHook)(void);
typedef void (^FBMEvaluateHook)(NSString *reason,
                                BOOL allowPasscodeFallback,
                                FBMAuthCompletion completion);

@interface FBMContextBridge : NSObject

@property(nonatomic, assign, readonly) NSInteger sessionEpoch;
@property(nonatomic, assign, readonly) NSInteger contextInvalidationCount;
@property(nonatomic, copy, nullable) FBMRiskProbeHook riskProbeHook;
@property(nonatomic, copy, nullable) FBMEvaluateHook biometricEvaluateHook;

- (instancetype)initWithSessionEpoch:(NSInteger)sessionEpoch;

- (NSString *)availableBiometricKind;
- (NSArray<NSString *> *)collectRiskSignals;

+ (FBMRiskAssessment *)evaluateRiskSignals:(NSArray<NSString *> *)signals
                           blockOnCritical:(BOOL)blockOnCritical;

- (void)onSessionChangedEpoch:(NSInteger)epoch;

- (void)authenticateWithReason:(NSString *)reason
                        userId:(NSString *)userId
                  sessionEpoch:(NSInteger)sessionEpoch
   allowDevicePasscodeFallback:(BOOL)allowDevicePasscodeFallback
                requireLowRisk:(BOOL)requireLowRisk
                    completion:(FBMAuthCompletion)completion;

@end

NS_ASSUME_NONNULL_END
