#import "FoundationSessionHostAdapter.h"
#import "FoundationDebugIdentityRegistry.h"
#import <FoundationNativeSession/FoundationSessionHostConfiguration.h>

@interface FoundationExistingSessionModuleStorage : NSObject<FoundationSessionModuleStoragePort>
@end
@implementation FoundationExistingSessionModuleStorage
- (id)withExclusiveLock:(id (^)(void))work {
  return FDWithModuleLock(FDModuleRoot(), work);
}
- (void)validateDebugInventory:(id)registry {
  FDInventory(FDModuleRoot(), registry);
}
@end

@implementation FoundationSessionHostAdapter
+ (void)configure {
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    FoundationSessionHostConfiguration *configuration = [[FoundationSessionHostConfiguration alloc] initWithModuleStorage:[FoundationExistingSessionModuleStorage new]];
    if (!FoundationSessionConfigureHost(configuration))
      @throw [NSException exceptionWithName:@"FoundationSession" reason:@"Session unavailable" userInfo:nil];
  });
}
@end
