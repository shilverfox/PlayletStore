#import "FoundationFilesHostAdapter.h"
#import <FoundationNativeFiles/FoundationFilesHostConfiguration.h>

@implementation FoundationFilesHostAdapter
+ (void)configure {
  id flag=NSBundle.mainBundle.infoDictionary[@"FoundationInternalHost"];
  BOOL allow=[flag isKindOfClass:NSString.class]&&[flag isEqual:@"YES"];
  FoundationFilesHostConfiguration *configuration=[[FoundationFilesHostConfiguration alloc]initWithAllowsDebugNamespaceCleanup:allow];
  if(!FoundationFilesConfigureHost(configuration))@throw [NSException exceptionWithName:@"FoundationFilesConfiguration" reason:@"Files native configuration already acquired" userInfo:nil];
}
@end
