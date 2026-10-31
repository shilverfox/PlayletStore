#pragma once
#import <Foundation/Foundation.h>
// Synchronous native services retain Boot -> Session locking and original errors.
// These are not React exports and never expose the Store or key material.
FOUNDATION_EXPORT id FoundationSessionWithNetworkFence(NSDictionary *identity, NSDictionary *fence,
                                                       NSString *authentication,
                                                       id (^work)(NSString *authorization));
FOUNDATION_EXPORT id FoundationSessionRetireNetworkIdentity(NSDictionary *identity,
                                                            id (^work)(void));
@class FoundationSessionDebugTaskV3;
FOUNDATION_EXPORT void FoundationSessionDebugCheckCallerRealm(id sessionModule, NSString *bootId,
                                                              NSString *realmId);
FOUNDATION_EXPORT FoundationSessionDebugTaskV3 *_Nullable FoundationSessionDebugAdmitHostTaskV3(
    NSString *moduleId, NSString *sessionId, dispatch_block_t cancelAndDrain);
FOUNDATION_EXPORT BOOL FoundationSessionDebugUsesV3(void);
FOUNDATION_EXPORT NSDictionary *FoundationSessionDebugCommand(NSString *op, NSDictionary *input,
                                                              BOOL internal,
                                                              id (^capture)(NSArray *owners));
FOUNDATION_EXPORT NSDictionary *FoundationSessionDebugPlan(NSDictionary *input);
FOUNDATION_EXPORT NSDictionary *FoundationSessionDebugFinish(NSDictionary *input,
                                                             NSDictionary *plan);
FOUNDATION_EXPORT BOOL FoundationSessionDebugWithOwners(NSDictionary *input,
                                                        void (^work)(NSArray *owners));
