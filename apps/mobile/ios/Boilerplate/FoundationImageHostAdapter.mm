#import "FoundationImageHostAdapter.h"
#import <FoundationNativeImage/FoundationImageHostConfiguration.h>
#import <FoundationNativeStorage/FoundationRecoverableMetadataCommit.h>
#include <sys/stat.h>
@interface FoundationExistingImageInstallation : NSObject<FoundationImageVerifiedInstallationProvider>
@end
@implementation FoundationExistingImageInstallation
- (NSData *)readExistingInstallationSecret {
  @try {
    NSString *base=FMCCanonicalContainerBase(NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory,NSUserDomainMask,YES).firstObject);
    NSString *root=[base stringByAppendingPathComponent:@"foundation-session-v2"],*file=[root stringByAppendingPathComponent:@"installation.secret"];
    FMCCheckDirectory(root,NO);struct stat info;
    if(lstat(file.fileSystemRepresentation,&info)!=0 || !S_ISREG(info.st_mode) || info.st_size!=32)return nil;
    NSData *bytes=FMCRead(file,32);return bytes.length==32?bytes:nil;
  } @catch(NSException *exception){return nil;}
}
@end
@implementation FoundationImageHostAdapter
+ (void)configure {
#if defined(FOUNDATION_PRODUCTION)
  FoundationImageTransportPolicy policy=FoundationImageTransportHTTPSOnly;
#else
  FoundationImageTransportPolicy policy=FoundationImageTransportInternalLoopback;
#endif
  FoundationImageHostConfiguration *configuration=[[FoundationImageHostConfiguration alloc]initWithTransportPolicy:policy installationProvider:[FoundationExistingImageInstallation new]];
  if(!FoundationImageConfigureHost(configuration))@throw [NSException exceptionWithName:@"FoundationImageConfiguration" reason:@"Image native configuration already acquired" userInfo:nil];
}
@end
