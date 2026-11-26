#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

FOUNDATION_EXPORT NSErrorDomain const FSPPaymentAdapterErrorDomain;

typedef NS_ERROR_ENUM(FSPPaymentAdapterErrorDomain, FSPPaymentAdapterErrorCode) {
  FSPPaymentErrorAuthRequired = 2001,
  FSPPaymentErrorInvalidRequest = 2002,
  FSPPaymentErrorCancelled = 2003,
  FSPPaymentErrorSessionRevoked = 2004,
};

typedef NS_ENUM(NSInteger, FSPPaymentOrderState) {
  FSPPaymentOrderStateIdle = 0,
  FSPPaymentOrderStateCreating = 1,
  FSPPaymentOrderStatePaying = 2,
  FSPPaymentOrderStateVerifying = 3,
  FSPPaymentOrderStateFulfilled = 4,
  FSPPaymentOrderStateFailed = 5,
  FSPPaymentOrderStateCancelled = 6,
  FSPPaymentOrderStatePendingRecovery = 7,
};

typedef NS_ENUM(NSInteger, FSPPaymentChannel) {
  FSPPaymentChannelStoreKit2 = 0,
  FSPPaymentChannelMock = 1,
};

@interface FSPPendingReceipt : NSObject <NSCopying>

@property (nonatomic, copy, readonly) NSString *orderId;
@property (nonatomic, copy, readonly) NSString *idempotencyKey;
@property (nonatomic, copy, readonly) NSString *skuId;
@property (nonatomic, copy, readonly) NSString *userId;
@property (nonatomic, readonly) NSInteger sessionEpoch;
@property (nonatomic, copy, readonly) NSString *receiptToken;
@property (nonatomic, readonly) FSPPaymentChannel channel;

- (instancetype)initWithOrderId:(NSString *)orderId
                 idempotencyKey:(NSString *)idempotencyKey
                          skuId:(NSString *)skuId
                         userId:(NSString *)userId
                   sessionEpoch:(NSInteger)sessionEpoch
                   receiptToken:(NSString *)receiptToken
                        channel:(FSPPaymentChannel)channel NS_DESIGNATED_INITIALIZER;

- (instancetype)init NS_UNAVAILABLE;

@end

/**
 * iOS StoreKit 2 / Mock payment adapter with strict (userId, sessionEpoch) pending-receipt isolation.
 */
@interface FSPPaymentAdapter : NSObject

@property (nonatomic, readonly) FSPPaymentChannel channel;
@property (nonatomic, readonly) FSPPaymentOrderState lastState;
@property (nonatomic, readonly) NSUInteger pendingReceiptCount;

- (instancetype)initWithChannel:(FSPPaymentChannel)channel NS_DESIGNATED_INITIALIZER;
- (instancetype)init;

- (nullable NSString *)purchaseWithOrderId:(NSString *)orderId
                            idempotencyKey:(NSString *)idempotencyKey
                                     skuId:(NSString *)skuId
                               amountCents:(NSInteger)amountCents
                                    userId:(nullable NSString *)userId
                              sessionEpoch:(NSInteger)sessionEpoch
                                     error:(NSError * _Nullable * _Nullable)error;

- (NSArray<FSPPendingReceipt *> *)pendingReceiptsForUserId:(nullable NSString *)userId
                                              sessionEpoch:(NSInteger)sessionEpoch;

- (BOOL)finishTransactionForOrderId:(NSString *)orderId;
- (NSUInteger)revokeSessionEpoch:(NSInteger)epoch;
- (NSUInteger)clearForUserSwitchToUserId:(nullable NSString *)nextUserId
                            sessionEpoch:(NSInteger)nextEpoch;

@end

NS_ASSUME_NONNULL_END
