#import "FoundationInstalledModulePolicyV3.h"
#import <ReactCodegen/RNScriptManagerSpec/RNScriptManagerSpec.h>
// Compiled thin host wiring; reusable physical ModuleStorage lives in NativeFiles.
#import <FoundationNativeFiles/FoundationDebugModuleStoreV3.h>
#import <FoundationNativeFiles/FoundationDebugModuleFilesGuardV3.h>
#import <FoundationNativeSession/FoundationSessionNativeServices.h>
#import <FoundationNativeHttp/FoundationNetworkLifecycleOwnerV3.h>
@interface FoundationDebugPhysicalRuntimeHostV3 : NSObject <FoundationSessionDebugPhysicalRuntimeV3>
@property(nonatomic, strong) FoundationDebugModuleStoreV3 *files;
@property(nonatomic, strong) FoundationNetworkLifecycleOwnerV3 *network;
@end
@implementation FoundationDebugPhysicalRuntimeHostV3
- (id)withModuleLock:(id (^)(void))work {
  return [self.files withModuleAccess:nil
                                 work:^id(dispatch_block_t held) {
                                   held();
                                   id result = work();
                                   held();
                                   return result;
                                 }];
}
- (void)validateInventory:(NSDictionary *)registry {
  [self.files validateInventory:registry];
}
- (void)cleanupAndVerifyRegistry:(NSDictionary *)registry record:(NSDictionary *)record {
  [self.files cleanupAndVerifyRegistry:registry record:record];
}
- (dispatch_block_t)captureCancellationForRecord:(NSDictionary *)record {
  NSMutableArray *owners = [NSMutableArray new];
  for (NSDictionary *session in record[@"sessions"])
    if (![owners containsObject:session[@"owner"]])
      [owners addObject:session[@"owner"]];
  return FoundationNetworkCaptureDebugOwnersNative(owners);
}
- (id)withModuleAccess:(NSString *)token work:(id (^)(dispatch_block_t))work {
  return [self.files withModuleAccess:token work:work];
}
- (id)fileOperation:(NSString *)operation input:(NSDictionary *)input {
  return [self.files fileOperation:operation input:input];
}
- (id)withTransferReadIdentity:(FoundationResourceIdentityV3 *)identity
                         fence:(FoundationResourceFenceV3 *)fence
                      moduleId:(NSString *)moduleId
                        handle:(NSString *)handle
                          work:(id (^)(NSInputStream *, uint64_t, NSString *))work {
  return [self.network
      withTransferReadForIdentity:identity
                            fence:fence
                         moduleId:moduleId
                           handle:handle
                             work:^id(NSInputStream *input, FoundationNetworkTransferInfoV3 *info) {
                               return work(input, info.size, info.sha256);
                             }];
}
- (id)copyIntoStage:(NSString *)stage
       relativePath:(NSString *)relative
              input:(NSInputStream *)input
               size:(uint64_t)size
             sha256:(NSString *)sha256
         assertHeld:(dispatch_block_t)held
            publish:(id (^)(dispatch_block_t))publish {
  return [self.files copyIntoStage:stage
                      relativePath:relative
                             input:input
                              size:size
                            sha256:sha256
                        assertHeld:held
                           publish:publish];
}
@end
void FoundationDebugConfigureModuleFilesGuardV3(void) {
  FoundationDebugModuleFilesConfigureV3(NSBundle.mainBundle.bundleIdentifier, ^BOOL {
    return FoundationSessionDebugUsesV3();
  });
}
FoundationSessionDebugDomainV3 *
FoundationDebugCreateDomainOwnerV3(FoundationSessionResourceAuthorityV3 *authority,
                                   FoundationNetworkLifecycleOwnerV3 *networkOwner) {
  FoundationDebugConfigureModuleFilesGuardV3();
  FoundationDebugPhysicalRuntimeHostV3 *runtime = [FoundationDebugPhysicalRuntimeHostV3 new];
  runtime.files = [FoundationDebugModuleStoreV3 new];
  runtime.network = networkOwner;
  return [[FoundationSessionDebugDomainV3 alloc] initWithAuthority:authority runtime:runtime];
}
