// Test-only minimal RN host: no Foundation Boot/session/debug implementations.
#import <UIKit/UIKit.h>
#import <RCTAppDelegate.h>
#import <React/RCTLog.h>

@interface AppInfoAcceptanceHost : RCTAppDelegate
@end
@implementation AppInfoAcceptanceHost
- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary *)options {
  self.moduleName = @"Boilerplate";
  self.initialProps = @{};
  RCTSetLogThreshold(RCTLogLevelTrace);
  RCTSetLogFunction(^(RCTLogLevel level, RCTLogSource source, NSString *file, NSNumber *line, NSString *message) {
    NSLog(@"APPINFO_RN_LOG %@", message);
  });
  return [super application:application didFinishLaunchingWithOptions:options];
}
- (NSURL *)sourceURLForBridge:(RCTBridge *)bridge { return [self bundleURL]; }
- (NSURL *)bundleURL { return [NSBundle.mainBundle URLForResource:@"main" withExtension:@"jsbundle"]; }
@end
int main(int argc, char **argv) {
  @autoreleasepool { return UIApplicationMain(argc, argv, nil, NSStringFromClass(AppInfoAcceptanceHost.class)); }
}
