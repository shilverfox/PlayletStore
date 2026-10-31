#import "FoundationFilesHostConfiguration.h"

@implementation FoundationFilesHostConfiguration
- (instancetype)init {
  return [self initWithAllowsDebugNamespaceCleanup:NO];
}
- (instancetype)initWithAllowsDebugNamespaceCleanup:(BOOL)allowsDebugNamespaceCleanup {
  return [self initWithAllowsDebugNamespaceCleanup:allowsDebugNamespaceCleanup storageV3:nil];
}
- (instancetype)initWithAllowsDebugNamespaceCleanup:(BOOL)allowsDebugNamespaceCleanup
                                          storageV3:(FoundationStorageLifecycleOwnerV3 *)storageV3 {
  if ((self = [super init])) {
    _allowsDebugNamespaceCleanup = allowsDebugNamespaceCleanup;
    _storageV3 = storageV3;
  }
  return self;
}
@end

static FoundationFilesHostConfiguration *FoundationFilesConfiguration;
BOOL FoundationFilesConfigureHost(FoundationFilesHostConfiguration *configuration) {
  if (![configuration isMemberOfClass:FoundationFilesHostConfiguration.class])
    return NO;
  @synchronized(FoundationFilesHostConfiguration.class) {
    if (FoundationFilesConfiguration)
      return NO;
    FoundationFilesConfiguration = configuration;
    return YES;
  }
}
FoundationFilesHostConfiguration *FoundationFilesAcquireHostConfiguration(void) {
  @synchronized(FoundationFilesHostConfiguration.class) {
    if (!FoundationFilesConfiguration)
      FoundationFilesConfiguration = [FoundationFilesHostConfiguration new];
    return FoundationFilesConfiguration;
  }
}
