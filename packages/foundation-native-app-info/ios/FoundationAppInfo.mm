#import "FoundationAppInfo.h"
#import <UIKit/UIKit.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <fcntl.h>
#include <unistd.h>
#include <errno.h>
static void InfoRequire(BOOL value) {
  if (!value)
    @throw [NSException exceptionWithName:@"FoundationAppInfo"
                                   reason:@"App info unavailable"
                                 userInfo:nil];
}
static NSString *InstallationId(void) {
  NSString *root =
      [NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, YES)
              .firstObject stringByAppendingPathComponent:@"foundation-app-info"];
  NSDictionary *attributes = [NSFileManager.defaultManager attributesOfItemAtPath:root error:nil];
  InfoRequire(!attributes || [attributes[NSFileType] isEqual:NSFileTypeDirectory]);
  InfoRequire([NSFileManager.defaultManager createDirectoryAtPath:root
                                      withIntermediateDirectories:YES
                                                       attributes:@{
                                                         NSFilePosixPermissions : @0700
                                                       }
                                                            error:nil]);
  InfoRequire([[NSURL fileURLWithPath:root] setResourceValue:@YES
                                                      forKey:NSURLIsExcludedFromBackupKey
                                                       error:nil]);
  NSString *lock = [root stringByAppendingPathComponent:@"identity.lock"],
           *path = [root stringByAppendingPathComponent:@"installation.id"];
  int fd = open(lock.fileSystemRepresentation, O_CREAT | O_RDWR | O_NOFOLLOW, 0600);
  InfoRequire(fd >= 0);
  @try {
    struct stat info;
    InfoRequire(fstat(fd, &info) == 0 && S_ISREG(info.st_mode));
    double deadline = NSProcessInfo.processInfo.systemUptime + 3;
    while (flock(fd, LOCK_EX | LOCK_NB) != 0) {
      InfoRequire((errno == EWOULDBLOCK || errno == EAGAIN || errno == EINTR) &&
                  NSProcessInfo.processInfo.systemUptime < deadline);
      usleep(10000);
    }
    int source = open(path.fileSystemRepresentation, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    if (source >= 0) {
      @try {
        InfoRequire(fstat(source, &info) == 0 && S_ISREG(info.st_mode) && info.st_size == 32);
        uint8_t bytes[33];
        ssize_t count = read(source, bytes, sizeof(bytes));
        InfoRequire(count == 32);
        NSString *value = [[NSString alloc] initWithBytes:bytes
                                                   length:32
                                                 encoding:NSASCIIStringEncoding];
        InfoRequire(
            value &&
            [value rangeOfString:@"^[a-f0-9]{32}$" options:NSRegularExpressionSearch].location !=
                NSNotFound);
        return value;
      } @finally {
        close(source);
      }
    }
    InfoRequire(errno == ENOENT);
    NSString *value =
        [[NSUUID.UUID.UUIDString stringByReplacingOccurrencesOfString:@"-"
                                                           withString:@""] lowercaseString];
    NSData *bytes = [value dataUsingEncoding:NSASCIIStringEncoding];
    NSString *temp =
        [root stringByAppendingPathComponent:[NSString stringWithFormat:@"%@.part",
                                                                        NSUUID.UUID.UUIDString]];
    int output =
        open(temp.fileSystemRepresentation, O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW, 0600);
    InfoRequire(output >= 0);
    @try {
      NSUInteger offset = 0;
      while (offset < bytes.length) {
        ssize_t count = write(output, (const uint8_t *)bytes.bytes + offset, bytes.length - offset);
        if (count < 0 && errno == EINTR)
          continue;
        InfoRequire(count > 0);
        offset += (NSUInteger)count;
      }
      InfoRequire(fsync(output) == 0);
      close(output);
      output = -1;
      InfoRequire(link(temp.fileSystemRepresentation, path.fileSystemRepresentation) == 0);
      InfoRequire(unlink(temp.fileSystemRepresentation) == 0);
      int directory = open(root.fileSystemRepresentation, O_RDONLY | O_DIRECTORY);
      InfoRequire(directory >= 0);
      int synced = fsync(directory);
      close(directory);
      InfoRequire(synced == 0);
    } @finally {
      if (output >= 0)
        close(output);
      unlink(temp.fileSystemRepresentation);
    }
    return value;
  } @finally {
    flock(fd, LOCK_UN);
    close(fd);
  }
}
@implementation FoundationAppInfo
RCT_EXPORT_MODULE(FoundationAppInfo)
+ (BOOL)requiresMainQueueSetup {
  return NO;
}
RCT_EXPORT_METHOD(getInfo : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  if (input.count != 1 || ![input[@"protocolVersion"] isKindOfClass:NSNumber.class] ||
      CFGetTypeID((__bridge CFTypeRef)input[@"protocolVersion"]) == CFBooleanGetTypeID() ||
      ![input[@"protocolVersion"] isEqual:@1]) {
    reject(@"E_UNSUPPORTED", @"App info protocol unsupported", nil);
    return;
  }
  @try {
    NSString *identifier = InstallationId();
    dispatch_async(dispatch_get_main_queue(), ^{
      @try {
        NSBundle *bundle = NSBundle.mainBundle;
        NSString *version = [bundle objectForInfoDictionaryKey:@"CFBundleShortVersionString"],
                 *build = [bundle objectForInfoDictionaryKey:@"CFBundleVersion"];
        InfoRequire(bundle.bundleIdentifier.length && version.length && build.length);
        UIScreen *screen = UIScreen.mainScreen;
        CGRect bounds = screen.bounds;
        NSString *system = UIDevice.currentDevice.systemVersion;
        resolve(@{
          @"schemaVersion" : @1,
          @"appId" : bundle.bundleIdentifier,
          @"hostVersion" : version,
          @"buildId" : build,
          @"platform" : @"ios",
          @"systemVersion" : system,
          @"apiVersion" : system,
          @"language" : NSLocale.preferredLanguages.firstObject
              ?: NSLocale.currentLocale.localeIdentifier,
          @"timeZone" : NSTimeZone.localTimeZone.name,
          @"installationId" : identifier,
          @"screen" : @{
            @"width" : @(bounds.size.width),
            @"height" : @(bounds.size.height),
            @"scale" : @(screen.scale)
          }
        });
      } @catch (NSException *exception) {
        reject(@"E_APP_INFO", @"Native app info unavailable", nil);
      }
    });
  } @catch (NSException *exception) {
    reject(@"E_APP_INFO", @"Native app info unavailable", nil);
  }
}
@end
