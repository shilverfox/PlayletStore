#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/// Immutable completion metadata, not a Session or delivery authority.
@interface FDINativeInboxBootstrapReceipt : NSObject
@property(nonatomic, readonly, copy) NSString *inboxInstallation;
- (instancetype)init NS_UNAVAILABLE;
+ (instancetype)new NS_UNAVAILABLE;
@end

/// An authenticated existing snapshot; it grants no write or delivery authority.
@interface FDINativeInboxSnapshot : NSObject
@property(nonatomic, readonly) uint64_t version;
- (instancetype)init NS_UNAVAILABLE;
+ (instancetype)new NS_UNAVAILABLE;
@end

typedef NS_ENUM(NSInteger, FDINativeInboxObservationStatus) {
  FDINativeInboxObservationStatusCommitted = 0,
  FDINativeInboxObservationStatusStable = 1,
  FDINativeInboxObservationStatusDiscardedUnprepared = 2,
};

/// A physically closed operation observation, never a live owner or lease.
@interface FDINativeInboxObservation : FDINativeInboxSnapshot
@property(nonatomic, readonly, copy) NSString *frameHash;
@property(nonatomic, readonly) FDINativeInboxObservationStatus status;
@end

/// Explicit native-only operations for the current signed application.
/// Creating this facade performs no initialization, recovery or migration.
/// Failures preserve the core E_* string in NSError.domain and localizedDescription;
/// NSError.code is zero for this facade's string-code representation. The existing
/// internal NSError domains, exceptions and persistence formats are unchanged.
@interface FDINativeInbox : NSObject
+ (instancetype)forCurrentApp;
- (instancetype)init NS_UNAVAILABLE;
+ (instancetype)new NS_UNAVAILABLE;
- (nullable FDINativeInboxBootstrapReceipt *)initializeOrResume:(NSError **)error;
- (BOOL)seedInitialHeadOrResume:(NSError **)error;
- (nullable FDINativeInboxSnapshot *)loadExisting:(NSError **)error;
- (nullable FDINativeInboxObservation *)recoverExistingV1:(NSError **)error;
- (nullable FDINativeInboxObservation *)migrateExistingV2:(NSError **)error;
- (nullable FDINativeInboxObservation *)recoverExistingV2:(NSError **)error;
@end

NS_ASSUME_NONNULL_END
