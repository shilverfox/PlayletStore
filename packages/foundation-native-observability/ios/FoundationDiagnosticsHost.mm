#import "FoundationDiagnosticsHost.h"
#import "FDDiagnosticsHostInternal.h"
#import <MetricKit/MetricKit.h>
#include <atomic>
#include <cmath>
#import <mach-o/dyld.h>
#import <mach-o/loader.h>
#import <mach/machine.h>

static dispatch_queue_t FDQueue(void) {
  static dispatch_queue_t q;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    q = dispatch_queue_create("org.foundation.diagnostics",
                              DISPATCH_QUEUE_SERIAL);
    dispatch_queue_set_specific(q, (const void *)FDQueue, (void *)FDQueue,
                                NULL);
  });
  return q;
}
static void FDSync(dispatch_block_t block) {
  if (dispatch_get_specific((const void *)FDQueue))
    block();
  else
    dispatch_sync(FDQueue(), block);
}
static FDDiagnosticsStore *FDStore;
static BOOL FDEnabled = NO, FDPLAttached = NO;
static NSString *FDReason = @"disabled";
static NSDictionary *FDCurrentAssociation;
static NSString *FDArch(cpu_type_t type, cpu_subtype_t subtype) {
  if (type == CPU_TYPE_ARM64)
    return (subtype & ~CPU_SUBTYPE_MASK) == CPU_SUBTYPE_ARM64E ? @"arm64e"
                                                               : @"arm64";
  if (type == CPU_TYPE_ARM)
    return @"arm";
  if (type == CPU_TYPE_X86_64)
    return @"x86_64";
  if (type == CPU_TYPE_X86)
    return @"x86";
  return nil;
}
static NSDictionary *FDLoadedAssociation(NSDictionary *context) {
  NSString *version = [NSBundle.mainBundle
      objectForInfoDictionaryKey:@"CFBundleShortVersionString"];
  NSString *build =
      [NSBundle.mainBundle objectForInfoDictionaryKey:@"CFBundleVersion"];
  if (!FDIdentifier(version) || !FDIdentifier(build))
    return nil;
  NSMutableDictionary *images = [NSMutableDictionary new];
  NSString *mainUUID = nil;
  NSString *bundle = NSBundle.mainBundle.bundlePath;
  for (uint32_t i = 0; i < _dyld_image_count() && images.count < 64; i++) {
    const struct mach_header *header = _dyld_get_image_header(i);
    const char *name = _dyld_get_image_name(i);
    if (!header || !name)
      continue;
    NSString *full = [NSString stringWithUTF8String:name];
    if (i && ![full hasPrefix:[bundle stringByAppendingString:@"/"]])
      continue;
    NSString *arch = FDArch(header->cputype, header->cpusubtype);
    if (!arch)
      continue;
    NSUInteger size = header->magic == MH_MAGIC_64
                          ? sizeof(struct mach_header_64)
                      : header->magic == MH_MAGIC ? sizeof(struct mach_header)
                                                  : 0;
    if (!size || header->sizeofcmds > 1048576)
      continue;
    const uint8_t *p = (const uint8_t *)header + size,
                  *end = p + header->sizeofcmds;
    NSString *uuid = nil;
    for (uint32_t j = 0;
         j < header->ncmds && p + sizeof(struct load_command) <= end; j++) {
      const struct load_command *cmd = (const struct load_command *)p;
      if (cmd->cmdsize < sizeof(*cmd) || p + cmd->cmdsize > end)
        break;
      if (cmd->cmd == LC_UUID && cmd->cmdsize >= sizeof(struct uuid_command)) {
        uuid = FDUUID(
            [[NSUUID alloc]
                initWithUUIDBytes:((const struct uuid_command *)cmd)->uuid]
                .UUIDString);
        break;
      }
      p += cmd->cmdsize;
    }
    NSString *asset = full.lastPathComponent;
    if (!uuid || !asset.length || asset.length > 200 ||
        [asset rangeOfString:@"^[A-Za-z0-9_][A-Za-z0-9_.+-]*$"
                     options:NSRegularExpressionSearch]
                .location == NSNotFound)
      continue;
    images[uuid] =
        @{@"assetId" : asset, @"arch" : arch, @"nativeBuildId" : uuid};
    if (!i)
      mainUUID = uuid;
  }
  return mainUUID ? @{
    @"context" : context,
    @"version" : version,
    @"build" : build,
    @"mainUUID" : mainUUID,
    @"images" : images
  }
                  : nil;
}
static NSURL *FDDirectory(void) {
  NSURL *root = [NSFileManager.defaultManager
                    URLsForDirectory:NSApplicationSupportDirectory
                           inDomains:NSUserDomainMask]
                    .firstObject;
  return [root URLByAppendingPathComponent:@"FoundationNativeDiagnostics"
                               isDirectory:YES];
}
static BOOL FDOpen(BOOL create) {
  if (FDStore)
    return YES;
  NSURL *directory = FDDirectory();
  if (!directory)
    return NO;
  if (!create &&
      ![NSFileManager.defaultManager fileExistsAtPath:directory.path])
    return NO;
  NSError *error = nil;
  FDStore = [[FDDiagnosticsStore alloc] initWithDirectory:directory
                                                    error:&error];
  return FDStore != nil;
}
static uint64_t FDMillis(NSDate *date) {
  double n = date.timeIntervalSince1970 * 1000;
  return std::isfinite(n) && n > 0 && n <= 9007199254740991.0 ? (uint64_t)n : 0;
}
static NSString *FDMachException(NSNumber *n) {
  NSDictionary *types = @{
    @1 : @"EXC_BAD_ACCESS",
    @2 : @"EXC_BAD_INSTRUCTION",
    @3 : @"EXC_ARITHMETIC",
    @5 : @"EXC_SOFTWARE",
    @6 : @"EXC_BREAKPOINT",
    @10 : @"EXC_CRASH",
    @11 : @"EXC_RESOURCE",
    @12 : @"EXC_GUARD"
  };
  return n ? types[n] : nil;
}
@interface FDMetricSubscriber : NSObject <MXMetricManagerSubscriber>
- (void)invalidate;
- (void)setEpoch:(NSUInteger)epoch;
@end
@implementation FDMetricSubscriber {
  std::atomic_bool _active;
  std::atomic_ulong _epoch;
  dispatch_semaphore_t _slot;
}
- (instancetype)init {
  if ((self = [super init])) {
    _active = true;
    _epoch = FDStore.epoch;
    _slot = dispatch_semaphore_create(1);
  }
  return self;
}
- (void)invalidate {
  _active = false;
}
- (void)setEpoch:(NSUInteger)e {
  _epoch = e;
}
- (void)didReceiveDiagnosticPayloads:(NSArray<MXDiagnosticPayload *> *)payloads
    API_AVAILABLE(ios(14.0), macos(12.0)) {
  if (!_active || dispatch_semaphore_wait(_slot, DISPATCH_TIME_NOW))
    return;
  NSUInteger epoch = _epoch;
  NSArray *limited =
      [payloads subarrayWithRange:NSMakeRange(0, MIN(payloads.count, 4))];
  dispatch_async(FDQueue(), ^{
    @try {
      if (!self->_active || !FDEnabled || !FDStore || epoch != FDStore.epoch)
        return;
      NSUInteger count = 0;
      for (MXDiagnosticPayload *payload in limited) {
        if (![payload isKindOfClass:MXDiagnosticPayload.class] ||
            FDMillis(payload.timeStampBegin) <= FDStore.clearedThrough)
          continue;
        uint64_t at = FDMillis(payload.timeStampEnd);
        if (!at)
          continue;
        for (MXDiagnostic *diagnostic in [(payload.crashDiagnostics ?: @[])
                 arrayByAddingObjectsFromArray:(payload.hangDiagnostics
                                                    ?: @[])]) {
          if (++count > 32)
            break;
          @autoreleasepool {
            NSData *tree = nil;
            NSString *kind = nil;
            NSNumber *duration = nil, *exception = nil;
            if ([diagnostic isKindOfClass:MXCrashDiagnostic.class]) {
              tree = [((MXCrashDiagnostic *)
                           diagnostic).callStackTree JSONRepresentation];
              kind = @"native-crash";
              exception = ((MXCrashDiagnostic *)diagnostic).exceptionType;
            } else if ([diagnostic isKindOfClass:MXHangDiagnostic.class]) {
              tree = [((MXHangDiagnostic *)
                           diagnostic).callStackTree JSONRepresentation];
              kind = @"app-hang";
              double ms =
                  [((MXHangDiagnostic *)diagnostic).hangDuration
                      measurementByConvertingToUnit:NSUnitDuration.milliseconds]
                      .doubleValue;
              if (std::isfinite(ms) && ms >= 0 && ms <= 86400000)
                duration = @((uint64_t)ms);
            }
            if (!tree || !kind)
              continue;
            [FDStore acceptTree:tree
                           kind:kind
                        version:diagnostic.applicationVersion
                          build:diagnostic.metaData.applicationBuildVersion
                     capturedAt:at
                       duration:duration
                      exception:FDMachException(exception)
                  expectedEpoch:epoch
                          error:NULL];
          }
        }
      }
    }
    @catch (...) { /* No untrusted OS field or exception message is exported. */
    } @finally {
      dispatch_semaphore_signal(self->_slot);
    }
  });
}
@end
static FDMetricSubscriber *FDSubscriber;
BOOL FDWithDiagnosticsStore(BOOL (^work)(FDDiagnosticsStore *, NSUInteger)) {
  __block BOOL result = NO;
  FDSync(^{
    if (FDEnabled && FDStore) {
      @try {
        result = work(FDStore, FDStore.epoch);
      } @catch (...) {
        result = NO;
      }
    }
  });
  return result;
}
void FDSetPLCrashAttached(BOOL attached) {
  FDSync(^{
    FDPLAttached = attached;
  });
}
@implementation FoundationDiagnosticsHost
+ (BOOL)configureEnabled:(BOOL)enabled
                 context:(NSDictionary *)context
                   error:(NSError **)error {
  __block BOOL ok = YES;
  __block NSError *failure = nil;
  FDSync(^{
    [FDSubscriber invalidate];
    if (@available(iOS 13.0, *)) {
      if (FDSubscriber)
        [MXMetricManager.sharedManager removeSubscriber:FDSubscriber];
    }
    FDSubscriber = nil;
    FDEnabled = NO;
    FDPLAttached = NO;
    FDCurrentAssociation = nil;
    FDReason = @"disabled";
    if (!enabled)
      return;
    @try {
      NSDictionary *association = context ? FDLoadedAssociation(context) : nil;
      if (!association || !FDOpen(YES) ||
          ![FDStore registerAssociation:association error:&failure]) {
        ok = NO;
        FDReason = @"not-associated";
        return;
      }
      FDCurrentAssociation = association;
      FDEnabled = YES;
      FDReason = @"os-delayed-best-effort";
      if (@available(iOS 14.0, *)) {
        FDSubscriber = [FDMetricSubscriber new];
        [MXMetricManager.sharedManager addSubscriber:FDSubscriber];
        [FDSubscriber didReceiveDiagnosticPayloads:MXMetricManager.sharedManager
                                                       .pastDiagnosticPayloads];
      }
    } @catch (...) {
      ok = NO;
      FDEnabled = NO;
      FDReason = @"storage-unavailable";
    }
  });
  if (!ok && error)
    *error = failure
                 ?: [NSError errorWithDomain:@"FoundationDiagnostics"
                                        code:1
                                    userInfo:nil];
  return ok;
}
+ (void)shutdown {
  [self configureEnabled:NO context:nil error:NULL];
}
+ (NSString *)getStatus {
  __block NSString *json;
  FDSync(^{
    BOOL metric = NO;
    if (@available(iOS 14.0, *))
      metric = FDEnabled;
    NSUInteger rejected = 0;
    @try {
      rejected = FDStore ? FDStore.rejectedCount : 0;
    } @catch (...) {
    }
    json = FDJSON(@{
      @"protocolVersion" : @1,
      @"platform" : @"ios",
      @"enabled" : @(FDEnabled),
      @"sources" : @[
        @{
          @"source" : @"ios-metrickit",
          @"available" : @(metric),
          @"reason" : metric ? @"os-delayed-best-effort" : FDReason
        },
        @{
          @"source" : @"ios-plcrashreporter",
          @"available" : @(FDEnabled && FDPLAttached),
          @"reason" : FDPLAttached ? @"host-owned-capture"
                                   : @"host-owned-adapter-required"
        }
      ],
      @"association" : @{
        @"rejectedReason" : @"not-associated",
        @"rejectedCount" : @(rejected)
      }
    });
  });
  return json;
}
+ (NSString *)readPending:(NSUInteger)limit {
  __block NSString *json = nil;
  FDSync(^{
    @try {
      if (limit >= 1 && limit <= 32)
        json = FDEnabled && FDStore ? [FDStore pending:limit]
                                    : @"{\"protocolVersion\":1,\"reports\":[]}";
    } @catch (...) {
    }
  });
  if (!json)
    @throw [NSException exceptionWithName:@"FoundationDiagnostics"
                                   reason:@"diagnostics-unavailable"
                                 userInfo:nil];
  return json;
}
+ (NSString *)acknowledge:(NSString *)reportId {
  __block NSString *json = nil;
  FDSync(^{
    @try {
      if (!FDIdentifier(reportId))
        return;
      NSError *error = nil;
      BOOL ack = FDOpen(NO) ? [FDStore acknowledge:reportId error:&error] : NO;
      if (!error)
        json = FDJSON(@{@"protocolVersion" : @1, @"acknowledged" : @(ack)});
    } @catch (...) {
    }
  });
  if (!json)
    @throw [NSException exceptionWithName:@"FoundationDiagnostics"
                                   reason:@"diagnostics-unavailable"
                                 userInfo:nil];
  return json;
}
+ (NSString *)clear {
  __block NSString *json = nil;
  FDSync(^{
    @try {
      NSError *error = nil;
      NSUInteger count =
          FDOpen(NO) ? [FDStore clear:FDMillis(NSDate.date) error:&error] : 0;
      if (count == NSNotFound || error)
        return;
      if (FDEnabled && FDCurrentAssociation) {
        if (![FDStore registerAssociation:FDCurrentAssociation error:&error])
          return;
        [FDSubscriber setEpoch:FDStore.epoch];
      }
      json = FDJSON(@{@"protocolVersion" : @1, @"cleared" : @(count)});
    } @catch (...) {
    }
  });
  if (!json)
    @throw [NSException exceptionWithName:@"FoundationDiagnostics"
                                   reason:@"diagnostics-unavailable"
                                 userInfo:nil];
  return json;
}
@end
