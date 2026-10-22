#import "FoundationDebug.h"
#import "FoundationBoot.h"
#import "FoundationDebugIdentityRegistry.h"
#import "FoundationNetwork.h"
#import "FoundationScannerViewController.h"
#import <React/RCTUtils.h>
#import <React/RCTReloadCommand.h>
#import <AVFoundation/AVFoundation.h>

@interface FoundationDebugScanTask:NSObject
@property(nonatomic,copy)NSString *requestId;
@property(nonatomic,copy)NSString *moduleId;
@property(nonatomic,copy)NSString *sessionId;
@property(nonatomic,copy)RCTPromiseResolveBlock resolve;
@property(nonatomic,copy)RCTPromiseRejectBlock reject;
@end
@implementation FoundationDebugScanTask
@end
@implementation FoundationDebug {
 FoundationDebugScanTask *_scan;
 FoundationScannerViewController *_scanner;
 NSMutableDictionary<NSString *,NSDictionary *> *_reloads;
 NSMutableSet<NSString *> *_retired;
 NSMutableArray<NSString *> *_history;
 BOOL _closed;
 BOOL _identityClosed;
 dispatch_queue_t _identityQueue;
}
@synthesize moduleRegistry=_moduleRegistry;
RCT_EXPORT_MODULE(FoundationDebug)
+ (BOOL)requiresMainQueueSetup{return YES;}
- (dispatch_queue_t)methodQueue{return dispatch_get_main_queue();}
- (instancetype)init{if((self=[super init])){_identityQueue=dispatch_queue_create("foundation.debug.identity.v2",DISPATCH_QUEUE_SERIAL);_reloads=[NSMutableDictionary new];_retired=[NSMutableSet new];_history=[NSMutableArray new];}return self;}
- (BOOL)internalHost{id flag=NSBundle.mainBundle.infoDictionary[@"FoundationInternalHost"];BOOL enabled=([flag isKindOfClass:NSNumber.class]&&[flag boolValue])||([flag isKindOfClass:NSString.class]&&[flag isEqualToString:@"YES"]);return enabled&&!_closed;}
- (BOOL)identity:(id)value{return [value isKindOfClass:NSString.class]&&[value length]>0&&[value length]<=256&&[value rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location==NSNotFound;}
- (BOOL)input:(NSDictionary *)input{return [input isKindOfClass:NSDictionary.class]&&[self identity:input[@"requestId"]]&&[self identity:input[@"moduleId"]]&&[self identity:input[@"sessionId"]];}
- (void)remember:(NSString *)requestId{[_retired addObject:requestId];[_history addObject:requestId];if(_history.count>1000){[_retired removeObject:_history.firstObject];[_history removeObjectAtIndex:0];}}
- (void)finishScan:(FoundationDebugScanTask *)task value:(NSString *)value code:(NSString *)code {
 if(_scan!=task)return;_scan=nil;[self remember:task.requestId];FoundationScannerViewController *scanner=_scanner;_scanner=nil;[scanner dismissViewControllerAnimated:YES completion:nil];
 if(code)task.reject(code,@"Native debug scan terminated",nil);else task.resolve(value);
}
RCT_REMAP_METHOD(getCapabilities,getCapabilitiesWithResolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject){
 BOOL internal=[self internalHost];AVAuthorizationStatus status=[AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeVideo];NSString *permission=status==AVAuthorizationStatusAuthorized?@"granted":status==AVAuthorizationStatusDenied?@"denied":status==AVAuthorizationStatusRestricted?@"restricted":@"not-determined";
 resolve(@{@"internalHost":@(internal),@"scan":@(internal&&[AVCaptureDevice defaultDeviceWithMediaType:AVMediaTypeVideo]!=nil),@"reload":@(internal),@"cameraPermission":permission});
}
RCT_EXPORT_METHOD(scan:(NSDictionary *)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject){
 if(![self internalHost]){reject(@"E_NOT_INTERNAL",@"Internal host required",nil);return;}
 if(![self input:input]){reject(@"E_INVALID_REQUEST",@"Invalid debug scan",nil);return;}
 NSString *requestId=input[@"requestId"];
 if([_scan.requestId isEqual:requestId]||_reloads[requestId]||[_retired containsObject:requestId]){reject(@"E_DUPLICATE",@"Duplicate debug request",nil);return;}
 if(_scan||_reloads.count){reject(@"E_BUSY",@"Debug action already active",nil);return;}
 if(UIApplication.sharedApplication.applicationState!=UIApplicationStateActive){reject(@"E_BACKGROUND",@"Foreground host required",nil);return;}
 if(![AVCaptureDevice defaultDeviceWithMediaType:AVMediaTypeVideo]){reject(@"E_NO_CAMERA",@"Camera unavailable",nil);return;}
 id usage=NSBundle.mainBundle.infoDictionary[@"NSCameraUsageDescription"];if(![usage isKindOfClass:NSString.class]||![usage length]){reject(@"E_UNAVAILABLE",@"Camera usage configuration missing",nil);return;}
 UIViewController *presenter=RCTPresentedViewController();if(!presenter||presenter.isBeingDismissed||presenter.isBeingPresented){reject(@"E_UNAVAILABLE",@"Foreground presenter unavailable",nil);return;}
 FoundationDebugScanTask *task=[FoundationDebugScanTask new];task.requestId=requestId;task.moduleId=input[@"moduleId"];task.sessionId=input[@"sessionId"];task.resolve=resolve;task.reject=reject;_scan=task;
 __weak FoundationDebug *weakSelf=self;
 _scanner=[[FoundationScannerViewController alloc]initWithCompletion:^(NSString *value,NSString *code){[weakSelf finishScan:task value:value code:code];}];
 [presenter presentViewController:_scanner animated:YES completion:nil];
}
RCT_EXPORT_METHOD(cancel:(NSDictionary *)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject){
 if(![self input:input]){reject(@"E_INVALID_REQUEST",@"Invalid debug cancel",nil);return;}
 NSString *requestId=input[@"requestId"];FoundationDebugScanTask *scan=[_scan.requestId isEqual:requestId]?_scan:nil;NSDictionary *reload=_reloads[requestId];
 if((scan&&(![scan.moduleId isEqual:input[@"moduleId"]]||![scan.sessionId isEqual:input[@"sessionId"]]))||(reload&&(![reload[@"moduleId"]isEqual:input[@"moduleId"]]||![reload[@"sessionId"]isEqual:input[@"sessionId"]]))){reject(@"E_OWNER",@"Debug ownership mismatch",nil);return;}
 if(scan){[_scanner cancelWithCode:@"E_CANCELLED"];resolve(@YES);return;}
 if(reload){[_reloads removeObjectForKey:requestId];[self remember:requestId];resolve(@YES);return;}
 resolve(@NO);
}
RCT_EXPORT_METHOD(cancelScope:(NSDictionary *)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject){
 if(![input isKindOfClass:NSDictionary.class]||![self identity:input[@"moduleId"]]||![self identity:input[@"sessionId"]]){reject(@"E_INVALID_REQUEST",@"Invalid debug scope",nil);return;}
 NSUInteger count=0;if([_scan.moduleId isEqual:input[@"moduleId"]]&&[_scan.sessionId isEqual:input[@"sessionId"]]){[_scanner cancelWithCode:@"E_CANCELLED"];count++;}
 for(NSString *requestId in _reloads.allKeys.copy){NSDictionary *job=_reloads[requestId];if([job[@"moduleId"]isEqual:input[@"moduleId"]]&&[job[@"sessionId"]isEqual:input[@"sessionId"]]){[_reloads removeObjectForKey:requestId];[self remember:requestId];count++;}}
 resolve(@(count));
}
RCT_EXPORT_METHOD(reload:(NSDictionary *)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject){
 if(![self internalHost]){reject(@"E_NOT_INTERNAL",@"Internal host required",nil);return;}
 if(![self input:input]){reject(@"E_INVALID_REQUEST",@"Invalid reload request",nil);return;}
 NSString *requestId=input[@"requestId"];
 if([_scan.requestId isEqual:requestId]||_reloads[requestId]||[_retired containsObject:requestId]){reject(@"E_DUPLICATE",@"Duplicate debug request",nil);return;}
 if(_scan||_reloads.count){reject(@"E_BUSY",@"Debug action already active",nil);return;}
 if(UIApplication.sharedApplication.applicationState!=UIApplicationStateActive){reject(@"E_BACKGROUND",@"Foreground host required",nil);return;}
 _reloads[requestId]=@{@"moduleId":input[@"moduleId"],@"sessionId":input[@"sessionId"]};resolve(@{@"accepted":@YES});
 dispatch_after(dispatch_time(DISPATCH_TIME_NOW,(int64_t)(0.1*NSEC_PER_SEC)),dispatch_get_main_queue(),^{
   if(self->_closed||!self->_reloads[requestId])return;[self->_reloads removeObjectForKey:requestId];[self remember:requestId];
   if(UIApplication.sharedApplication.applicationState!=UIApplicationStateActive){NSLog(@"FoundationDebug RN reload skipped: background");return;}
   NSDictionary *snapshot;
   @try { snapshot = [FoundationBootLedger prepareReload]; }
   @catch (NSException *exception) { snapshot = @{@"schemaVersion":@1,@"revision":@0,@"bootId":@"unavailable",@"hostFailures":@3,@"hostPending":@NO,@"recoveryRequired":@YES,@"blockedReleaseIds":@[],@"reason":@"storage-unavailable"}; }
   [NSNotificationCenter.defaultCenter postNotificationName:@"FoundationBootPreparedReload" object:nil userInfo:snapshot];
   if (![snapshot[@"recoveryRequired"] boolValue]) RCTTriggerReloadCommandListeners(@"foundation-debug");
 });
}
// No Session lock is held while waiting for the module lock or main queue cancellation.
- (void)identityOperation:(NSString *)op input:(NSDictionary *)input internal:(BOOL)internal resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
 FoundationNetwork *network=[op isEqual:@"beginIdentityCleanup"]?[self.moduleRegistry moduleForName:"FoundationNetwork"]:nil;
 dispatch_async(_identityQueue,^{@try {
  @synchronized(self){FDCheck(!self->_identityClosed,@"E_DEBUG_IDENTITY_UNAVAILABLE");}
  if([op isEqual:@"completeIdentityCleanup"]) {
   NSDictionary *plan=FoundationSessionDebugPlan(input);
   if([plan[@"status"] isEqual:@"completed"]||[plan[@"status"] isEqual:@"restart-required"]){resolve(FDIdentityReceipt(input[@"identity"],plan[@"status"]));return;}
   id receipt=FDWithCurrentCleanupPlan(FDModuleRoot(),^NSDictionary *{return FoundationSessionDebugPlan(input);},NO,^id(NSDictionary *currentPlan){
    FDInventory(FDModuleRoot(),currentPlan[@"registry"]);FDDeletePlan(FDModuleRoot(),currentPlan);
    return FoundationSessionDebugFinish(input,currentPlan);
   });
   resolve(receipt);return;
  }
  NSDictionary *result=FoundationSessionDebugCommand(op,input,internal,^id(NSArray *owners){
   FDCheck([network isKindOfClass:FoundationNetwork.class],@"E_DEBUG_IDENTITY_UNAVAILABLE");return [network captureDebugOwnerCancellation:owners];
  });
  if(result[@"captured"]!=NSNull.null)[network cancelCapturedDebugOwnerTasks:result[@"captured"]];
  if([result[@"owners"] count]) {
   __block NSException *cancellationError=nil;
   // Local scan/reload maps live on main. Re-read under Session gate on main,
   // so completed -> new owner reuse cannot occur between this check and cancellation.
   dispatch_sync(dispatch_get_main_queue(),^{@try{
    FoundationSessionDebugWithOwners(input,^(NSArray *owners){for(NSDictionary *owner in owners){
     __block BOOL failed=NO;[self cancelScope:owner resolver:^(id value){} rejecter:^(NSString *code,NSString *message,NSError *error){failed=YES;}];FDCheck(!failed,@"E_DEBUG_IDENTITY_UNAVAILABLE");
    }});
   }@catch(NSException *error){cancellationError=error;}});
   if(cancellationError)@throw cancellationError;
  }
  resolve(result[@"receipt"]);
 }@catch(NSException *e){
  NSSet *allowed=[NSSet setWithArray:@[@"E_DEBUG_IDENTITY_UNAVAILABLE",@"E_DEBUG_MIGRATION_REQUIRED",@"E_STALE_FENCE",@"E_DEBUG_IDENTITY_RETIRED",@"E_DEBUG_OWNER",@"E_DEBUG_CAPACITY",@"E_RESTART_REQUIRED",@"E_INVALID_REQUEST"]];
  NSString *code=[e.name isEqual:@"FoundationDebugIdentity"]&&[allowed containsObject:e.reason]?e.reason:@"E_DEBUG_IDENTITY_UNAVAILABLE";
  reject(code,@"Debug identity operation unavailable",nil);
 }});
}
RCT_EXPORT_METHOD(getIdentityCapabilities:(NSDictionary *)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject){
 @try{FDExact(input,@[@"protocolVersion"]);FDCheck(FDInt(input[@"protocolVersion"])&&[input[@"protocolVersion"] isEqual:@2],@"E_INVALID_REQUEST");@synchronized(self){FDCheck(!_identityClosed,@"E_DEBUG_IDENTITY_UNAVAILABLE");}resolve(@{@"protocolVersion":@2,@"durableIdentityCleanup":@YES,@"sessionFence":@YES,@"legacyInventory":@YES});}@catch(NSException *e){reject([e.name isEqual:@"FoundationDebugIdentity"]?e.reason:@"E_DEBUG_IDENTITY_UNAVAILABLE",@"Debug identity operation unavailable",nil);}
}
RCT_EXPORT_METHOD(prepareIdentity:(NSDictionary *)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject){[self identityOperation:@"prepareIdentity" input:input internal:[self internalHost] resolve:resolve reject:reject];}
RCT_EXPORT_METHOD(registerIdentitySession:(NSDictionary *)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject){[self identityOperation:@"registerIdentitySession" input:input internal:[self internalHost] resolve:resolve reject:reject];}
RCT_EXPORT_METHOD(registerIdentityStage:(NSDictionary *)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject){[self identityOperation:@"registerIdentityStage" input:input internal:[self internalHost] resolve:resolve reject:reject];}
RCT_EXPORT_METHOD(registerIdentityRepair:(NSDictionary *)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject){[self identityOperation:@"registerIdentityRepair" input:input internal:[self internalHost] resolve:resolve reject:reject];}
RCT_EXPORT_METHOD(markIdentityExecuting:(NSDictionary *)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject){[self identityOperation:@"markIdentityExecuting" input:input internal:[self internalHost] resolve:resolve reject:reject];}
RCT_EXPORT_METHOD(beginIdentityCleanup:(NSDictionary *)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject){[self identityOperation:@"beginIdentityCleanup" input:input internal:[self internalHost] resolve:resolve reject:reject];}
RCT_EXPORT_METHOD(completeIdentityCleanup:(NSDictionary *)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject){[self identityOperation:@"completeIdentityCleanup" input:input internal:[self internalHost] resolve:resolve reject:reject];}
RCT_EXPORT_METHOD(registerIdentityHandoff:(NSDictionary *)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject){[self identityOperation:@"registerIdentityHandoff" input:input internal:[self internalHost] resolve:resolve reject:reject];}
RCT_EXPORT_METHOD(consumeIdentityHandoff:(NSDictionary *)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject){[self identityOperation:@"consumeIdentityHandoff" input:input internal:[self internalHost] resolve:resolve reject:reject];}
RCT_EXPORT_METHOD(clearIdentityHandoff:(NSDictionary *)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject){[self identityOperation:@"clearIdentityHandoff" input:input internal:[self internalHost] resolve:resolve reject:reject];}
- (void)invalidate{@synchronized(self){_identityClosed=YES;}dispatch_async(dispatch_get_main_queue(),^{self->_closed=YES;[self->_scanner cancelWithCode:@"E_CANCELLED"];[self->_reloads removeAllObjects];});}
@end
