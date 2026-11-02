#import "../../FoundationDiagnosticsHost.h"
#import "../../FoundationDiagnosticsPLCrashAdapter.h"
#import <CrashReporter/CrashReporter.h>
#import <UIKit/UIKit.h>
#import <mach-o/dyld.h>
#import <mach-o/loader.h>
#import <signal.h>
static PLCrashReporter *reporter;
static NSUncaughtExceptionHandler *priorException;
static struct sigaction priorSignal;
static NSString *MainUUID(void) {
  const struct mach_header_64 *h =
      (const struct mach_header_64 *)_dyld_get_image_header(0);
  const uint8_t *p = (const uint8_t *)(h + 1);
  for (uint32_t i = 0; i < h->ncmds; i++) {
    const struct load_command *c = (const struct load_command *)p;
    if (c->cmd == LC_UUID)
      return [[[NSUUID alloc]
                  initWithUUIDBytes:((const struct uuid_command *)p)->uuid]
                  .UUIDString lowercaseString];
    p += c->cmdsize;
  }
  return nil;
}
static void Save(NSDictionary *value, NSString *name) {
  NSURL *root =
      [NSFileManager.defaultManager URLsForDirectory:NSDocumentDirectory
                                           inDomains:NSUserDomainMask]
          .firstObject;
  NSData *data = [NSJSONSerialization
      dataWithJSONObject:value
                 options:NSJSONWritingPrettyPrinted | NSJSONWritingSortedKeys
                   error:NULL];
  [data writeToURL:[root URLByAppendingPathComponent:name]
           options:NSDataWritingAtomic
             error:NULL];
}
__attribute__((noinline)) static void ActualNativeFault(void) {
  volatile uintptr_t zero = 0;
  *(volatile uint32_t *)zero = 0xC32;
}
@interface ProbeDelegate : UIResponder <UIApplicationDelegate>
@property(strong, nonatomic) UIWindow *window;
@end
@implementation ProbeDelegate
- (BOOL)application:(UIApplication *)application
    didFinishLaunchingWithOptions:(NSDictionary *)options {
  self.window = [[UIWindow alloc] initWithFrame:UIScreen.mainScreen.bounds];
  UIViewController *controller = [UIViewController new];
  controller.view.backgroundColor = UIColor.systemBackgroundColor;
  self.window.rootViewController = controller;
  [self.window makeKeyAndVisible];
  NSString *uuid = MainUUID();
  PLCrashReporterConfig *configuration = [[PLCrashReporterConfig alloc]
      initWithSignalHandlerType:PLCrashReporterSignalHandlerTypeMach
          symbolicationStrategy:PLCrashReporterSymbolicationStrategyNone];
  reporter = [[PLCrashReporter alloc] initWithConfiguration:configuration];
  NSError *error = nil;
  BOOL captureEnabled = [reporter enableCrashReporterAndReturnError:&error];
  priorException = NSGetUncaughtExceptionHandler();
  sigaction(SIGSEGV, NULL, &priorSignal);
  BOOL hadPending = reporter.hasPendingCrashReport;
  BOOL configured = [FoundationDiagnosticsHost
      configureEnabled:YES
               context:@{
                 @"appId" : NSBundle.mainBundle.bundleIdentifier,
                 @"hostVersion" : @"1.0",
                 @"runtimeId" : [@"ios:" stringByAppendingString:uuid],
                 @"releaseId" : @"probe-release",
                 @"buildId" : uuid
               }
                 error:&error];
  [FoundationDiagnosticsPLCrashAdapter attachHostOwnedReporter:reporter
                                   purgeAfterDurableAcceptance:YES];
  struct sigaction afterSignal;
  sigaction(SIGSEGV, NULL, &afterSignal);
  BOOL handlersPreserved =
      priorException == NSGetUncaughtExceptionHandler() &&
      priorSignal.sa_sigaction == afterSignal.sa_sigaction &&
      priorSignal.sa_flags == afterSignal.sa_flags;
  NSArray *args = NSProcessInfo.processInfo.arguments;
  NSString *stage =
      [args containsObject:@"--crash"]
          ? @"crash"
          : ([args containsObject:@"--consume"] ? @"consume" : @"verify");
  NSMutableDictionary *result = [@{
    @"stage" : stage,
    @"captureEnabled" : @(captureEnabled),
    @"configured" : @(configured),
    @"hadPending" : @(hadPending),
    @"handlersPreservedBySDK" : @(handlersPreserved),
    @"mainUUID" : uuid ?: @"missing",
    @"status" : [NSJSONSerialization
        JSONObjectWithData:[[FoundationDiagnosticsHost getStatus]
                               dataUsingEncoding:NSUTF8StringEncoding]
                   options:0
                     error:NULL]
  } mutableCopy];
  if ([stage isEqual:@"consume"]) {
    result[@"consume"] = [FoundationDiagnosticsPLCrashAdapter consumePending];
    NSDictionary *pending = [NSJSONSerialization
        JSONObjectWithData:[[FoundationDiagnosticsHost readPending:32]
                               dataUsingEncoding:NSUTF8StringEncoding]
                   options:0
                     error:NULL];
    result[@"pendingBeforeACK"] = pending;
    NSMutableArray *acks = [NSMutableArray new];
    for (NSDictionary *r in pending[@"reports"]) {
      NSString *text =
          [FoundationDiagnosticsHost acknowledge:r[@"diagnostic"][@"reportId"]];
      [acks addObject:[NSJSONSerialization
                          JSONObjectWithData:
                              [text dataUsingEncoding:NSUTF8StringEncoding]
                                     options:0
                                       error:NULL]];
    }
    result[@"acks"] = acks;
    result[@"hostPendingAfterConsume"] = @(reporter.hasPendingCrashReport);
  }
  result[@"pendingAfterACK"] = [NSJSONSerialization
      JSONObjectWithData:[[FoundationDiagnosticsHost readPending:32]
                             dataUsingEncoding:NSUTF8StringEncoding]
                 options:0
                   error:NULL];
  Save(result, [stage stringByAppendingString:@".json"]);
  if ([stage isEqual:@"crash"] && captureEnabled && configured &&
      handlersPreserved)
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC),
                   dispatch_get_main_queue(), ^{
                     ActualNativeFault();
                   });
  return YES;
}
@end
int main(int argc, char **argv) {
  @autoreleasepool {
    return UIApplicationMain(argc, argv, nil,
                             NSStringFromClass(ProbeDelegate.class));
  }
}
