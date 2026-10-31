// Production binding preserves durable identity cleanup without scanner/reload UI.
#import "FoundationDebug.h"
#include "FoundationDebugRuntimeV3.inc"
#import "FoundationDebugIdentityRegistry.h"
#import "FoundationNetwork.h"
@implementation FoundationDebug {
  BOOL _identityClosed;
  dispatch_queue_t _identityQueue;
}
@synthesize moduleRegistry = _moduleRegistry;
RCT_EXPORT_MODULE(FoundationDebug)
+ (BOOL)requiresMainQueueSetup {
  return YES;
}
- (dispatch_queue_t)methodQueue {
  return dispatch_get_main_queue();
}
- (instancetype)init {
  if ((self = [super init]))
    _identityQueue = dispatch_queue_create("foundation.debug.identity.v2", DISPATCH_QUEUE_SERIAL);
  return self;
}
- (BOOL)internalHost {
  return NO;
}
RCT_REMAP_METHOD(getCapabilities, getCapabilitiesWithResolver : (RCTPromiseResolveBlock)
                                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  resolve(@{
    @"internalHost" : @NO,
    @"scan" : @NO,
    @"reload" : @NO,
    @"cameraPermission" : @"unavailable"
  });
}
RCT_EXPORT_METHOD(scan : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  reject(@"E_NOT_INTERNAL", @"Internal host unavailable", nil);
}
RCT_EXPORT_METHOD(reload : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  reject(@"E_NOT_INTERNAL", @"Internal host unavailable", nil);
}
// Production has no scanner/reload tasks. Identity cleanup still calls this
// method while holding its existing session gate on the main queue.
RCT_EXPORT_METHOD(cancelScope : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  resolve(@0);
}
RCT_EXPORT_METHOD(cancel : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  resolve(@NO);
}
#include "FoundationDebugIdentityMethods.inc"
- (void)invalidate {
  @synchronized(self) {
    _identityClosed = YES;
  }
}
@end
