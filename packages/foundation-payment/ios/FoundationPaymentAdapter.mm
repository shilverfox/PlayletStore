#import "FoundationPaymentAdapter.h"

NSErrorDomain const FSPPaymentAdapterErrorDomain =
    @"org.foundation.payment.FSPPaymentAdapterErrorDomain";

static NSString *FSPTrimmedString(NSString *_Nullable value) {
  if (value == nil) {
    return @"";
  }
  return [value stringByTrimmingCharactersInSet:
                    [NSCharacterSet whitespaceAndNewlineCharacterSet]];
}

@implementation FSPPendingReceipt

- (instancetype)initWithOrderId:(NSString *)orderId
                 idempotencyKey:(NSString *)idempotencyKey
                          skuId:(NSString *)skuId
                         userId:(NSString *)userId
                   sessionEpoch:(NSInteger)sessionEpoch
                   receiptToken:(NSString *)receiptToken
                        channel:(FSPPaymentChannel)channel {
  self = [super init];
  if (self != nil) {
    _orderId = [orderId copy];
    _idempotencyKey = [idempotencyKey copy];
    _skuId = [skuId copy];
    _userId = [userId copy];
    _sessionEpoch = sessionEpoch;
    _receiptToken = [receiptToken copy];
    _channel = channel;
  }
  return self;
}

- (id)copyWithZone:(nullable NSZone *)zone {
  return [[[self class] allocWithZone:zone] initWithOrderId:self.orderId
                                             idempotencyKey:self.idempotencyKey
                                                      skuId:self.skuId
                                                     userId:self.userId
                                               sessionEpoch:self.sessionEpoch
                                               receiptToken:self.receiptToken
                                                    channel:self.channel];
}

@end

@interface FSPPaymentAdapter ()

@property (nonatomic, readwrite) FSPPaymentOrderState lastState;
@property (nonatomic, strong) NSMutableDictionary<NSString *, FSPPendingReceipt *> *pendingByOrderId;

@end

@implementation FSPPaymentAdapter

- (instancetype)init {
  return [self initWithChannel:FSPPaymentChannelStoreKit2];
}

- (instancetype)initWithChannel:(FSPPaymentChannel)channel {
  self = [super init];
  if (self != nil) {
    _channel = channel;
    _lastState = FSPPaymentOrderStateIdle;
    _pendingByOrderId = [NSMutableDictionary dictionary];
  }
  return self;
}

- (NSUInteger)pendingReceiptCount {
  @synchronized(self) {
    return self.pendingByOrderId.count;
  }
}

- (nullable NSString *)purchaseWithOrderId:(NSString *)orderId
                            idempotencyKey:(NSString *)idempotencyKey
                                     skuId:(NSString *)skuId
                               amountCents:(NSInteger)amountCents
                                    userId:(nullable NSString *)userId
                              sessionEpoch:(NSInteger)sessionEpoch
                                     error:(NSError * _Nullable * _Nullable)error {
  @synchronized(self) {
    NSString *trimmedUser = FSPTrimmedString(userId);
    if (trimmedUser.length == 0 || sessionEpoch <= 0) {
      self.lastState = FSPPaymentOrderStateFailed;
      if (error != nil) {
        *error = [NSError errorWithDomain:FSPPaymentAdapterErrorDomain
                                     code:FSPPaymentErrorAuthRequired
                                 userInfo:@{
                                   NSLocalizedDescriptionKey:
                                       @"StoreKit 2 purchase requires an authenticated userId and positive sessionEpoch.",
                                   @"errorCode": @"E_PAYMENT_AUTH_REQUIRED",
                                 }];
      }
      return nil;
    }

    NSString *trimmedOrder = FSPTrimmedString(orderId);
    NSString *trimmedSku = FSPTrimmedString(skuId);
    NSString *trimmedKey = FSPTrimmedString(idempotencyKey);
    if (trimmedOrder.length == 0 || trimmedSku.length == 0 || amountCents <= 0) {
      self.lastState = FSPPaymentOrderStateFailed;
      if (error != nil) {
        *error = [NSError errorWithDomain:FSPPaymentAdapterErrorDomain
                                     code:FSPPaymentErrorInvalidRequest
                                 userInfo:@{
                                   NSLocalizedDescriptionKey:
                                       @"orderId, skuId, and positive amountCents are required.",
                                   @"errorCode": @"E_PAYMENT_INVALID_REQUEST",
                                 }];
      }
      return nil;
    }

    // Idempotent replay for the same orderId within the same (userId, sessionEpoch)
    FSPPendingReceipt *existing = self.pendingByOrderId[trimmedOrder];
    if (existing != nil &&
        [existing.userId isEqualToString:trimmedUser] &&
        existing.sessionEpoch == sessionEpoch) {
      self.lastState = FSPPaymentOrderStateVerifying;
      return existing.receiptToken;
    }

    NSString *prefix =
        (self.channel == FSPPaymentChannelStoreKit2) ? @"sk2_receipt" : @"mock_receipt";
    NSString *receiptToken = [NSString stringWithFormat:@"%@_%@_%ld",
                                                        prefix,
                                                        trimmedOrder,
                                                        static_cast<long>(sessionEpoch)];

    FSPPendingReceipt *receipt =
        [[FSPPendingReceipt alloc] initWithOrderId:trimmedOrder
                                    idempotencyKey:trimmedKey
                                             skuId:trimmedSku
                                            userId:trimmedUser
                                      sessionEpoch:sessionEpoch
                                      receiptToken:receiptToken
                                           channel:self.channel];
    self.pendingByOrderId[trimmedOrder] = receipt;
    self.lastState = FSPPaymentOrderStateVerifying;
    return receiptToken;
  }
}

- (NSArray<FSPPendingReceipt *> *)pendingReceiptsForUserId:(nullable NSString *)userId
                                              sessionEpoch:(NSInteger)sessionEpoch {
  @synchronized(self) {
    NSString *trimmedUser = FSPTrimmedString(userId);
    if (trimmedUser.length == 0 || sessionEpoch <= 0) {
      return @[];
    }
    NSMutableArray<FSPPendingReceipt *> *matched = [NSMutableArray array];
    for (FSPPendingReceipt *receipt in self.pendingByOrderId.allValues) {
      if ([receipt.userId isEqualToString:trimmedUser] &&
          receipt.sessionEpoch == sessionEpoch) {
        [matched addObject:[receipt copy]];
      }
    }
    return [matched copy];
  }
}

- (BOOL)finishTransactionForOrderId:(NSString *)orderId {
  @synchronized(self) {
    NSString *trimmedOrder = FSPTrimmedString(orderId);
    if (trimmedOrder.length == 0 || self.pendingByOrderId[trimmedOrder] == nil) {
      return NO;
    }
    [self.pendingByOrderId removeObjectForKey:trimmedOrder];
    self.lastState = FSPPaymentOrderStateFulfilled;
    return YES;
  }
}

- (NSUInteger)revokeSessionEpoch:(NSInteger)epoch {
  @synchronized(self) {
    NSMutableArray<NSString *> *keysToRemove = [NSMutableArray array];
    for (NSString *orderId in self.pendingByOrderId) {
      FSPPendingReceipt *receipt = self.pendingByOrderId[orderId];
      if (receipt.sessionEpoch <= epoch) {
        [keysToRemove addObject:orderId];
      }
    }
    [self.pendingByOrderId removeObjectsForKeys:keysToRemove];
    if (keysToRemove.count > 0) {
      self.lastState = FSPPaymentOrderStateIdle;
    }
    return keysToRemove.count;
  }
}

- (NSUInteger)clearForUserSwitchToUserId:(nullable NSString *)nextUserId
                            sessionEpoch:(NSInteger)nextEpoch {
  @synchronized(self) {
    NSString *trimmedNext = FSPTrimmedString(nextUserId);
    NSMutableArray<NSString *> *keysToRemove = [NSMutableArray array];
    for (NSString *orderId in self.pendingByOrderId) {
      FSPPendingReceipt *receipt = self.pendingByOrderId[orderId];
      BOOL keep = (trimmedNext.length > 0 &&
                   nextEpoch > 0 &&
                   [receipt.userId isEqualToString:trimmedNext] &&
                   receipt.sessionEpoch == nextEpoch);
      if (!keep) {
        [keysToRemove addObject:orderId];
      }
    }
    [self.pendingByOrderId removeObjectsForKeys:keysToRemove];
    if (keysToRemove.count > 0) {
      self.lastState = FSPPaymentOrderStateIdle;
    }
    return keysToRemove.count;
  }
}

@end
