#import "FoundationModuleLockLeaseV3Internal.h"
#include <sys/stat.h>
#include <sys/file.h>
#include <unistd.h>
@interface FoundationModuleLockEntryV3 : NSObject
@property(nonatomic, copy) NSString *app;
@property(nonatomic, copy) NSString *name;
@property(nonatomic, copy) NSString *path;
@property(nonatomic) int fd;
@property(nonatomic) NSUInteger pins;
@property(nonatomic) BOOL revoked;
@property(nonatomic) BOOL closing;
@property(nonatomic, strong) NSMutableArray *waiters;
@end
@implementation FoundationModuleLockEntryV3
@end
static NSMutableDictionary<NSString *, FoundationModuleLockEntryV3 *> *FMLV3Entries(void) {
  static NSMutableDictionary *d;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    d = [NSMutableDictionary new];
  });
  return d;
}
static void FMLV3Check(BOOL ok, NSString *code) {
  if (!ok)
    @throw [NSException exceptionWithName:@"FoundationModuleLock" reason:code userInfo:nil];
}
static void FMLV3Valid(FoundationModuleLockEntryV3 *e) {
  struct stat descriptor, path;
  FMLV3Check(!e.revoked && fstat(e.fd, &descriptor) == 0 &&
                 lstat(e.path.fileSystemRepresentation, &path) == 0 &&
                 S_ISREG(descriptor.st_mode) && S_ISREG(path.st_mode) &&
                 descriptor.st_dev == path.st_dev && descriptor.st_ino == path.st_ino &&
                 descriptor.st_uid == geteuid() && path.st_nlink == 1,
             @"E_MODULE_LOCK_REVOKED");
}
void FoundationModuleLockRegisterV3(NSString *token, NSString *name, NSString *path, int fd) {
  FoundationModuleLockEntryV3 *e = [FoundationModuleLockEntryV3 new];
  e.app = NSBundle.mainBundle.bundleIdentifier;
  e.name = name;
  e.path = path;
  e.fd = fd;
  e.waiters = [NSMutableArray new];
  FMLV3Valid(e);
  @synchronized(FMLV3Entries()) {
    FMLV3Check(FMLV3Entries()[token] == nil, @"E_MODULE_LOCK_TOKEN");
    FMLV3Entries()[token] = e;
  }
}
static void FMLV3Close(NSString *token, FoundationModuleLockEntryV3 *e) {
  NSException *error = nil;
  if (flock(e.fd, LOCK_UN) != 0)
    error = [NSException exceptionWithName:@"FoundationModuleLock"
                                    reason:@"E_MODULE_LOCK_RELEASE"
                                  userInfo:nil];
  if (close(e.fd) != 0 && !error)
    error = [NSException exceptionWithName:@"FoundationModuleLock"
                                    reason:@"E_MODULE_LOCK_CLOSE"
                                  userInfo:nil];
  NSArray *callbacks;
  @synchronized(FMLV3Entries()) {
    if (FMLV3Entries()[token] == e)
      [FMLV3Entries() removeObjectForKey:token];
    callbacks = [e.waiters copy];
    [e.waiters removeAllObjects];
  }
  for (void (^callback)(NSException *) in callbacks)
    callback(error);
}
id FoundationModuleLockWithLeaseV3(NSString *token, id (^work)(dispatch_block_t)) {
  return FoundationModuleLockWithNamedLeaseV3(token, @"foundation-modules", work);
}
id FoundationModuleLockWithNamedLeaseV3(NSString *token, NSString *expectedName,
                                        id (^work)(dispatch_block_t)) {
  FMLV3Check([expectedName isEqual:@"foundation-modules"] ||
                 [expectedName rangeOfString:@"^rc-[a-f0-9]{60}$" options:NSRegularExpressionSearch]
                         .location == 0,
             @"E_MODULE_LOCK_OWNER");
  __block FoundationModuleLockEntryV3 *entry;
  @synchronized(FMLV3Entries()) {
    entry = FMLV3Entries()[token];
    FMLV3Check(entry && [entry.app isEqual:NSBundle.mainBundle.bundleIdentifier] &&
                   [entry.name isEqual:expectedName],
               @"E_MODULE_LOCK_OWNER");
    FMLV3Valid(entry);
    FMLV3Check(entry.pins == 0, @"E_MODULE_LOCK_BORROW_BUSY");
    entry.pins++;
  }
  __block BOOL active = YES;
  NSThread *thread = NSThread.currentThread;
  dispatch_block_t checkpoint = ^{
    @synchronized(FMLV3Entries()) {
      FMLV3Check(NSThread.currentThread == thread && active, @"E_MODULE_LOCK_BORROW_EXPIRED");
      FMLV3Valid(entry);
    }
  };
  @try {
    checkpoint();
    return work(checkpoint);
  } @finally {
    active = NO;
    BOOL closing = NO;
    @synchronized(FMLV3Entries()) {
      FMLV3Check(entry.pins == 1, @"E_MODULE_LOCK_BORROW");
      entry.pins--;
      if (entry.revoked && !entry.closing) {
        entry.closing = YES;
        closing = YES;
      }
    }
    if (closing)
      FMLV3Close(token, entry);
  }
}
void FoundationModuleLockRevokeV3(NSString *token, void (^completed)(NSException *)) {
  FoundationModuleLockEntryV3 *e;
  BOOL closing = NO;
  @synchronized(FMLV3Entries()) {
    e = FMLV3Entries()[token];
    FMLV3Check(e != nil, @"E_MODULE_LOCK_TOKEN");
    e.revoked = YES;
    if (completed)
      [e.waiters addObject:[completed copy]];
    if (e.pins == 0 && !e.closing) {
      e.closing = YES;
      closing = YES;
    }
  }
  if (closing)
    FMLV3Close(token, e);
}
