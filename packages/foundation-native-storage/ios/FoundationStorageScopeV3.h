#pragma once
#import "FoundationStorageDomainHeadV3.h"
class FSTV3Scope {
  NSString *base, *module, *epoch;
  FoundationResourceSessionScopeV3 *scope;
  NSDictionary *decode(NSData *bytes) {
    NSDictionary *value = FoundationResourceParseJsonV3(bytes, FSTV3Limit);
    FoundationResourceExactV3(value, @[
      @"formatVersion", @"identity", @"accountEpoch", @"moduleId", @"revision", @"data",
      @"operations"
    ]);
    FSTV3Require(
        FoundationResourceUIntV3(value[@"formatVersion"], 0) == 3 &&
            [value[@"identity"] isEqual:FoundationResourceIdentityJsonV3(scope.identity)] &&
            [value[@"accountEpoch"] isEqual:epoch] && [value[@"moduleId"] isEqual:module],
        @"E_STORAGE_SCOPE");
    uint64_t revision = FoundationResourceUIntV3(value[@"revision"], 0);
    FSTV3Require(revision > 0, @"E_STORAGE_REVISION");
    FSTV3Require([value[@"data"] isKindOfClass:NSString.class] &&
                     [canonical(value[@"data"]) isEqual:value[@"data"]],
                 @"E_STORAGE_DATA");
    NSArray *operations = value[@"operations"];
    FSTV3Require([operations isKindOfClass:NSArray.class] && operations.count > 0 &&
                     operations.count <= 128,
                 @"E_STORAGE_CAPACITY");
    NSMutableSet *ids = [NSMutableSet new];
    uint64_t last = 0;
    for (NSDictionary *operation in operations) {
      FoundationResourceExactV3(operation, @[ @"id", @"commitment", @"revision" ]);
      uint64_t number = FoundationResourceUIntV3(operation[@"revision"], 0);
      FSTV3Require(FSTV3Id(operation[@"id"]) && ![ids containsObject:operation[@"id"]] &&
                       FMCHex(operation[@"commitment"]) && number > 0 && number <= revision &&
                       (last == 0 || number == last + 1),
                   @"E_STORAGE_OPERATION");
      [ids addObject:operation[@"id"]];
      last = number;
    }
    FSTV3Require(last == revision, @"E_STORAGE_OPERATION");
    return value;
  }
  NSString *canonical(NSString *data) {
    return FSTV3JSON(FoundationResourceParseJsonV3(FSTV3Text(data), FSTV3Limit));
  }
  FSTV3Slot slot() {
    FSTV3Scope *self = this;
    NSString *path = FSTV3ScopePath(scope.identity, epoch, module);
    return FSTV3Slot(
        base, scope.identity.installation, path.stringByDeletingLastPathComponent, @"scope.enc",
        ^uint64_t(NSData *bytes) {
          return FoundationResourceUIntV3(self->decode(bytes)[@"revision"], 0);
        },
        ^(NSData *bytes) {
          self->decode(bytes);
        });
  }
  NSDictionary *current() {
    [scope requireCurrentProducerForDomain:@"storage" moduleId:module];
    FSTV3Slot native = slot();
    native.recover();
    NSData *bytes = native.readOnly();
    return bytes ? decode(bytes) : nil;
  }

public:
  FSTV3Scope(NSString *existingBase, FoundationResourceSessionScopeV3 *native, NSString *moduleId,
             NSString *accountEpoch)
      : base([existingBase copy]), scope(native), module([moduleId copy]),
        epoch([accountEpoch copy]) {
    [scope assertActive];
    FSTV3Require(FSTV3Id(epoch), @"E_STORAGE_EPOCH");
    FSTV3Module(module);
  }
  NSDictionary *read() {
    NSDictionary *value = current();
    return @{
      @"revision" : value ? value[@"revision"] : @0,
      @"data" : value ? value[@"data"] : NSNull.null
    };
  }
  NSDictionary *inspect(NSString *operationId) {
    FSTV3Require(FSTV3Id(operationId), @"E_STORAGE_OPERATION");
    NSDictionary *value = current();
    for (NSDictionary *operation in value[@"operations"])
      if ([operation[@"id"] isEqual:operationId])
        return @{@"status" : @"committed", @"revision" : operation[@"revision"]};
    return @{@"status" : @"unknown", @"revision" : NSNull.null};
  }
  NSDictionary *write(NSString *operationId, uint64_t expectedRevision, NSString *data,
                      dispatch_block_t beforePublish, dispatch_block_t afterPublish) {
    FSTV3Require(FSTV3Id(operationId) && expectedRevision <= FSTV3Max, @"E_STORAGE_OPERATION");
    NSString *normalized = canonical(data);
    NSString *commitment = FMCHash(FSTV3Bytes(
        @{@"expectedRevision" : @(expectedRevision),
          @"data" : normalized}));
    NSDictionary *state = current();
    NSArray *operations = state ? state[@"operations"] : @[];
    for (NSDictionary *operation in operations)
      if ([operation[@"id"] isEqual:operationId]) {
        FSTV3Require([operation[@"commitment"] isEqual:commitment],
                     @"E_STORAGE_OPERATION_CONFLICT");
        afterPublish();
        return @{@"status" : @"committed", @"revision" : operation[@"revision"]};
      }
    uint64_t revision = state ? FoundationResourceUIntV3(state[@"revision"], 0) : 0;
    FSTV3Require(revision == expectedRevision, @"E_STORAGE_CAS_CONFLICT");
    FSTV3Require(revision < FSTV3Max, @"E_STORAGE_CAPACITY");
    NSMutableArray *retained = [NSMutableArray new];
    NSUInteger begin = operations.count > 127 ? operations.count - 127 : 0;
    for (NSUInteger i = begin; i < operations.count; i++)
      [retained addObject:operations[i]];
    [retained addObject:@{
      @"id" : operationId,
      @"commitment" : commitment,
      @"revision" : @(revision + 1)
    }];
    NSDictionary *next = @{
      @"formatVersion" : @3,
      @"identity" : FoundationResourceIdentityJsonV3(scope.identity),
      @"moduleId" : module,
      @"accountEpoch" : epoch,
      @"revision" : @(revision + 1),
      @"data" : normalized,
      @"operations" : retained
    };
    NSData *bytes = FSTV3Bytes(next, FSTV3Limit - 28);
    decode(bytes);
    beforePublish();
    [scope requireCurrentProducerForDomain:@"storage" moduleId:module];
    slot().write(bytes);
    afterPublish();
    return @{@"status" : @"committed", @"revision" : @(revision + 1)};
  }
  void erase() {
    [scope assertActive];
    FSTV3Require(scope.kind == FoundationResourceAuthorizationCleanupV3,
                 @"E_STORAGE_CLEANUP_AUTHORITY");
    slot().eraseClosed(scope);
  }
};
