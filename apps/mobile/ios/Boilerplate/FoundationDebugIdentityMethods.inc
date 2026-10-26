// Shared production identity/cleanup protocol. Scanner state is supplied by each binding.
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
