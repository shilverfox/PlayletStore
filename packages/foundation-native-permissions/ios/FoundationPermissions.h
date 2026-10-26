#import <React/RCTBridgeModule.h>
@interface FoundationPermissions : NSObject<RCTBridgeModule>
@end

FOUNDATION_EXPORT void FoundationRequestCameraPermission(void (^completion)(NSString *errorCode));

#if defined(FOUNDATION_PERMISSIONS_CAMERA_VARIANT) && defined(FOUNDATION_PERMISSIONS_PRODUCTION_VARIANT)
#error "Select exactly one FoundationNativePermissions variant"
#endif
// Both variants define FoundationRequestCameraPermission. Production always
// reports E_UNAVAILABLE and does not link AVFoundation or camera UI.
