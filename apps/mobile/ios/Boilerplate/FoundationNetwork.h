#import <Foundation/Foundation.h>
#import <React/RCTBridgeModule.h>
#import <React/RCTInvalidating.h>
#import <React/RCTEventEmitter.h>

@interface FoundationNetwork : RCTEventEmitter <RCTBridgeModule, RCTInvalidating, NSURLSessionDataDelegate>
// Internal native-only retirement API. Not exported to React and never returns task handles to JS.
// Caller captures under Session gate; cancellation occurs after releasing that gate.
- (NSArray *)captureDebugOwnerCancellation:(NSArray<NSDictionary *> *)owners;
- (void)cancelCapturedDebugOwnerTasks:(NSArray *)captured;
@end
