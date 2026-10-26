#import "FoundationFreshBootPolicy.h"
#import <Security/Security.h>
#include <sys/stat.h>
#include <fcntl.h>
#include <unistd.h>
#include <errno.h>

static const BOOL FreshEnrollmentEnabled = NO;
static NSString *const FreshAppId = @"org.example.nativebootconsumer";
static void FreshRequire(BOOL ok) {
  if (!ok) @throw [NSException exceptionWithName:@"FreshBootPolicy" reason:@"E_FRESH_BOOT_POLICY" userInfo:nil];
}

static void FreshCheckFilesystem(NSString *nativeBase) {
  // Only the OS-provided container base may resolve its system path aliases.
  char *resolved = realpath(nativeBase.fileSystemRepresentation, NULL);
  FreshRequire(resolved != NULL);
  NSString *base = [NSFileManager.defaultManager stringWithFileSystemRepresentation:resolved length:strlen(resolved)];
  free(resolved);
  FreshRequire(base != nil);
  int fd = open(base.fileSystemRepresentation, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
  FreshRequire(fd >= 0);
  @try {
    struct stat held, current;
    FreshRequire(fstat(fd, &held) == 0 && S_ISDIR(held.st_mode) && held.st_uid == geteuid());
    for (NSString *name in @[@"foundation-session-v2", @"foundation-candidate-keys-v1"]) {
      struct stat entry;
      int result = fstatat(fd, name.fileSystemRepresentation, &entry, AT_SYMLINK_NOFOLLOW);
      FreshRequire(result == -1 && errno == ENOENT);
    }
    NSError *error = nil;
    NSArray *names = [NSFileManager.defaultManager contentsOfDirectoryAtPath:base error:&error];
    FreshRequire(names != nil && error == nil);
    for (NSString *name in names)
      FreshRequire(![name hasPrefix:@"foundation-session"] && ![name hasPrefix:@"foundation-candidate"] && ![name isEqual:@"network-legacy-v3"]);
    FreshRequire(lstat(base.fileSystemRepresentation, &current) == 0 && S_ISDIR(current.st_mode) && current.st_uid == geteuid() && current.st_dev == held.st_dev && current.st_ino == held.st_ino);
  } @finally { close(fd); }
}

static void FreshCheckRows(NSArray *rows, NSString *appId, NSString *accessGroup) {
  FreshRequire([rows isKindOfClass:NSArray.class] && rows.count <= 1);
  NSString *prefix = [@"foundation.native.boot.hmac.v1." stringByAppendingFormat:@"%@.", appId];
  for (id row in rows) {
    FreshRequire([row isKindOfClass:NSDictionary.class]);
    NSString *service = row[(__bridge id)kSecAttrService];
    id sync = row[(__bridge id)kSecAttrSynchronizable];
    FreshRequire([service isKindOfClass:NSString.class] && [service hasPrefix:prefix] && service.length == prefix.length + 64);
    NSString *suffix = [service substringFromIndex:prefix.length];
    FreshRequire([suffix rangeOfString:@"^[a-f0-9]{64}$" options:NSRegularExpressionSearch].location != NSNotFound);
    FreshRequire([row[(__bridge id)kSecAttrAccount] isEqual:@"state"] && [row[(__bridge id)kSecAttrAccessGroup] isEqual:accessGroup]);
    FreshRequire(sync != nil && CFGetTypeID((__bridge CFTypeRef)sync) == CFBooleanGetTypeID() && ![sync boolValue]);
  }
}

@implementation FoundationFreshBootPolicy
+ (void)check {
  FreshRequire(!FreshEnrollmentEnabled && [NSBundle.mainBundle.bundleIdentifier isEqual:FreshAppId]);
  NSString *base = NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, YES).firstObject;
  FreshRequire(base.isAbsolutePath);
  FreshCheckFilesystem(base);
  // This fixture is Simulator-local and signed only with this explicit group.
  // No credentials are requested, and no delete/add/update operation exists.
  NSString *group = [@"LOCALTEST." stringByAppendingString:FreshAppId];
  NSDictionary *query = @{(__bridge id)kSecClass:(__bridge id)kSecClassGenericPassword,
    (__bridge id)kSecAttrSynchronizable:(__bridge id)kSecAttrSynchronizableAny,
    (__bridge id)kSecMatchLimit:(__bridge id)kSecMatchLimitAll,
    (__bridge id)kSecReturnAttributes:@YES};
  CFTypeRef raw = NULL;
  OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &raw);
  id value = CFBridgingRelease(raw);
  if (status == errSecItemNotFound) { FreshRequire(value == nil); return; }
  FreshRequire(status == errSecSuccess);
  FreshCheckRows(value, FreshAppId, group);
}
@end
