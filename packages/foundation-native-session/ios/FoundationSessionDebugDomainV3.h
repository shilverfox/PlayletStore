#pragma once
#import "FoundationSessionResourceAuthorityV3.h"
#import "FoundationSessionDebugTaskV3.h"
NS_ASSUME_NONNULL_BEGIN
typedef id _Nonnull (^FoundationDebugScriptEvaluationV3)(void);
typedef FoundationDebugScriptEvaluationV3 _Nonnull (^FoundationDebugScriptPrepareV3)(
    NSString *path, dispatch_block_t assertHeld);
@protocol FoundationSessionDebugPhysicalRuntimeV3 <NSObject>
- (nullable id)withModuleLock:(id _Nullable (^)(void))work;
- (void)validateInventory:(NSDictionary *)registry;
/// Capture native task objects only while Session is held; invoke after release.
- (dispatch_block_t)captureCancellationForRecord:(NSDictionary *)record;
/// Native mapped removal, parent fsync, and actual absence verification.
- (void)cleanupAndVerifyRegistry:(NSDictionary *)registry record:(NSDictionary *)record;
- (nullable id)withModuleAccess:(nullable NSString *)token
                           work:(id _Nullable (^)(dispatch_block_t assertHeld))work;
- (nullable id)fileOperation:(NSString *)operation input:(NSDictionary *)input;
- (nullable id)withTransferReadIdentity:(FoundationResourceIdentityV3 *)identity
                                  fence:(FoundationResourceFenceV3 *)fence
                               moduleId:(NSString *)moduleId
                                 handle:(NSString *)handle
                                   work:(id _Nullable (^)(NSInputStream *, uint64_t,
                                                          NSString *))work;
- (nullable id)copyIntoStage:(NSString *)stage
                relativePath:(NSString *)relativePath
                       input:(NSInputStream *)input
                        size:(uint64_t)size
                      sha256:(NSString *)sha256
                  assertHeld:(dispatch_block_t)assertHeld
                     publish:(id _Nullable (^)(dispatch_block_t commit))publish;
@end
@interface FoundationSessionDebugDomainV3 : NSObject <FoundationResourceDomainOwnerV3>
- (instancetype)initWithAuthority:(FoundationSessionResourceAuthorityV3 *)authority
                          runtime:(id<FoundationSessionDebugPhysicalRuntimeV3>)runtime;
- (FoundationSessionDebugTaskV3 *)admitHostModule:(NSString *)moduleId
                                        sessionId:(NSString *)sessionId
                                   cancelAndDrain:(dispatch_block_t)cancelAndDrain;
- (id)executeScript:(NSDictionary *)request
       assertCaller:(dispatch_block_t)assertCaller
            prepare:(FoundationDebugScriptPrepareV3)prepare;
- (NSDictionary *)lifecycle:(NSString *)operation input:(NSDictionary *)input;
- (nullable id)moduleFile:(NSDictionary *)input assertCaller:(dispatch_block_t)assertCaller;
- (NSDictionary *)receiveTransfer:(NSDictionary *)input assertCaller:(dispatch_block_t)assertCaller;
- (NSDictionary *)operateMethod:(NSString *)method input:(NSDictionary *)input;
- (NSDictionary *)cleanupPlan:(NSDictionary *)input;
- (nullable id)withCleanupPlan:(NSDictionary *)input
                          work:(id _Nullable (^)(NSDictionary *record))work;
- (nullable id)withCurrentOwnerModule:(NSString *)moduleId
                            sessionId:(NSString *)sessionId
                                 work:(id _Nullable (^)(void))work;
@end
FOUNDATION_EXPORT id FoundationSessionDebugExecuteScriptV3(id callerSession, NSDictionary *request,
                                                           FoundationDebugScriptPrepareV3 prepare);
FOUNDATION_EXPORT NSDictionary *FoundationSessionDebugLifecycleV3(NSString *operation,
                                                                  NSDictionary *input);
FOUNDATION_EXPORT id _Nullable FoundationSessionDebugModuleFileV3(id callerSession,
                                                                  NSDictionary *input);
FOUNDATION_EXPORT NSDictionary *FoundationSessionDebugReceiveTransferV3(id callerSession,
                                                                        NSDictionary *input);
NS_ASSUME_NONNULL_END
