#import "FoundationNativeDeepLink.h"
#import "FoundationDeepLinkInboxBootstrapV1.h"
#import "FoundationDeepLinkInboxHeadV1.h"
#import "FoundationDeepLinkInboxHeadBootstrapV1.h"
#import "FoundationDeepLinkInboxJournalV1.h"
#import "FoundationDeepLinkInboxStoreJournalV2.h"

@interface FDINativeInboxBootstrapReceipt ()
- (instancetype)initWithInstallation:(NSString *)installation;
@end
@implementation FDINativeInboxBootstrapReceipt
- (instancetype)initWithInstallation:(NSString *)installation {
  if ((self = [super init])) _inboxInstallation = [installation copy];
  return self;
}
@end

@interface FDINativeInboxSnapshot ()
- (instancetype)initWithVersion:(uint64_t)version;
@end
@implementation FDINativeInboxSnapshot
- (instancetype)initWithVersion:(uint64_t)version {
  if ((self = [super init])) _version = version;
  return self;
}
@end

@interface FDINativeInboxObservation ()
- (instancetype)initWithVersion:(uint64_t)version
                            frameHash:(NSString *)hash
                               status:(FDINativeInboxObservationStatus)status;
@end
@implementation FDINativeInboxObservation
- (instancetype)initWithVersion:(uint64_t)version
                            frameHash:(NSString *)hash
                               status:(FDINativeInboxObservationStatus)status {
  if ((self = [super initWithVersion:version])) {
    _frameHash = [hash copy];
    _status = status;
  }
  return self;
}
@end

namespace {
void RecordFailure(NSError **error, NSString *code, NSString *exceptionName = nil) {
  if (!error) return;
  NSMutableDictionary *info = [@{NSLocalizedDescriptionKey: code} mutableCopy];
  if (exceptionName) info[@"originalExceptionName"] = exceptionName;
  *error = [NSError errorWithDomain:code code:0 userInfo:info];
}
id Observe(NSError **error, id (^operation)(void)) {
  if (error) *error = nil;
  @try {
    try {
      return operation();
    } catch (const std::exception &failure) {
      RecordFailure(error, [NSString stringWithUTF8String:failure.what()]);
      return nil;
    }
  } @catch (NSException *failure) {
    RecordFailure(error, failure.reason ?: failure.name, failure.name);
    return nil;
  }
}
template <class Observation>
FDINativeInboxObservation *Receipt(std::shared_ptr<const Observation> value) {
  return [[FDINativeInboxObservation alloc]
      initWithVersion:value->version()
                   frameHash:value->frameHash()
                      status:static_cast<FDINativeInboxObservationStatus>(value->status())];
}
} // namespace

@interface FDINativeInbox ()
- (instancetype)initForCurrentApp;
@end
@implementation FDINativeInbox
+ (instancetype)forCurrentApp { return [[self alloc] initForCurrentApp]; }
- (instancetype)initForCurrentApp { return [super init]; }
- (FDINativeInboxBootstrapReceipt *)initializeOrResume:(NSError **)error {
  return Observe(error, ^id {
    auto value = FDIBS2::Bootstrap::ForCurrentApp()->initializeOrResume();
    return [[FDINativeInboxBootstrapReceipt alloc]
        initWithInstallation:value->inboxInstallation()];
  });
}
- (BOOL)seedInitialHeadOrResume:(NSError **)error {
  return Observe(error, ^id {
    FDIBS2::HeadBootstrap::ForCurrentApp()->seedInitialOrResume();
    return @YES;
  }) != nil;
}
- (FDINativeInboxSnapshot *)loadExisting:(NSError **)error {
  return Observe(error, ^id {
    auto value = FDIH3::ExistingLoader::ForCurrentApp()->loadExisting();
    return [[FDINativeInboxSnapshot alloc] initWithVersion:[value->ledger()[@"version"] unsignedLongLongValue]];
  });
}
- (FDINativeInboxObservation *)recoverExistingV1:(NSError **)error {
  return Observe(error, ^id { return Receipt(FDIJ3::Journal::ForCurrentApp()->recoverExisting()); });
}
- (FDINativeInboxObservation *)migrateExistingV2:(NSError **)error {
  return Observe(error, ^id { return Receipt(FDISJ2::Journal::ForCurrentApp()->migrateExisting()); });
}
- (FDINativeInboxObservation *)recoverExistingV2:(NSError **)error {
  return Observe(error, ^id { return Receipt(FDISJ2::Journal::ForCurrentApp()->recoverExisting()); });
}
@end
