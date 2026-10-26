#import <UIKit/UIKit.h>
#import <AVFoundation/AVFoundation.h>
@implementation UIView @end
@implementation UIViewController @end
@implementation UIWindow @end
@implementation UIScene @end
@implementation UIWindowScene @end
NSString*const UIApplicationOpenSettingsURLString=@"app-settings:";
NSString*const AVMediaTypeVideo=@"video";
NSUInteger TestSettingsCalls=0,TestCameraCalls=0;
AVAuthorizationStatus TestCameraStatus=AVAuthorizationStatusNotDetermined;
BOOL TestCameraPresent=YES;
static void(^CameraReply)(BOOL);static void(^SettingsReply)(BOOL);
@implementation UIApplication
+(instancetype)sharedApplication{static UIApplication*app;static dispatch_once_t once;dispatch_once(&once,^{app=[UIApplication new];});return app;}
-(void)openURL:(NSURL*)url options:(NSDictionary*)options completionHandler:(void(^)(BOOL))completion{TestSettingsCalls++;SettingsReply=[completion copy];}
@end
@implementation AVCaptureDevice
+(AVAuthorizationStatus)authorizationStatusForMediaType:(NSString*)mediaType{return TestCameraStatus;}
+(instancetype)defaultDeviceWithMediaType:(NSString*)mediaType{return TestCameraPresent?[AVCaptureDevice new]:nil;}
+(void)requestAccessForMediaType:(NSString*)mediaType completionHandler:(void(^)(BOOL))completion{TestCameraCalls++;CameraReply=[completion copy];}
@end
void TestFinishCamera(BOOL granted){TestCameraStatus=granted?AVAuthorizationStatusAuthorized:AVAuthorizationStatusDenied;void(^reply)(BOOL)=CameraReply;CameraReply=nil;NSCAssert(reply,@"Controlled camera flight exists");reply(granted);}
void TestFinishSettings(BOOL opened){void(^reply)(BOOL)=SettingsReply;SettingsReply=nil;NSCAssert(reply,@"Controlled settings flight exists");reply(opened);}
void TestForeground(BOOL active,BOOL visible){UIApplication*app=UIApplication.sharedApplication;app.applicationState=active?UIApplicationStateActive:UIApplicationStateBackground;UIWindowScene*scene=[UIWindowScene new];scene.activationState=UISceneActivationStateForegroundActive;UIWindow*window=[UIWindow new];window.keyWindow=visible;UIViewController*vc=[UIViewController new];vc.view=[UIView new];window.rootViewController=vc;vc.view.window=visible?window:nil;scene.windows=@[window];app.connectedScenes=[NSSet setWithObject:scene];}
