#import "FoundationFilesHostAdapter.h"
#import <FoundationNativeFiles/FoundationFilesHostConfiguration.h>

static BOOL FoundationFilesHostConfigured;
static FoundationStorageLifecycleOwnerV3 *FoundationFilesActualOwner;
@implementation FoundationFilesHostAdapter
+ (void)configure {
  [self configureWithStorageOwner:nil];
}
+ (void)configureWithStorageOwner:(FoundationStorageLifecycleOwnerV3 *)owner {
  @synchronized(self) {
    if (FoundationFilesHostConfigured) {
      if (owner && owner != FoundationFilesActualOwner)
        @throw [NSException exceptionWithName:@"FoundationFilesConfiguration"
                                       reason:@"E_STORAGE_HOST_ALREADY_CONFIGURED"
                                     userInfo:nil];
      return;
    }

    id flag = NSBundle.mainBundle.infoDictionary[@"FoundationInternalHost"];
    BOOL allow = [flag isKindOfClass:NSString.class] && [flag isEqual:@"YES"];
    FoundationFilesHostConfiguration *configuration =
        [[FoundationFilesHostConfiguration alloc] initWithAllowsDebugNamespaceCleanup:allow
                                                                            storageV3:owner];
    if (!FoundationFilesConfigureHost(configuration))
      @throw [NSException exceptionWithName:@"FoundationFilesConfiguration"
                                     reason:@"Files native configuration already acquired"
                                   userInfo:nil];
    FoundationFilesActualOwner = owner;
    FoundationFilesHostConfigured = YES;
  }
}
@end
