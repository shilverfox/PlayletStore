#import "SessionRuntimeHost.h"
#import <FoundationNativeSession/FoundationSessionHostConfiguration.h>
#import <FoundationNativeSession/FoundationSessionNativeServices.h>
#import <FoundationNativeSession/FoundationCandidateEnrollmentGate.h>
#import <FoundationNativeBoot/FoundationBoot.h>
#import <FoundationNativeImage/FoundationImageHostConfiguration.h>
#import <React/RCTBridgeModule.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <sys/file.h>
#include <unistd.h>
static void Require(BOOL ok) {
  if (!ok)
    @throw [NSException exceptionWithName:@"SessionRuntimeHost"
                                   reason:@"Owned empty ModuleStorage required"
                                 userInfo:nil];
}
static NSString *Base(void) {
  return [NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, YES)
      firstObject];
}
static NSString *Directory(NSString *path) {
  struct stat st;
  if (lstat(path.fileSystemRepresentation, &st)) {
    Require(errno == ENOENT);
    Require(mkdir(path.fileSystemRepresentation, 0700) == 0);
  }
  Require(lstat(path.fileSystemRepresentation, &st) == 0 && S_ISDIR(st.st_mode) &&
          !S_ISLNK(st.st_mode) && st.st_uid == getuid());
  return path;
}
static NSString *ModuleRoot(void) {
  return Directory([Directory(Base()) stringByAppendingPathComponent:@"foundation"]);
}
static void EmptyInventory(id registry) {
  NSString *root = ModuleRoot();
  NSError *error = nil;
  NSArray *children = [[NSFileManager defaultManager] contentsOfDirectoryAtPath:root error:&error];
  Require(children && !error);
  for (NSString *child in children) {
    Require([child isEqual:@"locks"]);
    NSString *lockRoot = Directory([root stringByAppendingPathComponent:child]);
    NSArray *locks = [[NSFileManager defaultManager] contentsOfDirectoryAtPath:lockRoot
                                                                         error:&error];
    Require(locks && !error);
    for (NSString *name in locks) {
      Require([name isEqual:@"foundation-modules.lock"]);
      struct stat st;
      Require(lstat([[lockRoot stringByAppendingPathComponent:name] fileSystemRepresentation],
                    &st) == 0 &&
              S_ISREG(st.st_mode) && st.st_uid == getuid());
    }
  }
  if (registry && registry != NSNull.null) {
    Require([registry isKindOfClass:NSDictionary.class]);
    for (NSDictionary *record in registry[@"records"])
      Require([record[@"sessions"] count] == 0);
  }
}
@interface SessionRuntimeModuleStorage : NSObject <FoundationSessionModuleStoragePort>
@end
@implementation SessionRuntimeModuleStorage
- (id)withExclusiveLock:(id (^)(void))work {
  NSString *locks = Directory([ModuleRoot() stringByAppendingPathComponent:@"locks"]);
  NSString *path = [locks stringByAppendingPathComponent:@"foundation-modules.lock"];
  int fd = open(path.fileSystemRepresentation, O_CREAT | O_RDWR | O_NOFOLLOW, 0600);
  Require(fd >= 0);
  @try {
    struct stat a, b;
    Require(fstat(fd, &a) == 0 && lstat(path.fileSystemRepresentation, &b) == 0 &&
            S_ISREG(a.st_mode) && a.st_uid == getuid() && a.st_dev == b.st_dev &&
            a.st_ino == b.st_ino);
    Require(flock(fd, LOCK_EX) == 0);
    @try {
      return work();
    } @finally {
      Require(flock(fd, LOCK_UN) == 0);
    }
  } @finally {
    close(fd);
  }
}
- (void)validateDebugInventory:(id)registry {
  EmptyInventory(registry);
}
@end
@interface SessionRuntimeInstallation : NSObject <FoundationImageVerifiedInstallationProvider>
@end
@implementation SessionRuntimeInstallation
- (NSData *)readExistingInstallationSecret {
  NSString *root = [Base() stringByAppendingPathComponent:@"foundation-session-v2"];
  struct stat a;
  if (lstat(root.fileSystemRepresentation, &a) || !S_ISDIR(a.st_mode) || S_ISLNK(a.st_mode))
    return nil;
  NSString *path = [root stringByAppendingPathComponent:@"installation.secret"];
  int fd = open(path.fileSystemRepresentation, O_RDONLY | O_NOFOLLOW);
  if (fd < 0)
    return nil;
  @try {
    struct stat st;
    if (fstat(fd, &st) || !S_ISREG(st.st_mode) || st.st_size != 32)
      return nil;
    uint8_t bytes[32];
    if (read(fd, bytes, 32) != 32)
      return nil;
    return [NSData dataWithBytes:bytes length:32];
  } @finally {
    close(fd);
  }
}
@end
@implementation SessionRuntimeInitialization
+ (void)configure {
  Require([NSBundle.mainBundle.bundleIdentifier isEqual:@"org.example.sessionruntimeconsumer"]);
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    Require(FoundationImageConfigureHost([[FoundationImageHostConfiguration alloc]
        initWithTransportPolicy:FoundationImageTransportHTTPSOnly
           installationProvider:[SessionRuntimeInstallation new]]));
  });
}
@end
@interface SessionRuntimeHost : NSObject <RCTBridgeModule>
@end
@implementation SessionRuntimeHost
RCT_EXPORT_MODULE(SessionRuntimeHost)
+ (BOOL)requiresMainQueueSetup {
  return NO;
}
// Test-only comparison inside the real native Session HTTP gate. No bearer
// value, secret, Store or key is exposed to the bridge.
RCT_REMAP_METHOD(checkFixtureAuthorization,
                 checkFixtureAuthorization : (NSDictionary *)input resolve : (
                     RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject) {
  @try {
    Require([NSBundle.mainBundle.bundleIdentifier isEqual:@"org.example.sessionruntimeconsumer"]);
    Require(input.count == 3 && [input[@"protocolVersion"] isKindOfClass:NSNumber.class] &&
            CFGetTypeID((__bridge CFTypeRef)input[@"protocolVersion"]) != CFBooleanGetTypeID() &&
            [input[@"protocolVersion"] isEqual:@2]);
    NSDictionary *result = FoundationSessionWithNetworkFence(
        input[@"identity"], input[@"fence"], @"native-session", ^id(NSString *authorization) {
          return @{
            @"matched" : @([authorization isEqual:@"Bearer foundation-auth-restoration-fixture"]),
            @"tokenReturnedToJavaScript" : @NO
          };
        });
    resolve(result);
  } @catch (NSException *exception) {
    reject(@"E_TEST_AUTH_COMPARISON", @"Native fixture comparison unavailable", nil);
  }
}
RCT_REMAP_METHOD(debug, debug : (NSString *)method input : (NSDictionary *)input resolve : (
                            RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject) {
  @try {
    Require([@[ @"prepare", @"begin", @"complete" ] containsObject:method]);
    if ([method isEqual:@"complete"]) {
      SessionRuntimeModuleStorage *port = [SessionRuntimeModuleStorage new];
      id receipt = [port withExclusiveLock:^id {
        NSDictionary *plan = FoundationSessionDebugPlan(input);
        EmptyInventory(plan[@"registry"]);
        Require([plan[@"record"][@"sessions"] count] == 0);
        return FoundationSessionDebugFinish(input, plan);
      }];
      resolve(receipt);
    } else {
      NSString *operation =
          [method isEqual:@"prepare"] ? @"prepareIdentity" : @"beginIdentityCleanup";
      NSDictionary *result =
          FoundationSessionDebugCommand(operation, input, YES, ^id(NSArray *owners) {
            Require(owners.count == 0);
            return NSNull.null;
          });
      resolve(result[@"receipt"]);
    }
  } @catch (NSException *exception) {
    reject(@"E_TEST_HOST", exception.reason, nil);
  }
}
@end
