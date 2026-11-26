#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

FOUNDATION_EXPORT NSErrorDomain const FPRConsentErrorDomain;

typedef NS_ERROR_ENUM(FPRConsentErrorDomain, FPRConsentErrorCode) {
  FPRConsentErrorRequired = 3001,
  FPRConsentErrorInvalidPolicyVersion = 3002,
};

typedef NS_ENUM(NSInteger, FPRConsentStatus) {
  FPRConsentStatusUnknown = 0,
  FPRConsentStatusGranted = 1,
  FPRConsentStatusRevoked = 2,
};

typedef NS_ENUM(NSInteger, FPRGuardedCapability) {
  FPRGuardedCapabilityAnalytics = 0,
  FPRGuardedCapabilityPush = 1,
  FPRGuardedCapabilityCrashReporting = 2,
  FPRGuardedCapabilityDeviceId = 3,
  FPRGuardedCapabilityNetworkTelemetry = 4,
  FPRGuardedCapabilityAdvertising = 5,
};

typedef void (^FPRConsentVoidBlock)(void);
typedef void (^FPRConsentUnsubscribeBlock)(void);

FOUNDATION_EXPORT NSString *FPRGuardedCapabilityWireName(FPRGuardedCapability capability);
FOUNDATION_EXPORT NSString *FPRConsentStatusWireName(FPRConsentStatus status);
FOUNDATION_EXPORT NSSet<NSNumber *> *FPRAllGuardedCapabilities(void);

@interface FPRConsentRecord : NSObject <NSCopying>

@property (nonatomic, copy, readonly) NSString *policyVersion;
@property (nonatomic, readonly) FPRConsentStatus status;
@property (nonatomic, copy, readonly, nullable) NSString *decidedAt;
@property (nonatomic, copy, readonly) NSSet<NSNumber *> *allowedCapabilities;

- (instancetype)initWithPolicyVersion:(NSString *)policyVersion
                               status:(FPRConsentStatus)status
                            decidedAt:(nullable NSString *)decidedAt
                  allowedCapabilities:(NSSet<NSNumber *> *)allowedCapabilities
    NS_DESIGNATED_INITIALIZER;

- (instancetype)init NS_UNAVAILABLE;

@end

@protocol FPRConsentStorageAdapter <NSObject>

- (nullable FPRConsentRecord *)readRecord;
- (void)writeRecord:(FPRConsentRecord *)record;
- (void)clearRecord;

@end

@interface FPRInMemoryConsentStorage : NSObject <FPRConsentStorageAdapter>

- (instancetype)initWithInitialRecord:(nullable FPRConsentRecord *)initialRecord
    NS_DESIGNATED_INITIALIZER;
- (instancetype)init;

@end

/**
 * iOS P0 Privacy Consent Gate.
 * Blocks guarded SDK capabilities until the required privacy policy version is granted,
 * defers SDK initializers in FIFO order, invalidates stale grants on policy upgrade,
 * and triggers immediate teardown hooks on revoke.
 */
@interface FPRConsentGate : NSObject

@property (nonatomic, copy, readonly) NSString *requiredPolicyVersion;
@property (nonatomic, readonly) FPRConsentStatus status;
@property (nonatomic, readonly) BOOL granted;

- (instancetype)initWithRequiredPolicyVersion:(NSString *)requiredPolicyVersion
                                      storage:(nullable id<FPRConsentStorageAdapter>)storage
    NS_DESIGNATED_INITIALIZER;

- (instancetype)initWithRequiredPolicyVersion:(NSString *)requiredPolicyVersion;
- (instancetype)init NS_UNAVAILABLE;

- (nullable FPRConsentRecord *)currentRecord;
- (FPRConsentStatus)getStatus;
- (BOOL)isGranted;
- (BOOL)isGrantedForCapability:(FPRGuardedCapability)capability;

- (BOOL)guardCapability:(FPRGuardedCapability)capability
                  error:(NSError * _Nullable * _Nullable)error
                   work:(FPRConsentVoidBlock)work;

- (FPRConsentUnsubscribeBlock)deferUntilGrantedForCapability:(FPRGuardedCapability)capability
                                                   initBlock:(FPRConsentVoidBlock)initBlock;

- (FPRConsentUnsubscribeBlock)onRevoke:(FPRConsentVoidBlock)teardownBlock;

- (FPRConsentRecord *)grantWithPolicyVersion:(NSString *)policyVersion
                                capabilities:(nullable NSSet<NSNumber *> *)capabilities;

- (FPRConsentRecord *)revoke;
- (void)reset;

@end

NS_ASSUME_NONNULL_END
