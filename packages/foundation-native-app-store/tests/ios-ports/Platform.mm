#import <UIKit/UIKit.h>
NSUInteger TestOpenCalls=0;NSURL *TestLastURL;BOOL TestThrow=NO;static void(^TestPending)(BOOL);
@implementation UIApplication
+(instancetype)sharedApplication {static UIApplication *app;static dispatch_once_t once;dispatch_once(&once,^{app=[UIApplication new];app.applicationState=UIApplicationStateActive;});return app;}
-(void)openURL:(NSURL*)url options:(NSDictionary*)options completionHandler:(void(^)(BOOL))completion {TestOpenCalls++;TestLastURL=url;if(TestThrow)@throw [NSException exceptionWithName:@"LaunchFailed" reason:@"controlled" userInfo:nil];NSCAssert(!TestPending,@"physical lock did not prevent overlap");TestPending=[completion copy];}
@end
void TestFinish(BOOL accepted){void(^call)(BOOL)=TestPending;TestPending=nil;NSCAssert(call,@"No pending system callback");call(accepted);}
