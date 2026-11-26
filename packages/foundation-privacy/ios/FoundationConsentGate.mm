#import "FoundationConsentGate.h"

NSErrorDomain const FPRConsentErrorDomain =
    @"org.foundation.privacy.FPRConsentErrorDomain";

static NSString *FPRTrimmedString(NSString *_Nullable value) {
  if (value == nil) {
    return @"";
  }
  return [value stringByTrimmingCharactersInSet:
                    [NSCharacterSet whitespaceAndNewlineCharacterSet]];
}

static NSString *FPRCurrentISO8601Timestamp(void) {
  NSISO8601DateFormatter *formatter = [[NSISO8601DateFormatter alloc] init];
  return [formatter stringFromDate:[NSDate date]];
}

NSString *FPRGuardedCapabilityWireName(FPRGuardedCapability capability) {
  switch (capability) {
    case FPRGuardedCapabilityAnalytics:
      return @"analytics";
    case FPRGuardedCapabilityPush:
      return @"push";
    case FPRGuardedCapabilityCrashReporting:
      return @"crash_reporting";
    case FPRGuardedCapabilityDeviceId:
      return @"device_id";
    case FPRGuardedCapabilityNetworkTelemetry:
      return @"network_telemetry";
    case FPRGuardedCapabilityAdvertising:
      return @"advertising";
  }
  return @"unknown";
}

NSString *FPRConsentStatusWireName(FPRConsentStatus status) {
  switch (status) {
    case FPRConsentStatusUnknown:
      return @"unknown";
    case FPRConsentStatusGranted:
      return @"granted";
    case FPRConsentStatusRevoked:
      return @"revoked";
  }
  return @"unknown";
}

NSSet<NSNumber *> *FPRAllGuardedCapabilities(void) {
  return [NSSet setWithArray:@[
    @(FPRGuardedCapabilityAnalytics),
    @(FPRGuardedCapabilityPush),
    @(FPRGuardedCapabilityCrashReporting),
    @(FPRGuardedCapabilityDeviceId),
    @(FPRGuardedCapabilityNetworkTelemetry),
    @(FPRGuardedCapabilityAdvertising),
  ]];
}

@implementation FPRConsentRecord

- (instancetype)initWithPolicyVersion:(NSString *)policyVersion
                               status:(FPRConsentStatus)status
                            decidedAt:(nullable NSString *)decidedAt
                  allowedCapabilities:(NSSet<NSNumber *> *)allowedCapabilities {
  self = [super init];
  if (self != nil) {
    _policyVersion = [policyVersion copy];
    _status = status;
    _decidedAt = [decidedAt copy];
    _allowedCapabilities = [[NSSet alloc] initWithSet:allowedCapabilities copyItems:YES];
  }
  return self;
}

- (id)copyWithZone:(nullable NSZone *)zone {
  return [[[self class] allocWithZone:zone] initWithPolicyVersion:self.policyVersion
                                                           status:self.status
                                                        decidedAt:self.decidedAt
                                              allowedCapabilities:self.allowedCapabilities];
}

@end

@interface FPRInMemoryConsentStorage ()

@property (nonatomic, strong, nullable) FPRConsentRecord *storedRecord;

@end

@implementation FPRInMemoryConsentStorage

- (instancetype)init {
  return [self initWithInitialRecord:nil];
}

- (instancetype)initWithInitialRecord:(nullable FPRConsentRecord *)initialRecord {
  self = [super init];
  if (self != nil) {
    _storedRecord = [initialRecord copy];
  }
  return self;
}

- (nullable FPRConsentRecord *)readRecord {
  @synchronized(self) {
    return [self.storedRecord copy];
  }
}

- (void)writeRecord:(FPRConsentRecord *)record {
  @synchronized(self) {
    self.storedRecord = [record copy];
  }
}

- (void)clearRecord {
  @synchronized(self) {
    self.storedRecord = nil;
  }
}

@end

@interface FPRDeferredEntry : NSObject

@property (nonatomic, readonly) NSUInteger entryId;
@property (nonatomic, readonly) FPRGuardedCapability capability;
@property (nonatomic, copy, readonly) FPRConsentVoidBlock initBlock;

- (instancetype)initWithEntryId:(NSUInteger)entryId
                     capability:(FPRGuardedCapability)capability
                      initBlock:(FPRConsentVoidBlock)initBlock;

@end

@implementation FPRDeferredEntry

- (instancetype)initWithEntryId:(NSUInteger)entryId
                     capability:(FPRGuardedCapability)capability
                      initBlock:(FPRConsentVoidBlock)initBlock {
  self = [super init];
  if (self != nil) {
    _entryId = entryId;
    _capability = capability;
    _initBlock = [initBlock copy];
  }
  return self;
}

@end

@interface FPRRevokeEntry : NSObject

@property (nonatomic, readonly) NSUInteger entryId;
@property (nonatomic, copy, readonly) FPRConsentVoidBlock teardownBlock;

- (instancetype)initWithEntryId:(NSUInteger)entryId
                  teardownBlock:(FPRConsentVoidBlock)teardownBlock;

@end

@implementation FPRRevokeEntry

- (instancetype)initWithEntryId:(NSUInteger)entryId
                  teardownBlock:(FPRConsentVoidBlock)teardownBlock {
  self = [super init];
  if (self != nil) {
    _entryId = entryId;
    _teardownBlock = [teardownBlock copy];
  }
  return self;
}

@end

@interface FPRConsentGate ()

@property (nonatomic, strong) id<FPRConsentStorageAdapter> storage;
@property (nonatomic, assign) NSUInteger nextEntryId;
@property (nonatomic, strong) NSMutableArray<FPRDeferredEntry *> *deferredEntries;
@property (nonatomic, strong) NSMutableArray<FPRRevokeEntry *> *revokeEntries;

@end

@implementation FPRConsentGate

- (instancetype)initWithRequiredPolicyVersion:(NSString *)requiredPolicyVersion {
  return [self initWithRequiredPolicyVersion:requiredPolicyVersion storage:nil];
}

- (instancetype)initWithRequiredPolicyVersion:(NSString *)requiredPolicyVersion
                                      storage:(nullable id<FPRConsentStorageAdapter>)storage {
  self = [super init];
  if (self != nil) {
    NSString *trimmed = FPRTrimmedString(requiredPolicyVersion);
    NSAssert(trimmed.length > 0, @"requiredPolicyVersion must be non-empty");
    _requiredPolicyVersion = [trimmed copy];
    _storage = storage != nil ? storage : [[FPRInMemoryConsentStorage alloc] init];
    _nextEntryId = 1;
    _deferredEntries = [NSMutableArray array];
    _revokeEntries = [NSMutableArray array];
  }
  return self;
}

- (nullable FPRConsentRecord *)currentRecord {
  @synchronized(self) {
    return [self.storage readRecord];
  }
}

- (FPRConsentStatus)status {
  return [self getStatus];
}

- (FPRConsentStatus)getStatus {
  @synchronized(self) {
    FPRConsentRecord *record = [self.storage readRecord];
    if (record == nil) {
      return FPRConsentStatusUnknown;
    }
    if (![record.policyVersion isEqualToString:self.requiredPolicyVersion]) {
      return FPRConsentStatusUnknown;
    }
    return record.status;
  }
}

- (BOOL)granted {
  return [self isGranted];
}

- (BOOL)isGranted {
  @synchronized(self) {
    FPRConsentRecord *record = [self.storage readRecord];
    if (record == nil) {
      return NO;
    }
    if (![record.policyVersion isEqualToString:self.requiredPolicyVersion]) {
      return NO;
    }
    return record.status == FPRConsentStatusGranted;
  }
}

- (BOOL)isGrantedForCapability:(FPRGuardedCapability)capability {
  @synchronized(self) {
    FPRConsentRecord *record = [self.storage readRecord];
    if (record == nil) {
      return NO;
    }
    if (![record.policyVersion isEqualToString:self.requiredPolicyVersion]) {
      return NO;
    }
    if (record.status != FPRConsentStatusGranted) {
      return NO;
    }
    return [record.allowedCapabilities containsObject:@(capability)];
  }
}

- (BOOL)guardCapability:(FPRGuardedCapability)capability
                  error:(NSError * _Nullable * _Nullable)error
                   work:(FPRConsentVoidBlock)work {
  BOOL allowed = NO;
  FPRConsentStatus currentStatus = FPRConsentStatusUnknown;
  @synchronized(self) {
    allowed = [self isGrantedForCapability:capability];
    currentStatus = [self getStatus];
  }

  if (!allowed) {
    if (error != nil) {
      NSString *capName = FPRGuardedCapabilityWireName(capability);
      NSString *statusName = FPRConsentStatusWireName(currentStatus);
      NSString *description = [NSString
          stringWithFormat:@"Privacy consent (%@) is required before using capability \"%@\" (current status: %@).",
                           self.requiredPolicyVersion,
                           capName,
                           statusName];
      *error = [NSError errorWithDomain:FPRConsentErrorDomain
                                   code:FPRConsentErrorRequired
                               userInfo:@{
                                 NSLocalizedDescriptionKey: description,
                                 @"errorCode": @"E_CONSENT_REQUIRED",
                                 @"capability": capName,
                                 @"status": statusName,
                                 @"requiredPolicyVersion": self.requiredPolicyVersion,
                               }];
    }
    return NO;
  }

  work();
  return YES;
}

- (FPRConsentUnsubscribeBlock)deferUntilGrantedForCapability:(FPRGuardedCapability)capability
                                                   initBlock:(FPRConsentVoidBlock)initBlock {
  BOOL runImmediately = NO;
  NSUInteger entryId = 0;

  @synchronized(self) {
    if ([self isGrantedForCapability:capability]) {
      runImmediately = YES;
    } else {
      entryId = self.nextEntryId++;
      FPRDeferredEntry *entry = [[FPRDeferredEntry alloc] initWithEntryId:entryId
                                                               capability:capability
                                                                initBlock:initBlock];
      [self.deferredEntries addObject:entry];
    }
  }

  if (runImmediately) {
    initBlock();
    return ^{
    };
  }

  __weak FPRConsentGate *weakSelf = self;
  return ^{
    __strong FPRConsentGate *strongSelf = weakSelf;
    if (strongSelf == nil) {
      return;
    }
    @synchronized(strongSelf) {
      NSMutableIndexSet *toRemove = [NSMutableIndexSet indexSet];
      [strongSelf.deferredEntries
          enumerateObjectsUsingBlock:^(FPRDeferredEntry *obj, NSUInteger idx, BOOL *stop) {
            if (obj.entryId == entryId) {
              [toRemove addIndex:idx];
              *stop = YES;
            }
          }];
      [strongSelf.deferredEntries removeObjectsAtIndexes:toRemove];
    }
  };
}

- (FPRConsentUnsubscribeBlock)onRevoke:(FPRConsentVoidBlock)teardownBlock {
  NSUInteger entryId = 0;
  @synchronized(self) {
    entryId = self.nextEntryId++;
    FPRRevokeEntry *entry = [[FPRRevokeEntry alloc] initWithEntryId:entryId
                                                      teardownBlock:teardownBlock];
    [self.revokeEntries addObject:entry];
  }

  __weak FPRConsentGate *weakSelf = self;
  return ^{
    __strong FPRConsentGate *strongSelf = weakSelf;
    if (strongSelf == nil) {
      return;
    }
    @synchronized(strongSelf) {
      NSMutableIndexSet *toRemove = [NSMutableIndexSet indexSet];
      [strongSelf.revokeEntries
          enumerateObjectsUsingBlock:^(FPRRevokeEntry *obj, NSUInteger idx, BOOL *stop) {
            if (obj.entryId == entryId) {
              [toRemove addIndex:idx];
              *stop = YES;
            }
          }];
      [strongSelf.revokeEntries removeObjectsAtIndexes:toRemove];
    }
  };
}

- (FPRConsentRecord *)grantWithPolicyVersion:(NSString *)policyVersion
                                capabilities:(nullable NSSet<NSNumber *> *)capabilities {
  NSString *trimmedVersion = FPRTrimmedString(policyVersion);
  NSSet<NSNumber *> *allowed =
      capabilities != nil ? capabilities : FPRAllGuardedCapabilities();

  FPRConsentRecord *record =
      [[FPRConsentRecord alloc] initWithPolicyVersion:trimmedVersion
                                               status:FPRConsentStatusGranted
                                            decidedAt:FPRCurrentISO8601Timestamp()
                                  allowedCapabilities:allowed];

  NSMutableArray<FPRDeferredEntry *> *toRun = [NSMutableArray array];
  @synchronized(self) {
    [self.storage writeRecord:record];
    if ([trimmedVersion isEqualToString:self.requiredPolicyVersion]) {
      NSMutableArray<FPRDeferredEntry *> *remaining = [NSMutableArray array];
      for (FPRDeferredEntry *entry in self.deferredEntries) {
        if ([allowed containsObject:@(entry.capability)]) {
          [toRun addObject:entry];
        } else {
          [remaining addObject:entry];
        }
      }
      self.deferredEntries = remaining;
    }
  }

  for (FPRDeferredEntry *entry in toRun) {
    entry.initBlock();
  }

  return record;
}

- (FPRConsentRecord *)revoke {
  FPRConsentRecord *record =
      [[FPRConsentRecord alloc] initWithPolicyVersion:self.requiredPolicyVersion
                                               status:FPRConsentStatusRevoked
                                            decidedAt:FPRCurrentISO8601Timestamp()
                                  allowedCapabilities:[NSSet set]];

  NSArray<FPRRevokeEntry *> *hooksSnapshot = nil;
  @synchronized(self) {
    [self.storage writeRecord:record];
    hooksSnapshot = [self.revokeEntries copy];
  }

  for (FPRRevokeEntry *entry in hooksSnapshot) {
    entry.teardownBlock();
  }

  return record;
}

- (void)reset {
  @synchronized(self) {
    [self.storage clearRecord];
  }
}

@end
