#import "FoundationImageExistingSessionInstallationProvider.h"
#import <FoundationNativeStorage/FoundationRecoverableMetadataCommit.h>
#include <sys/stat.h>

@implementation FoundationImageExistingSessionInstallationProvider
- (NSData *)readExistingInstallationSecret {
  @try {
    NSString *support =
        NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, YES)
            .firstObject;
    if (!support)
      return nil;
    NSString *root = [FMCCanonicalContainerBase(support)
        stringByAppendingPathComponent:@"foundation-session-v2"];
    FMCCheckDirectory(root, NO);
    NSString *path = [root stringByAppendingPathComponent:@"installation.secret"];
    struct stat info;
    if (lstat(path.fileSystemRepresentation, &info) != 0 || !S_ISREG(info.st_mode) ||
        info.st_size != 32)
      return nil;
    NSData *secret = FMCRead(path, 32);
    return secret.length == 32 ? secret : nil;
  } @catch (NSException *exception) {
    return nil;
  }
}
@end
