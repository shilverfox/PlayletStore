#import <Foundation/Foundation.h>
#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>
#import <React/RCTInvalidating.h>

NS_ASSUME_NONNULL_BEGIN

@interface FoundationSessionLiteModule : RCTEventEmitter <RCTBridgeModule, RCTInvalidating>
@end

NS_ASSUME_NONNULL_END
