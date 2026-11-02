#import "FoundationDiagnosticsPLCrashAdapter.h"
#import "FDDiagnosticsHostInternal.h"
#if __has_include(<CrashReporter/PLCrashReporter.h>)
#import <CrashReporter/PLCrashReport.h>
#import <CrashReporter/PLCrashReporter.h>
#else
#import "PLCrashReport.h"
#import "PLCrashReporter.h"
#endif
#include <cmath>
static __weak PLCrashReporter *FDHostReporter;
static BOOL FDPurgeAuthorized = NO;
@implementation FoundationDiagnosticsPLCrashAdapter
+ (void)attachHostOwnedReporter:(PLCrashReporter *)reporter
    purgeAfterDurableAcceptance:(BOOL)authorized {
  @synchronized(self) {
    FDHostReporter = reporter;
    FDPurgeAuthorized = authorized;
  }
  // Deliberately never call enableCrashReporter, install Mach/BSD handlers or
  // replace NSException handlers.
  FDSetPLCrashAttached(reporter != nil);
}
+ (void)detach {
  @synchronized(self) {
    FDHostReporter = nil;
    FDPurgeAuthorized = NO;
  }
  FDSetPLCrashAttached(NO);
}
+ (NSDictionary *)consumePending {
  __block BOOL accepted = NO, purged = NO;
  __block NSString *reason = @"disabled";
  FDWithDiagnosticsStore(^BOOL(FDDiagnosticsStore *store, NSUInteger epoch) {
    PLCrashReporter *reporter;
    BOOL mayPurge;
    @synchronized(self) {
      reporter = FDHostReporter;
      mayPurge = FDPurgeAuthorized;
    }
    if (!reporter) {
      reason = @"host-owned-adapter-required";
      return NO;
    }
    if (!reporter.hasPendingCrashReport) {
      reason = @"no-pending-report";
      return NO;
    }
    NSError *error = nil;
    NSData *raw = [reporter loadPendingCrashReportDataAndReturnError:&error];
    if (!raw || raw.length > 1048576) {
      reason = @"source-unavailable";
      return NO;
    }
    PLCrashReport *report = [[PLCrashReport alloc] initWithData:raw
                                                          error:&error];
    if (!report) {
      reason = @"source-unavailable";
      return NO;
    }
    NSMutableSet *uuids = [NSMutableSet new];
    for (PLCrashReportBinaryImageInfo *image in report.images) {
      NSString *uuid = FDUUID(image.imageUUID);
      if (uuid)
        [uuids addObject:uuid];
      if (uuids.count > 4096) {
        reason = @"source-unavailable";
        return NO;
      }
    }
    NSDictionary *association = [store
        associationForVersion:report.applicationInfo.applicationMarketingVersion
                        build:report.applicationInfo.applicationVersion
                        uuids:uuids];
    NSMutableArray *frames = [NSMutableArray new];
    NSUInteger visited = 0;
    for (PLCrashReportThreadInfo *thread in report.threads) {
      if (!thread.crashed)
        continue;
      for (PLCrashReportStackFrameInfo *frame in thread.stackFrames) {
        if (++visited > 2048 || frames.count >= 32)
          break;
        PLCrashReportBinaryImageInfo *image =
            [report imageForAddress:frame.instructionPointer];
        NSString *uuid = FDUUID(image.imageUUID);
        NSDictionary *asset = uuid ? association[@"images"][uuid] : nil;
        if (!asset || frame.instructionPointer < image.imageBaseAddress ||
            frame.instructionPointer - image.imageBaseAddress >=
                image.imageSize)
          continue;
        NSMutableDictionary *safe = [asset mutableCopy];
        safe[@"relativeAddress"] =
            [NSString stringWithFormat:@"%llx", frame.instructionPointer -
                                                    image.imageBaseAddress];
        [frames addObject:safe];
      }
      break;
    }
    double time = report.systemInfo.timestamp.timeIntervalSince1970 * 1000;
    if (!std::isfinite(time) || time <= 0 || time > 9007199254740991.0) {
      reason = @"not-associated";
      return NO;
    }
    accepted = [store acceptFrames:frames
                       association:association
                            source:@"ios-plcrashreporter"
                              kind:@"native-crash"
                        capturedAt:(uint64_t)time
                     expectedEpoch:epoch
                             error:&error];
    reason = accepted ? @"durably-normalized" : @"not-associated-or-duplicate";
    if (accepted && mayPurge) {
      purged = [reporter purgePendingCrashReport];
      if (!purged)
        reason = @"host-purge-failed";
    }
    // Only the sanitized queue is SDK-owned. The independent host library may
    // retain a raw spool.
    return accepted;
  });
  return
      @{@"accepted" : @(accepted), @"purged" : @(purged), @"reason" : reason};
}
@end
