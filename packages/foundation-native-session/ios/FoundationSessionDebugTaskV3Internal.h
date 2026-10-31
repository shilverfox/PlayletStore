#pragma once
#import "FoundationSessionDebugTaskV3.h"
@interface FoundationSessionDebugTaskV3 (NativeConstruction)
- (instancetype)initWithIdentity:(FoundationResourceIdentityV3 *)identity
                           fence:(FoundationResourceFenceV3 *)fence
                        moduleId:(NSString *)moduleId
                       sessionId:(NSString *)sessionId
                       authorize:(void (^)(dispatch_block_t))authorize
                  cancelAndDrain:(dispatch_block_t)cancelAndDrain
                        released:(void (^)(FoundationSessionDebugTaskV3 *))released;
@end
