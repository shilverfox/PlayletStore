#pragma once
#import <Foundation/Foundation.h>
typedef NS_ENUM(NSInteger,AVAuthorizationStatus){AVAuthorizationStatusNotDetermined,AVAuthorizationStatusRestricted,AVAuthorizationStatusDenied,AVAuthorizationStatusAuthorized};
FOUNDATION_EXPORT NSString*const AVMediaTypeVideo;
@interface AVCaptureDevice:NSObject
+(AVAuthorizationStatus)authorizationStatusForMediaType:(NSString*)mediaType;
+(instancetype)defaultDeviceWithMediaType:(NSString*)mediaType;
+(void)requestAccessForMediaType:(NSString*)mediaType completionHandler:(void(^)(BOOL))completion;
@end
FOUNDATION_EXPORT AVAuthorizationStatus TestCameraStatus;
FOUNDATION_EXPORT BOOL TestCameraPresent;
FOUNDATION_EXPORT NSUInteger TestCameraCalls;
FOUNDATION_EXPORT void TestFinishCamera(BOOL granted);
