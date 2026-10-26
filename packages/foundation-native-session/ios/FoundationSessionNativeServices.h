#pragma once
#import <Foundation/Foundation.h>
// Synchronous native services retain Boot -> Session locking and original errors.
// These are not React exports and never expose the Store or key material.
FOUNDATION_EXPORT id FoundationSessionWithNetworkFence(NSDictionary *identity, NSDictionary *fence, NSString *authentication, id (^work)(NSString *authorization));
FOUNDATION_EXPORT id FoundationSessionRetireNetworkIdentity(NSDictionary *identity, id (^work)(void));
FOUNDATION_EXPORT NSDictionary *FoundationSessionDebugCommand(NSString *op, NSDictionary *input, BOOL internal, id (^capture)(NSArray *owners));
FOUNDATION_EXPORT NSDictionary *FoundationSessionDebugPlan(NSDictionary *input);
FOUNDATION_EXPORT NSDictionary *FoundationSessionDebugFinish(NSDictionary *input, NSDictionary *plan);
FOUNDATION_EXPORT BOOL FoundationSessionDebugWithOwners(NSDictionary *input, void (^work)(NSArray *owners));
