#import "FDDiagnosticsModel.h"
#import "FoundationDiagnosticsHost.h"
#import <React/RCTBridgeModule.h>
#import <math.h>
@interface FoundationNativeDiagnostics : NSObject <RCTBridgeModule>
@end
@implementation FoundationNativeDiagnostics
RCT_EXPORT_MODULE(FoundationNativeDiagnostics)
+ (BOOL)requiresMainQueueSetup {
  return NO;
}
RCT_REMAP_METHOD(getStatus,
                 getStatusWithResolver : (RCTPromiseResolveBlock)
                     resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    resolve([FoundationDiagnosticsHost getStatus]);
  } @catch (...) {
    reject(@"E_DIAGNOSTICS_UNAVAILABLE", @"diagnostics-unavailable", nil);
  }
}
RCT_REMAP_METHOD(readPending,
                 readPendingWithLimit : (double)
                     limit resolver : (RCTPromiseResolveBlock)
                         resolve rejecter : (RCTPromiseRejectBlock)reject) {
  if (!isfinite(limit) || floor(limit) != limit || limit < 1 || limit > 32) {
    reject(@"E_INVALID_REQUEST", @"invalid-request", nil);
    return;
  }
  @try {
    resolve([FoundationDiagnosticsHost readPending:(NSUInteger)limit]);
  } @catch (...) {
    reject(@"E_DIAGNOSTICS_UNAVAILABLE", @"diagnostics-unavailable", nil);
  }
}
RCT_REMAP_METHOD(acknowledge,
                 acknowledgeWithId : (NSString *)
                     reportId resolver : (RCTPromiseResolveBlock)
                         resolve rejecter : (RCTPromiseRejectBlock)reject) {
  if (!FDIdentifier(reportId)) {
    reject(@"E_INVALID_REQUEST", @"invalid-request", nil);
    return;
  }
  @try {
    resolve([FoundationDiagnosticsHost acknowledge:reportId]);
  } @catch (...) {
    reject(@"E_DIAGNOSTICS_UNAVAILABLE", @"diagnostics-unavailable", nil);
  }
}
RCT_REMAP_METHOD(clear, clearWithResolver : (RCTPromiseResolveBlock)
                            resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    resolve([FoundationDiagnosticsHost clear]);
  } @catch (...) {
    reject(@"E_DIAGNOSTICS_UNAVAILABLE", @"diagnostics-unavailable", nil);
  }
}
@end
