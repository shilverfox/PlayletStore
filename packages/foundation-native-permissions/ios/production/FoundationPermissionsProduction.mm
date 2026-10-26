#if !defined(FOUNDATION_PERMISSIONS_PRODUCTION_VARIANT) || defined(FOUNDATION_PERMISSIONS_CAMERA_VARIANT)
#error "Wrong or conflicting FoundationNativePermissions source variant"
#endif
// The current permissions contract contains only the internal QR camera scene.
// Keep its bridge shape, but omit the camera framework and permission UI.
#import "FoundationPermissions.h"
#include <atomic>
@implementation FoundationPermissions { std::atomic_bool _closed; }
RCT_EXPORT_MODULE(FoundationPermissions)
+ (BOOL)requiresMainQueueSetup{return YES;}
- (dispatch_queue_t)methodQueue{return dispatch_get_main_queue();}
- (BOOL)ownerValid:(NSDictionary *)x {for(NSString *key in @[@"requestId",@"moduleId",@"sessionId"]){id value=x[key];if(![value isKindOfClass:NSString.class]||[value rangeOfString:@"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$" options:NSRegularExpressionSearch].location==NSNotFound)return NO;}return YES;}
- (BOOL)valid:(NSDictionary *)x{return [x[@"protocolVersion"]isKindOfClass:NSNumber.class]&&CFGetTypeID((__bridge CFTypeRef)x[@"protocolVersion"])!=CFBooleanGetTypeID()&&[x[@"protocolVersion"]isEqual:@1]&&[x[@"permission"]isEqual:@"camera"];}
- (BOOL)guard:(RCTPromiseRejectBlock)reject{if(_closed.load()){reject(@"E_DISPOSED",@"Permissions disposed",nil);return NO;}return YES;}
RCT_EXPORT_METHOD(getStatus:(NSDictionary *)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject){if(![self guard:reject])return;if(![self valid:input]){reject(@"E_INVALID_REQUEST",@"Invalid permission",nil);return;}resolve(@{@"permission":@"camera",@"status":@"unavailable",@"canRequest":@NO});}
RCT_EXPORT_METHOD(request:(NSDictionary *)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject){if(![self guard:reject])return;if(![self valid:input]||![self ownerValid:input]||![input[@"scene"]isEqual:@"qr-scan"]){reject(@"E_INVALID_REQUEST",@"Invalid request",nil);return;}reject(@"E_UNAVAILABLE",@"Camera not included in production",nil);}
RCT_EXPORT_METHOD(cancel:(NSDictionary *)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject){if(![self guard:reject])return;if(![self ownerValid:input]){reject(@"E_INVALID_REQUEST",@"Invalid owner",nil);return;}resolve(@NO);}
RCT_EXPORT_METHOD(openSettings:(NSDictionary *)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject){if(![self guard:reject])return;if(![self ownerValid:input]){reject(@"E_INVALID_REQUEST",@"Invalid owner",nil);return;}reject(@"E_UNAVAILABLE",@"Camera not included in production",nil);}
- (void)invalidate{_closed.store(true);}
@end
void FoundationRequestCameraPermission(void (^completion)(NSString *errorCode)){completion(@"E_UNAVAILABLE");}
