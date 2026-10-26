#import "FoundationAppStoreHostAdapter.h"
#import <FoundationNativeAppStore/FoundationAppStoreHostConfiguration.h>
#if FOUNDATION_PRODUCTION
#import "FoundationAppStoreProductionTargets.h"
#else
#import "FoundationAppStoreTargets.h"
#endif

@implementation FoundationAppStoreHostAdapter
+ (void)configure {
  FoundationConfigureAppStore([[FoundationAppStoreHostConfiguration alloc]
    initWithScope:FoundationAppStoreCompiledScope() targets:FoundationAppStoreCompiledTargets()]);
}
@end
