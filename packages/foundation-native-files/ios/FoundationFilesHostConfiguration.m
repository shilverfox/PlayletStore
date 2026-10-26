#import "FoundationFilesHostConfiguration.h"

@implementation FoundationFilesHostConfiguration
- (instancetype)init {return [self initWithAllowsDebugNamespaceCleanup:NO];}
- (instancetype)initWithAllowsDebugNamespaceCleanup:(BOOL)allowsDebugNamespaceCleanup {
  if((self=[super init]))_allowsDebugNamespaceCleanup=allowsDebugNamespaceCleanup;
  return self;
}
@end

static FoundationFilesHostConfiguration *FoundationFilesConfiguration;
BOOL FoundationFilesConfigureHost(FoundationFilesHostConfiguration *configuration) {
  if(![configuration isMemberOfClass:FoundationFilesHostConfiguration.class])return NO;
  @synchronized(FoundationFilesHostConfiguration.class){
    if(FoundationFilesConfiguration)return NO;
    FoundationFilesConfiguration=configuration;return YES;
  }
}
FoundationFilesHostConfiguration *FoundationFilesAcquireHostConfiguration(void) {
  @synchronized(FoundationFilesHostConfiguration.class){
    if(!FoundationFilesConfiguration)FoundationFilesConfiguration=[FoundationFilesHostConfiguration new];
    return FoundationFilesConfiguration;
  }
}
