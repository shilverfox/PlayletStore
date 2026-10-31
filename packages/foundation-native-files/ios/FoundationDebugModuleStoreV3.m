#import "FoundationDebugModuleStoreV3.h"
#import "FoundationModuleLockLeaseV3.h"
#import <CommonCrypto/CommonDigest.h>
#include <sys/stat.h>
#include <sys/file.h>
#include <fcntl.h>
#include <unistd.h>
#include <errno.h>
#include <pthread.h>
#include <math.h>
static void FDMV3Check(BOOL ok, NSString *code) {
  if (!ok)
    @throw [NSException exceptionWithName:@"FoundationDebugIdentity" reason:code userInfo:nil];
}
static BOOL FDMV3Match(id value, NSString *pattern) {
  if (![value isKindOfClass:NSString.class])
    return NO;
  NSRange r = [value rangeOfString:pattern options:NSRegularExpressionSearch];
  return r.location == 0 && r.length == [value length];
}
static BOOL FDMV3Portable(id value) {
  return FDMV3Match(value, @"^[A-Za-z0-9_][A-Za-z0-9._-]*$") && ![value isEqual:@"."] &&
         ![value isEqual:@".."];
}
static BOOL FDMV3Int(id value) {
  return [value isKindOfClass:NSNumber.class] &&
         CFGetTypeID((__bridge CFTypeRef)value) != CFBooleanGetTypeID() &&
         [value doubleValue] >= 0 && [value doubleValue] <= 9007199254740991.0 &&
         floor([value doubleValue]) == [value doubleValue];
}
static void FDMV3Exact(id value, NSArray *keys) {
  FDMV3Check([value isKindOfClass:NSDictionary.class] &&
                 [[NSSet setWithArray:[value allKeys]] isEqual:[NSSet setWithArray:keys]],
             @"E_INVALID_REQUEST");
}
static inline NSString *FDMV3Path(NSString *root, NSString *relative) {
  struct stat st;
  FDMV3Check(lstat(root.fileSystemRepresentation, &st) == 0 && S_ISDIR(st.st_mode),
             @"E_DEBUG_MIGRATION_REQUIRED");
  FDMV3Check([relative isKindOfClass:NSString.class] && relative.length > 0,
             @"E_DEBUG_MIGRATION_REQUIRED");
  NSString *path = root;
  for (NSString *part in [relative componentsSeparatedByString:@"/"]) {
    FDMV3Check(FDMV3Portable(part), @"E_DEBUG_MIGRATION_REQUIRED");
    path = [path stringByAppendingPathComponent:part];
    if (lstat(path.fileSystemRepresentation, &st) == 0) {
      FDMV3Check(S_ISDIR(st.st_mode) || S_ISREG(st.st_mode), @"E_DEBUG_MIGRATION_REQUIRED");
      NSArray *actual = [NSFileManager.defaultManager
          contentsOfDirectoryAtPath:path.stringByDeletingLastPathComponent
                              error:nil];
      FDMV3Check([actual containsObject:part], @"E_DEBUG_MODULE_FILE_ALIAS");
    } else
      FDMV3Check(errno == ENOENT, @"E_DEBUG_IDENTITY_UNAVAILABLE");
  }
  return path;
}
static inline void FDMV3Tree(NSString *root, NSString *relative) {
  NSString *path = FDMV3Path(root, relative);
  struct stat st;
  if (lstat(path.fileSystemRepresentation, &st) != 0) {
    FDMV3Check(errno == ENOENT, @"E_DEBUG_IDENTITY_UNAVAILABLE");
    return;
  }
  if (S_ISDIR(st.st_mode)) {
    NSError *error = nil;
    NSArray *children = [NSFileManager.defaultManager contentsOfDirectoryAtPath:path error:&error];
    FDMV3Check(children != nil, @"E_DEBUG_IDENTITY_UNAVAILABLE");
    for (NSString *child in children)
      FDMV3Tree(root, [relative stringByAppendingPathComponent:child]);
  }
}
static inline NSArray *FDMV3Children(NSString *root, NSString *relative) {
  NSString *path = FDMV3Path(root, relative);
  struct stat st;
  if (lstat(path.fileSystemRepresentation, &st) != 0) {
    FDMV3Check(errno == ENOENT, @"E_DEBUG_IDENTITY_UNAVAILABLE");
    return @[];
  }
  FDMV3Check(S_ISDIR(st.st_mode), @"E_DEBUG_MIGRATION_REQUIRED");
  NSArray *a = [NSFileManager.defaultManager contentsOfDirectoryAtPath:path error:nil];
  FDMV3Check(a != nil, @"E_DEBUG_IDENTITY_UNAVAILABLE");
  return a;
}
static inline void FDMV3Inventory(NSString *root, id registry) {
  NSMutableSet *namespaces = [NSMutableSet new], *stages = [NSMutableSet new],
               *quarantines = [NSMutableSet new];
  NSMutableDictionary *repairs = [NSMutableDictionary new];
  if (registry && registry != NSNull.null)
    for (NSDictionary *r in registry[@"records"])
      if (![r[@"status"] isEqual:@"completed"])
        for (NSDictionary *s in r[@"sessions"]) {
          [namespaces addObject:s[@"namespace"]];
          [stages addObjectsFromArray:s[@"stages"]];
          for (NSDictionary *repair in s[@"repairs"]) {
            [quarantines addObject:repair[@"quarantine"]];
            repairs[repair[@"journal"]] = repair;
          }
        }
  for (NSString *area in @[ @"installed", @"pointers" ]) {
    NSString *debug = [area stringByAppendingPathComponent:@"debug"];
    for (NSString *session in FDMV3Children(root, debug)) {
      NSString *dir = [debug stringByAppendingPathComponent:session];
      NSArray *modules = FDMV3Children(root, dir);
      FDMV3Check(modules.count > 0, @"E_DEBUG_MIGRATION_REQUIRED");
      for (NSString *module in modules) {
        NSString *namespacePath = [NSString stringWithFormat:@"debug/%@/%@", session, module];
        FDMV3Check([namespaces containsObject:namespacePath], @"E_DEBUG_MIGRATION_REQUIRED");
        FDMV3Tree(root, [area stringByAppendingPathComponent:namespacePath]);
      }
    }
  }
  for (NSString *area in @[ @"staging", @"quarantine" ])
    for (NSString *name in FDMV3Children(root, area)) {
      BOOL debug = [name hasPrefix:[area isEqual:@"staging"] ? @"modules-debug-" : @"debug-"];
      if (!debug)
        continue;
      NSString *relative = [area stringByAppendingPathComponent:name];
      FDMV3Check([[area isEqual:@"staging"] ? stages : quarantines containsObject:relative],
                 @"E_DEBUG_MIGRATION_REQUIRED");
      FDMV3Tree(root, relative);
    }
  for (NSString *name in FDMV3Children(root, @"journals")) {
    NSString *relative = [@"journals" stringByAppendingPathComponent:name];
    FDMV3Tree(root, relative);
    NSString *path = FDMV3Path(root, relative);
    struct stat st;
    FDMV3Check(lstat(path.fileSystemRepresentation, &st) == 0 && S_ISREG(st.st_mode) &&
                   st.st_size <= 1048576,
               @"E_DEBUG_MIGRATION_REQUIRED");
    NSData *data = [NSData dataWithContentsOfFile:path];
    id journal = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
    @try {
      FDMV3Exact(journal, @[ @"schemaVersion", @"stage", @"target", @"quarantine", @"phase" ]);
      FDMV3Check(FDMV3Int(journal[@"schemaVersion"]) && [journal[@"schemaVersion"] isEqual:@1] &&
                     [@[ @"prepared", @"isolated", @"committed" ] containsObject:journal[@"phase"]],
                 @"E_DEBUG_MIGRATION_REQUIRED");
      FDMV3Check([name.pathExtension isEqual:@"json"] && FDMV3Portable(name),
                 @"E_DEBUG_MIGRATION_REQUIRED");
      for (NSString *k in @[ @"stage", @"target", @"quarantine" ])
        FDMV3Path(root, journal[k]);
      FDMV3Check(
          [journal[@"stage"] hasPrefix:@"staging/modules-"] &&
              [journal[@"stage"] componentsSeparatedByString:@"/"].count == 2 &&
              [journal[@"target"] hasPrefix:@"installed/"] &&
              [journal[@"target"] componentsSeparatedByString:@"/"].count >= 3 &&
              FDMV3Match([journal[@"target"] lastPathComponent], @"^[a-f0-9]{64}$") &&
              [journal[@"quarantine"]
                  isEqual:[@"quarantine"
                              stringByAppendingPathComponent:name.stringByDeletingPathExtension]],
          @"E_DEBUG_MIGRATION_REQUIRED");
    } @catch (NSException *e) {
      FDMV3Check(NO, @"E_DEBUG_MIGRATION_REQUIRED");
    }
    BOOL debug = [name hasPrefix:@"debug-"] ||
                 [journal[@"stage"] hasPrefix:@"staging/modules-debug-"] ||
                 ([journal[@"target"] isEqual:@"installed/debug"] ||
                  [journal[@"target"] hasPrefix:@"installed/debug/"]) ||
                 [journal[@"quarantine"] hasPrefix:@"quarantine/debug-"];
    if (debug) {
      NSDictionary *registered = repairs[relative];
      FDMV3Check(registered != nil, @"E_DEBUG_MIGRATION_REQUIRED");
      for (NSString *k in @[ @"stage", @"target", @"quarantine" ])
        FDMV3Check([registered[k] isEqual:journal[k]], @"E_DEBUG_MIGRATION_REQUIRED");
    }
  }
}
static inline void FDMV3SyncParent(NSString *root, NSString *relative) {
  NSString *parent = relative.stringByDeletingLastPathComponent;
  while (parent.length) {
    NSString *path = FDMV3Path(root, parent);
    struct stat st;
    if (lstat(path.fileSystemRepresentation, &st) == 0) {
      FDMV3Check(S_ISDIR(st.st_mode), @"E_DEBUG_MIGRATION_REQUIRED");
      int fd = open(path.fileSystemRepresentation, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
      FDMV3Check(fd >= 0, @"E_DEBUG_IDENTITY_UNAVAILABLE");
      int result = fsync(fd);
      close(fd);
      FDMV3Check(result == 0, @"E_DEBUG_IDENTITY_UNAVAILABLE");
      return;
    }
    parent = parent.stringByDeletingLastPathComponent;
  }
  int fd = open(root.fileSystemRepresentation, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
  FDMV3Check(fd >= 0, @"E_DEBUG_IDENTITY_UNAVAILABLE");
  int result = fsync(fd);
  close(fd);
  FDMV3Check(result == 0, @"E_DEBUG_IDENTITY_UNAVAILABLE");
}
static inline void FDMV3DeletePlan(NSString *root, NSDictionary *plan) {
  FDMV3Check([plan[@"status"] isEqual:@"retiring"], @"E_DEBUG_OWNER");
  NSMutableSet *paths = [NSMutableSet new];
  for (NSDictionary *s in plan[@"record"][@"sessions"]) {
    for (NSString *area in @[ @"installed", @"pointers" ])
      [paths addObject:[area stringByAppendingPathComponent:s[@"namespace"]]];
    [paths addObjectsFromArray:s[@"stages"]];
    for (NSDictionary *r in s[@"repairs"]) {
      [paths addObject:r[@"journal"]];
      [paths addObject:r[@"quarantine"]];
    }
  }
  // Check the complete plan before any deletion. A failing write leaves the durable record retiring.
  for (NSString *p in paths)
    FDMV3Tree(root, p);
  for (NSString *p in paths) {
    NSString *path = FDMV3Path(root, p);
    struct stat st;
    if (lstat(path.fileSystemRepresentation, &st) == 0)
      FDMV3Check([NSFileManager.defaultManager removeItemAtPath:path error:nil],
                 @"E_DEBUG_IDENTITY_UNAVAILABLE");
    else
      FDMV3Check(errno == ENOENT, @"E_DEBUG_IDENTITY_UNAVAILABLE");
    FDMV3SyncParent(root, p);
  }
  // Remove only now-empty grouping parents created by these exact namespaces.
  for (NSDictionary *s in plan[@"record"][@"sessions"])
    for (NSString *area in @[ @"installed", @"pointers" ]) {
      NSString *p =
          [[area stringByAppendingPathComponent:s[@"namespace"]] stringByDeletingLastPathComponent];
      NSString *path = FDMV3Path(root, p);
      if (rmdir(path.fileSystemRepresentation) == 0)
        FDMV3SyncParent(root, p);
      else
        FDMV3Check(errno == ENOENT || errno == ENOTEMPTY, @"E_DEBUG_IDENTITY_UNAVAILABLE");
    }
}
static inline NSString *FDMV3ModuleRoot(void) {
  NSString *root =
      [NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, YES)
              .firstObject stringByAppendingPathComponent:@"foundation"];
  struct stat st;
  if (lstat(root.fileSystemRepresentation, &st) == 0)
    FDMV3Check(S_ISDIR(st.st_mode), @"E_DEBUG_MIGRATION_REQUIRED");
  else {
    FDMV3Check(errno == ENOENT, @"E_DEBUG_IDENTITY_UNAVAILABLE");
    FDMV3Check([NSFileManager.defaultManager createDirectoryAtPath:root
                                       withIntermediateDirectories:YES
                                                        attributes:@{
                                                          NSFilePosixPermissions : @0700
                                                        }
                                                             error:nil],
               @"E_DEBUG_IDENTITY_UNAVAILABLE");
  }
  return root;
}
static inline id FDMV3WithModuleLock(NSString *root, id (^work)(void)) {
  NSString *locks = FDMV3Path(root, @"locks");
  struct stat st;
  if (lstat(locks.fileSystemRepresentation, &st) != 0) {
    FDMV3Check(errno == ENOENT && mkdir(locks.fileSystemRepresentation, 0700) == 0,
               @"E_DEBUG_IDENTITY_UNAVAILABLE");
  } else
    FDMV3Check(S_ISDIR(st.st_mode), @"E_DEBUG_MIGRATION_REQUIRED");
  NSString *path = FDMV3Path(root, @"locks/foundation-modules.lock");
  int fd = open(path.fileSystemRepresentation, O_CREAT | O_RDWR | O_NOFOLLOW, 0600);
  FDMV3Check(fd >= 0, @"E_DEBUG_IDENTITY_UNAVAILABLE");
  @try {
    FDMV3Check(fstat(fd, &st) == 0 && S_ISREG(st.st_mode), @"E_DEBUG_IDENTITY_UNAVAILABLE");
    double end = NSProcessInfo.processInfo.systemUptime + 3;
    while (flock(fd, LOCK_EX | LOCK_NB) != 0) {
      FDMV3Check((errno == EWOULDBLOCK || errno == EAGAIN || errno == EINTR) &&
                     NSProcessInfo.processInfo.systemUptime < end,
                 @"E_DEBUG_IDENTITY_UNAVAILABLE");
      usleep(10000);
    }
    return work();
  } @finally {
    flock(fd, LOCK_UN);
    close(fd);
  }
}
static void FDMV3Sync(NSString *directory) {
  int fd = open(directory.fileSystemRepresentation, O_RDONLY | O_NOFOLLOW | O_CLOEXEC);
  FDMV3Check(fd >= 0, @"E_DEBUG_MODULE_FILE_OWNER");
  @try {
    struct stat st;
    FDMV3Check(fstat(fd, &st) == 0 && S_ISDIR(st.st_mode) && fsync(fd) == 0,
               @"E_DEBUG_MODULE_FILE_OWNER");
  } @finally {
    close(fd);
  }
}
static void FDMV3EnsureDirectory(NSString *root, NSString *relative) {
  NSString *path = root;
  for (NSString *part in [relative componentsSeparatedByString:@"/"]) {
    FDMV3Check(FDMV3Portable(part), @"E_INVALID_REQUEST");
    path = [path stringByAppendingPathComponent:part];
    struct stat st;
    if (lstat(path.fileSystemRepresentation, &st) != 0) {
      FDMV3Check(errno == ENOENT && mkdir(path.fileSystemRepresentation, 0700) == 0,
                 @"E_DEBUG_MODULE_FILE_OWNER");
      FDMV3Sync(path.stringByDeletingLastPathComponent);
    } else
      FDMV3Check(S_ISDIR(st.st_mode), @"E_DEBUG_MODULE_FILE_OWNER");
  }
}
static NSData *FDMV3Read(NSString *path, uint64_t limit, BOOL retain, uint64_t *length,
                         NSString **digest) {
  int fd = open(path.fileSystemRepresentation, O_RDONLY | O_NOFOLLOW | O_CLOEXEC);
  FDMV3Check(fd >= 0, @"E_DEBUG_MODULE_FILE_OWNER");
  @try {
    struct stat a, b;
    FDMV3Check(fstat(fd, &a) == 0 && S_ISREG(a.st_mode) && a.st_uid == getuid() &&
                   a.st_nlink == 1 && a.st_size >= 0 && (uint64_t)a.st_size <= limit,
               @"E_DEBUG_MODULE_FILE_OWNER");
    CC_SHA256_CTX hash;
    CC_SHA256_Init(&hash);
    NSMutableData *bytes = retain ? [NSMutableData new] : nil;
    uint64_t total = 0;
    uint8_t buffer[65536];
    for (;;) {
      ssize_t n = read(fd, buffer, sizeof(buffer));
      if (n < 0 && errno == EINTR)
        continue;
      FDMV3Check(n >= 0, @"E_DEBUG_MODULE_FILE_OWNER");
      if (!n)
        break;
      total += (uint64_t)n;
      FDMV3Check(total <= limit, @"E_DEBUG_MODULE_FILE_OWNER");
      CC_SHA256_Update(&hash, buffer, (CC_LONG)n);
      if (bytes)
        [bytes appendBytes:buffer length:(NSUInteger)n];
    }
    FDMV3Check(fstat(fd, &b) == 0 && a.st_dev == b.st_dev && a.st_ino == b.st_ino &&
                   a.st_size == b.st_size && a.st_mtimespec.tv_sec == b.st_mtimespec.tv_sec &&
                   a.st_mtimespec.tv_nsec == b.st_mtimespec.tv_nsec &&
                   a.st_ctimespec.tv_sec == b.st_ctimespec.tv_sec &&
                   a.st_ctimespec.tv_nsec == b.st_ctimespec.tv_nsec && total == (uint64_t)a.st_size,
               @"E_DEBUG_MODULE_FILE_OWNER");
    uint8_t out[32];
    CC_SHA256_Final(out, &hash);
    NSMutableString *hex = [NSMutableString new];
    for (NSUInteger i = 0; i < 32; i++)
      [hex appendFormat:@"%02x", out[i]];
    if (length)
      *length = total;
    if (digest)
      *digest = hex;
    return bytes;
  } @finally {
    close(fd);
  }
}
@implementation FoundationDebugModuleStoreV3
- (NSData *)readScriptBytes:(NSString *)path {
  NSData *bytes = FDMV3Read(FDMV3Path(FDMV3ModuleRoot(), path), 67108864, YES, NULL, NULL);
  FDMV3Check(bytes.length > 0, @"E_DEBUG_SCRIPT_FORMAT");
  return bytes;
}
- (id)withModuleAccess:(NSString *)token work:(id (^)(dispatch_block_t))work {
  return [self withNamedAccess:token expectedName:@"foundation-modules" work:work];
}
- (id)withNamedAccess:(NSString *)token
         expectedName:(NSString *)expectedName
                 work:(id (^)(dispatch_block_t))work {
  FDMV3Check([expectedName isEqual:@"foundation-modules"] ||
                 FDMV3Match(expectedName, @"^rc-[a-f0-9]{60}$"),
             @"E_MODULE_LOCK_OWNER");
  if (token)
    return FoundationModuleLockWithNamedLeaseV3(token, expectedName, work);
  NSString *root = FDMV3ModuleRoot();
  FDMV3EnsureDirectory(root, @"locks");
  NSString *path = FDMV3Path(root, [NSString stringWithFormat:@"locks/%@.lock", expectedName]);
  int fd = open(path.fileSystemRepresentation, O_RDWR | O_CREAT | O_NOFOLLOW | O_CLOEXEC, 0600);
  FDMV3Check(fd >= 0, @"E_MODULE_LOCK");
  __block BOOL active = YES;
  pthread_t thread = pthread_self();
  @try {
    double deadline = NSProcessInfo.processInfo.systemUptime + 3;
    while (flock(fd, LOCK_EX | LOCK_NB) != 0) {
      FDMV3Check((errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR) &&
                     NSProcessInfo.processInfo.systemUptime < deadline,
                 @"E_MODULE_LOCK");
      usleep(10000);
    }
    dispatch_block_t held = ^{
      FDMV3Check(pthread_equal(thread, pthread_self()), @"E_MODULE_LOCK");
      FDMV3Check(active, @"E_MODULE_LOCK");
      struct stat a, b;
      FDMV3Check(fstat(fd, &a) == 0 && lstat(path.fileSystemRepresentation, &b) == 0 &&
                     S_ISREG(a.st_mode) && S_ISREG(b.st_mode) && a.st_dev == b.st_dev &&
                     a.st_ino == b.st_ino && a.st_uid == getuid() && a.st_nlink == 1,
                 @"E_MODULE_LOCK");
    };
    held();
    id result = work(held);
    held();
    return result;
  } @finally {
    active = NO;
    flock(fd, LOCK_UN);
    close(fd);
  }
}
- (void)validateInventory:(NSDictionary *)registry {
  FDMV3Check([registry[@"records"] isKindOfClass:NSArray.class] &&
                 [registry[@"records"] count] <= 256,
             @"E_DEBUG_CAPACITY");
  for (NSDictionary *r in registry[@"records"]) {
    FDMV3Check([r[@"sessions"] isKindOfClass:NSArray.class] && [r[@"sessions"] count] <= 64,
               @"E_DEBUG_CAPACITY");
    for (NSDictionary *s in r[@"sessions"]) {
      FDMV3Check(
          [s[@"namespace"] isEqual:[NSString stringWithFormat:@"debug/%@/%@", s[@"debugSessionId"],
                                                              s[@"moduleId"]]] &&
              FDMV3Portable(s[@"debugSessionId"]) && FDMV3Portable(s[@"moduleId"]),
          @"E_DEBUG_OWNER");
      for (NSString *stage in s[@"stages"])
        FDMV3Check(FDMV3Match(stage, @"^staging/modules-debug-v2-[A-Za-z0-9][A-Za-z0-9._-]*$"),
                   @"E_DEBUG_OWNER");
      for (NSDictionary *repair in s[@"repairs"]) {
        FDMV3Check(
            [s[@"stages"] containsObject:repair[@"stage"]] &&
                FDMV3Match(repair[@"journal"],
                           @"^journals/debug-v2-[A-Za-z0-9][A-Za-z0-9._-]*\\.json$") &&
                [repair[@"quarantine"]
                    isEqual:[@"quarantine/"
                                stringByAppendingString:[repair[@"journal"] lastPathComponent]
                                                            .stringByDeletingPathExtension]] &&
                FDMV3Match(
                    repair[@"target"],
                    [@"^installed/" stringByAppendingFormat:@"%@/[a-f0-9]{64}$", s[@"namespace"]]),
            @"E_DEBUG_OWNER");
      }
    }
  }
  FDMV3Inventory(FDMV3ModuleRoot(), registry);
}
- (void)cleanupAndVerifyRegistry:(NSDictionary *)registry record:(NSDictionary *)record {
  [self validateInventory:registry];
  NSString *root = FDMV3ModuleRoot();
  FDMV3DeletePlan(root, @{@"status" : @"retiring", @"record" : record});
  NSMutableSet *paths = [NSMutableSet new];
  for (NSDictionary *s in record[@"sessions"]) {
    for (NSString *area in @[ @"installed", @"pointers" ])
      [paths addObject:[area stringByAppendingPathComponent:s[@"namespace"]]];
    [paths addObjectsFromArray:s[@"stages"]];
    for (NSDictionary *r in s[@"repairs"]) {
      for (NSString *key in @[ @"stage", @"target", @"quarantine", @"journal" ])
        [paths addObject:r[key]];
    }
  }
  for (NSString *relative in paths) {
    struct stat st;
    FDMV3Check(lstat(FDMV3Path(root, relative).fileSystemRepresentation, &st) != 0 &&
                   errno == ENOENT,
               @"E_CLEANUP_REQUIRED");
  }
}
- (id)fileOperation:(NSString *)operation input:(NSDictionary *)input {
  return [self fileOperation:operation
                       input:input
               beforePublish:^{
               }];
}
- (id)fileOperation:(NSString *)operation
              input:(NSDictionary *)input
      beforePublish:(dispatch_block_t)beforePublish {
  NSString *root = FDMV3ModuleRoot();
  NSFileManager *fm = NSFileManager.defaultManager;
  if ([operation isEqual:@"moveDirectory"]) {
    NSString *source = FDMV3Path(root, input[@"source"]),
             *target = FDMV3Path(root, input[@"target"]);
    struct stat st;
    FDMV3Check(lstat(source.fileSystemRepresentation, &st) == 0 && S_ISDIR(st.st_mode),
               @"E_DEBUG_MODULE_FILE_OWNER");
    FDMV3EnsureDirectory(root, [input[@"target"] stringByDeletingLastPathComponent]);
    beforePublish();
    FDMV3Check(lstat(target.fileSystemRepresentation, &st) != 0 && errno == ENOENT &&
                   rename(source.fileSystemRepresentation, target.fileSystemRepresentation) == 0,
               @"E_DEBUG_MODULE_FILE_OWNER");
    FDMV3Sync(source.stringByDeletingLastPathComponent);
    FDMV3Sync(target.stringByDeletingLastPathComponent);
    return NSNull.null;
  }
  NSString *relative = input[@"path"], *path = FDMV3Path(root, relative);
  if ([operation isEqual:@"listChildren"]) {
    NSArray *children = FDMV3Children(root, relative);
    FDMV3Check(children.count <= 10000, @"E_DEBUG_CAPACITY");
    NSMutableArray *out = [NSMutableArray new];
    for (NSString *name in children) {
      struct stat st;
      NSString *p = FDMV3Path(root, [relative stringByAppendingPathComponent:name]);
      FDMV3Check(lstat(p.fileSystemRepresentation, &st) == 0, @"E_DEBUG_MODULE_FILE_OWNER");
      [out addObject:@{@"name" : name, @"isDirectory" : @(S_ISDIR(st.st_mode))}];
    }
    return out;
  }
  if ([operation isEqual:@"mkdir"] || [operation isEqual:@"mkdirExclusive"]) {
    beforePublish();
    if ([operation isEqual:@"mkdirExclusive"]) {
      FDMV3EnsureDirectory(root, relative.stringByDeletingLastPathComponent);
      FDMV3Check(mkdir(path.fileSystemRepresentation, 0700) == 0, @"E_RELEASE_STAGE_EXISTS");
      FDMV3Sync(path.stringByDeletingLastPathComponent);
    } else
      FDMV3EnsureDirectory(root, relative);
    return NSNull.null;
  }
  if ([operation isEqual:@"removeTree"]) {
    FDMV3Tree(root, relative);
    struct stat st;
    if (lstat(path.fileSystemRepresentation, &st) == 0) {
      beforePublish();
      FDMV3Check([fm removeItemAtPath:path error:nil], @"E_DEBUG_MODULE_FILE_OWNER");
    } else
      FDMV3Check(errno == ENOENT, @"E_DEBUG_MODULE_FILE_OWNER");
    FDMV3SyncParent(root, relative);
    return NSNull.null;
  }
  if ([operation isEqual:@"fileUrl"])
    return [NSURL fileURLWithPath:path].absoluteString;
  if ([operation isEqual:@"readText"]) {
    struct stat st;
    if (lstat(path.fileSystemRepresentation, &st) != 0) {
      FDMV3Check(errno == ENOENT, @"E_DEBUG_MODULE_FILE_OWNER");
      return NSNull.null;
    }
    NSData *b = FDMV3Read(path, 1048576, YES, NULL, NULL);
    NSString *text = [[NSString alloc] initWithData:b encoding:NSUTF8StringEncoding];
    FDMV3Check(text != nil, @"E_DEBUG_MODULE_FILE_OWNER");
    return text;
  }
  if ([operation isEqual:@"inspectFile"]) {
    uint64_t length;
    NSString *sha;
    FDMV3Read(path, 536870912, NO, &length, &sha);
    return @{@"size" : @(length), @"sha256" : sha};
  }
  if ([operation isEqual:@"writeTextAtomic"]) {
    NSData *bytes = [input[@"text"] dataUsingEncoding:NSUTF8StringEncoding];
    FDMV3Check(bytes && bytes.length <= 1048576, @"E_INVALID_REQUEST");
    FDMV3EnsureDirectory(root, relative.stringByDeletingLastPathComponent);
    NSString *temp = [path.stringByDeletingLastPathComponent
        stringByAppendingPathComponent:[@"write-debug3-"
                                           stringByAppendingString:NSUUID.UUID.UUIDString]];
    int fd = open(temp.fileSystemRepresentation,
                  O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW | O_CLOEXEC, 0600);
    FDMV3Check(fd >= 0, @"E_DEBUG_MODULE_FILE_OWNER");
    @try {
      const uint8_t *p = (const uint8_t *)bytes.bytes;
      NSUInteger left = bytes.length;
      while (left) {
        ssize_t n = write(fd, p, left);
        if (n < 0 && errno == EINTR)
          continue;
        FDMV3Check(n > 0, @"E_DEBUG_MODULE_FILE_OWNER");
        p += n;
        left -= n;
      }
      FDMV3Check(fsync(fd) == 0, @"E_DEBUG_MODULE_FILE_OWNER");
      FDMV3Path(root, relative);
      beforePublish();
      FDMV3Check(rename(temp.fileSystemRepresentation, path.fileSystemRepresentation) == 0,
                 @"E_DEBUG_MODULE_FILE_OWNER");
      FDMV3Sync(path.stringByDeletingLastPathComponent);
    } @finally {
      close(fd);
      unlink(temp.fileSystemRepresentation);
    }
    return NSNull.null;
  }
  FDMV3Check(NO, @"E_INVALID_REQUEST");
  return nil;
}
- (id)copyIntoStage:(NSString *)stage
       relativePath:(NSString *)relative
              input:(NSInputStream *)input
               size:(uint64_t)size
             sha256:(NSString *)sha256
         assertHeld:(dispatch_block_t)held
            publish:(id (^)(dispatch_block_t))publish {
  NSString *root = FDMV3ModuleRoot(), *stagePath = FDMV3Path(root, stage);
  struct stat stageStat;
  FDMV3Check(lstat(stagePath.fileSystemRepresentation, &stageStat) == 0 &&
                 S_ISDIR(stageStat.st_mode) && size <= 536870912 &&
                 FDMV3Match(sha256, @"^[a-f0-9]{64}$"),
             @"E_DEBUG_MODULE_FILE_OWNER");
  NSString *targetRelative = [stage stringByAppendingPathComponent:relative],
           *target = FDMV3Path(root, targetRelative);
  FDMV3EnsureDirectory(root, targetRelative.stringByDeletingLastPathComponent);
  NSString *temp = [stagePath
      stringByAppendingPathComponent:[@"incoming-debug3-"
                                         stringByAppendingString:NSUUID.UUID.UUIDString]];
  int fd = open(temp.fileSystemRepresentation, O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW | O_CLOEXEC,
                0600);
  FDMV3Check(fd >= 0, @"E_DEBUG_MODULE_FILE_OWNER");
  struct stat owned;
  FDMV3Check(fstat(fd, &owned) == 0, @"E_DEBUG_MODULE_FILE_OWNER");
  __block BOOL linked = NO, committed = NO, active = YES;
  pthread_t thread = pthread_self();
  @try {
    uint64_t total = 0;
    CC_SHA256_CTX hash;
    CC_SHA256_Init(&hash);
    uint8_t buffer[65536];
    for (;;) {
      held();
      NSInteger n = [input read:buffer maxLength:sizeof(buffer)];
      FDMV3Check(n >= 0, @"E_NETWORK_TRANSFER_REVOKED");
      if (!n)
        break;
      total += (uint64_t)n;
      FDMV3Check(total <= size, @"E_ARTIFACT_SIZE");
      CC_SHA256_Update(&hash, buffer, (CC_LONG)n);
      NSUInteger offset = 0;
      while (offset < (NSUInteger)n) {
        ssize_t w = write(fd, buffer + offset, (NSUInteger)n - offset);
        if (w < 0 && errno == EINTR)
          continue;
        FDMV3Check(w > 0, @"E_DEBUG_MODULE_FILE_OWNER");
        offset += w;
      }
    }
    uint8_t digest[32];
    CC_SHA256_Final(digest, &hash);
    NSMutableString *actual = [NSMutableString new];
    for (NSUInteger i = 0; i < 32; i++)
      [actual appendFormat:@"%02x", digest[i]];
    FDMV3Check(total == size && [actual isEqual:sha256] && fsync(fd) == 0, @"E_ARTIFACT_INTEGRITY");
    held();
    id result = publish(^{
      FDMV3Check(pthread_equal(thread, pthread_self()), @"E_MODULE_LOCK");
      FDMV3Check(active && !linked, @"E_DEBUG_MODULE_FILE_OWNER");
      held();
      FDMV3Path(root, targetRelative);
      FDMV3Check(link(temp.fileSystemRepresentation, target.fileSystemRepresentation) == 0,
                 @"E_DEBUG_MODULE_FILE_OWNER");
      linked = YES;
      FDMV3Sync(target.stringByDeletingLastPathComponent);
      held();
    });
    FDMV3Check(linked, @"E_DEBUG_MODULE_FILE_OWNER");
    committed = YES;
    return result;
  } @finally {
    active = NO;
    close(fd);
    if (linked && !committed) {
      struct stat st;
      if (lstat(target.fileSystemRepresentation, &st) == 0 && st.st_dev == owned.st_dev &&
          st.st_ino == owned.st_ino) {
        FDMV3Check(unlink(target.fileSystemRepresentation) == 0, @"E_DEBUG_MODULE_FILE_OWNER");
        FDMV3Sync(target.stringByDeletingLastPathComponent);
      }
    }
    unlink(temp.fileSystemRepresentation);
    FDMV3Sync(stagePath);
  }
}
@end
