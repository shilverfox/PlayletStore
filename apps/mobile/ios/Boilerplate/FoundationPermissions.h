#import <React/RCTBridgeModule.h>
@interface FoundationPermissions : NSObject<RCTBridgeModule>
@end

FOUNDATION_EXPORT void FoundationRequestCameraPermission(void (^completion)(NSString *errorCode));
