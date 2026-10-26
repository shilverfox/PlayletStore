#import "FoundationAppStore.h"
#import "FoundationAppStoreHostConfiguration.h"
#import "FoundationAppStorePolicy.h"
#import <UIKit/UIKit.h>
#include <atomic>
static std::atomic_bool FoundationAppStoreBusy(false);
@implementation FoundationAppStore { std::atomic_bool _closed; FoundationAppStoreHostConfiguration *_configuration; }
RCT_EXPORT_MODULE(FoundationAppStore)
- (instancetype)init { if ((self = [super init])) { _closed.store(false); _configuration = FoundationAppStoreConfigurationSnapshot(); } return self; }
+ (BOOL)requiresMainQueueSetup { return YES; }
- (dispatch_queue_t)methodQueue { return dispatch_get_main_queue(); }
RCT_EXPORT_METHOD(openAppStore:(NSDictionary *)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  if (_closed.load()) { reject(@"E_DISPOSED", @"App store provider disposed", nil); return; }
  NSString *code = nil;
  NSDictionary *target = FoundationAppStoreAuthorize(input, NSBundle.mainBundle.bundleIdentifier, _configuration.scope, _configuration.targets, &code);
  if (!target) { reject(code ?: @"E_TARGET_REJECTED", @"App store request rejected", nil); return; }
  if (UIApplication.sharedApplication.applicationState != UIApplicationStateActive) { reject(@"E_BACKGROUND", @"Foreground application required", nil); return; }
  bool expected = false;
  if (!FoundationAppStoreBusy.compare_exchange_strong(expected, true)) { reject(@"E_BUSY", @"App store request busy", nil); return; }
  NSURL *uri = [NSURL URLWithString:target[@"uri"]];
  if (!uri) { FoundationAppStoreBusy.store(false); reject(@"E_TARGET_REJECTED", @"App store request rejected", nil); return; }
  __weak FoundationAppStore *weak = self;
  @try { [UIApplication.sharedApplication openURL:uri options:@{} completionHandler:^(BOOL accepted) {
    FoundationAppStoreBusy.store(false);
    FoundationAppStore *self = weak;
    if (!self || self->_closed.load()) { reject(@"E_DISPOSED", @"App store provider disposed", nil); return; }
    // Opening an external application normally backgrounds this process; acceptance is not installation.
    if (!accepted) { reject(@"E_UNAVAILABLE", @"Distribution channel unavailable", nil); return; }
    resolve(@{@"schemaVersion":@1, @"opened":@YES, @"platform":@"ios", @"channel":target[@"channel"], @"targetId":target[@"targetId"]});
  }]; } @catch (NSException *exception) { FoundationAppStoreBusy.store(false); reject(@"E_UNAVAILABLE", @"Distribution channel unavailable", nil); }
}
- (void)invalidate { _closed.store(true); }
@end
