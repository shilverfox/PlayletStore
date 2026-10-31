#import "FoundationImageHostAdapter.h"
#import <FoundationNativeImage/FoundationImageHostConfiguration.h>
#import <FoundationNativeStorage/FoundationRecoverableMetadataCommit.h>
#include <sys/stat.h>
@interface FoundationExistingImageInstallation
    : NSObject <FoundationImageVerifiedInstallationProvider>
@end
@implementation FoundationExistingImageInstallation
- (NSData *)readExistingInstallationSecret {
  @try {
    NSString *base = FMCCanonicalContainerBase(
        NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, YES)
            .firstObject);
    NSString *root = [base stringByAppendingPathComponent:@"foundation-session-v2"],
             *file = [root stringByAppendingPathComponent:@"installation.secret"];
    FMCCheckDirectory(root, NO);
    struct stat info;
    if (lstat(file.fileSystemRepresentation, &info) != 0 || !S_ISREG(info.st_mode) ||
        info.st_size != 32)
      return nil;
    NSData *bytes = FMCRead(file, 32);
    return bytes.length == 32 ? bytes : nil;
  } @catch (NSException *exception) {
    return nil;
  }
}
@end
static BOOL FoundationImageHostConfigured;
static id<FoundationResourceSessionAuthorityV3> FoundationImageActualAuthority;
@implementation FoundationImageHostAdapter
+ (void)configure {
  [self configureWithAuthority:nil];
}
+ (void)configureWithAuthority:(id<FoundationResourceSessionAuthorityV3>)authority {
  @synchronized(self) {
    if (FoundationImageHostConfigured) {
      if (authority && authority != FoundationImageActualAuthority)
        @throw [NSException exceptionWithName:@"FoundationImageConfiguration"
                                       reason:@"E_IMAGE_HOST_ALREADY_CONFIGURED"
                                     userInfo:nil];
      return;
    }

#if defined(FOUNDATION_PRODUCTION)
    FoundationImageTransportPolicy policy = FoundationImageTransportHTTPSOnly;
#else
    BOOL internalHost =
        [NSBundle.mainBundle.infoDictionary[@"FoundationInternalHost"] isEqual:@"YES"];
    FoundationImageTransportPolicy policy =
        internalHost ? FoundationImageTransportInternalLoopback : FoundationImageTransportHTTPSOnly;
#endif
    FoundationImageHostConfiguration *configuration = [[FoundationImageHostConfiguration alloc]
        initWithTransportPolicy:policy
           installationProvider:[FoundationExistingImageInstallation new]
             sessionAuthorityV3:authority];
    if (!FoundationImageConfigureHost(configuration))
      @throw [NSException exceptionWithName:@"FoundationImageConfiguration"
                                     reason:@"Image native configuration already acquired"
                                   userInfo:nil];
    FoundationImageActualAuthority = authority;
    FoundationImageHostConfigured = YES;
  }
}
@end
