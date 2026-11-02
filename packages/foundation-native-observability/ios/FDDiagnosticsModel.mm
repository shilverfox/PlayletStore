#import "FDDiagnosticsModel.h"
#import <CommonCrypto/CommonDigest.h>
#import <TargetConditionals.h>
#include <cmath>
#import <dirent.h>
#import <fcntl.h>
#import <sys/file.h>
#import <sys/stat.h>
#import <unistd.h>

static constexpr NSUInteger FDStateLimit = 524288, FDReportLimit = 15360;
static BOOL FDFail(NSError **error) {
  if (error)
    *error = [NSError errorWithDomain:@"FoundationDiagnostics"
                                 code:1
                             userInfo:nil];
  return NO;
}
NSString *FDJSON(id value) {
  NSData *data = [NSJSONSerialization dataWithJSONObject:value
                                                 options:NSJSONWritingSortedKeys
                                                   error:nil];
  return data ? [[NSString alloc] initWithData:data
                                      encoding:NSUTF8StringEncoding]
              : nil;
}
static BOOL FDMatch(id value, NSString *pattern, NSUInteger max) {
  return [value isKindOfClass:NSString.class] && [value length] &&
         [value length] <= max &&
         [(NSString *)value rangeOfString:pattern
                                  options:NSRegularExpressionSearch]
                 .location != NSNotFound;
}
BOOL FDIdentifier(id value) {
  return FDMatch(value, @"^[A-Za-z0-9][A-Za-z0-9_.:@/-]*$", 200) &&
         [value rangeOfString:@"://"].location == NSNotFound;
}
NSString *FDUUID(id value) {
  if (!FDMatch(value,
               @"^([a-fA-F0-9]{32}|[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-"
               @"9]{12})$",
               36))
    return nil;
  return [[value stringByReplacingOccurrencesOfString:@"-"
                                           withString:@""] lowercaseString];
}
static BOOL FDExact(id object, NSArray *keys) {
  return
      [object isKindOfClass:NSDictionary.class] &&
      [[NSSet setWithArray:[object allKeys]] isEqual:[NSSet setWithArray:keys]];
}
static BOOL FDInteger(id value, uint64_t max) {
  if (![value isKindOfClass:NSNumber.class] ||
      CFGetTypeID((__bridge CFTypeRef)value) == CFBooleanGetTypeID())
    return NO;
  double d = [value doubleValue];
  return std::isfinite(d) && d >= 0 && d <= (double)max && floor(d) == d;
}
static BOOL FDContext(id v) {
  if (!FDExact(v, @[
        @"appId", @"hostVersion", @"runtimeId", @"releaseId", @"buildId"
      ]))
    return NO;
  for (id x in [v allValues])
    if (!FDIdentifier(x))
      return NO;
  return YES;
}
static BOOL FDImage(id v) {
  return FDExact(v, @[ @"assetId", @"arch", @"nativeBuildId" ]) &&
         FDMatch(v[@"assetId"], @"^[A-Za-z0-9_][A-Za-z0-9_.+-]*$", 200) &&
         [@[ @"arm64", @"arm64e", @"arm", @"x86_64", @"x86" ]
             containsObject:v[@"arch"]] &&
         FDUUID(v[@"nativeBuildId"]);
}
static BOOL FDAssociation(id v) {
  if (!FDExact(v,
               @[ @"context", @"version", @"build", @"mainUUID", @"images" ]) ||
      !FDContext(v[@"context"]) || !FDIdentifier(v[@"version"]) ||
      !FDIdentifier(v[@"build"]) ||
      ![v[@"mainUUID"] isEqual:FDUUID(v[@"mainUUID"])] ||
      ![v[@"images"] isKindOfClass:NSDictionary.class] ||
      [v[@"images"] count] > 64 || !v[@"images"][v[@"mainUUID"]])
    return NO;
  for (NSString *uuid in v[@"images"])
    if (![uuid isEqual:FDUUID(uuid)] || !FDImage(v[@"images"][uuid]) ||
        ![v[@"images"][uuid][@"nativeBuildId"] isEqual:uuid])
      return NO;
  return YES;
}
static BOOL FDFrame(id f) {
  return FDExact(
             f,
             @[ @"assetId", @"arch", @"nativeBuildId", @"relativeAddress" ]) &&
         FDImage(@{
           @"assetId" : f[@"assetId"],
           @"arch" : f[@"arch"],
           @"nativeBuildId" : f[@"nativeBuildId"]
         }) &&
         FDMatch(f[@"relativeAddress"], @"^[a-f0-9]{1,16}$", 16);
}
static BOOL FDReport(id r) {
  if (!FDExact(r, @[ @"context", @"diagnostic" ]) || !FDContext(r[@"context"]))
    return NO;
  NSDictionary *d = r[@"diagnostic"];
  NSSet *required = [NSSet setWithArray:@[
    @"kind", @"platform", @"moduleId", @"buildId", @"reportId", @"source",
    @"frames", @"capturedAt"
  ]];
  NSMutableSet *allowed = [required mutableCopy];
  [allowed addObjectsFromArray:@[
    @"framesUnavailable", @"durationMs", @"exceptionType"
  ]];
  if (![d isKindOfClass:NSDictionary.class] ||
      ![required isSubsetOfSet:[NSSet setWithArray:d.allKeys]] ||
      ![[NSSet setWithArray:d.allKeys] isSubsetOfSet:allowed] ||
      ![d[@"platform"] isEqual:@"ios"] ||
      ![@[ @"native-crash", @"app-hang" ] containsObject:d[@"kind"]] ||
      ![@[ @"ios-metrickit", @"ios-plcrashreporter" ]
          containsObject:d[@"source"]] ||
      ![d[@"moduleId"] isEqual:@"host"] ||
      ![d[@"buildId"] isEqual:r[@"context"][@"buildId"]] ||
      !FDIdentifier(d[@"reportId"]) ||
      !FDInteger(d[@"capturedAt"], 9007199254740991ULL) ||
      ![d[@"frames"] isKindOfClass:NSArray.class] || [d[@"frames"] count] > 32)
    return NO;
  for (id f in d[@"frames"])
    if (!FDFrame(f))
      return NO;
  if (![d[@"frames"] count] &&
      ![d[@"framesUnavailable"] isEqual:@"os-no-stack"])
    return NO;
  if (d[@"framesUnavailable"] &&
      ![d[@"framesUnavailable"] isEqual:@"os-no-stack"])
    return NO;
  if (d[@"durationMs"] && !FDInteger(d[@"durationMs"], 86400000))
    return NO;
  if (d[@"exceptionType"] &&
      !FDMatch(d[@"exceptionType"], @"^[A-Za-z_$][A-Za-z0-9_.$]*$", 200))
    return NO;
  return [[FDJSON(r) dataUsingEncoding:NSUTF8StringEncoding] length] <=
         FDReportLimit;
}
static NSMutableDictionary *FDEmpty(void) {
  return [@{
    @"schemaVersion" : @1,
    @"epoch" : @0,
    @"clearedThrough" : @0,
    @"history" : @[],
    @"reports" : @[],
    @"seen" : @[],
    @"rejectedCount" : @0
  } mutableCopy];
}
static BOOL FDState(id s) {
  if (!FDExact(s,
               @[
                 @"schemaVersion", @"epoch", @"clearedThrough", @"history",
                 @"reports", @"seen", @"rejectedCount"
               ]) ||
      !FDInteger(s[@"schemaVersion"], 1) ||
      [s[@"schemaVersion"] unsignedIntegerValue] != 1 ||
      !FDInteger(s[@"epoch"], 9007199254740990ULL) ||
      !FDInteger(s[@"clearedThrough"], 9007199254740991ULL) ||
      !FDInteger(s[@"rejectedCount"], 9007199254740991ULL))
    return NO;
  for (NSString *k in @[ @"history", @"reports", @"seen" ])
    if (![s[k] isKindOfClass:NSArray.class])
      return NO;
  if ([s[@"history"] count] > 16 || [s[@"reports"] count] > 32 ||
      [s[@"seen"] count] > 256)
    return NO;
  for (id a in s[@"history"])
    if (!FDAssociation(a))
      return NO;
  NSMutableSet *ids = [NSMutableSet new];
  for (id r in s[@"reports"]) {
    if (!FDReport(r) || [ids containsObject:r[@"diagnostic"][@"reportId"]])
      return NO;
    [ids addObject:r[@"diagnostic"][@"reportId"]];
  }
  for (id x in s[@"seen"])
    if (!FDIdentifier(x))
      return NO;
  return YES;
}
@implementation FDDiagnosticsStore {
  int _directoryFD;
  int _lockFD;
  BOOL _closed;
}
- (instancetype)initWithDirectory:(NSURL *)directory error:(NSError **)error {
  if (!(self = [super init]))
    return nil;
  _directoryFD = _lockFD = -1;
  if (!directory.isFileURL ||
      ![NSFileManager.defaultManager
                 createDirectoryAtURL:directory
          withIntermediateDirectories:YES
                           attributes:@{NSFilePosixPermissions : @0700}
                                error:error])
    return nil;
  struct stat st;
  if (lstat(directory.fileSystemRepresentation, &st) || !S_ISDIR(st.st_mode) ||
      st.st_uid != geteuid() || (st.st_mode & 0777) != 0700) {
    FDFail(error);
    return nil;
  }
  _directoryFD = open(directory.fileSystemRepresentation,
                      O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
  if (_directoryFD < 0) {
    FDFail(error);
    return nil;
  }
  _lockFD = openat(_directoryFD, "queue.lock",
                   O_CREAT | O_RDWR | O_NOFOLLOW | O_CLOEXEC, 0600);
  if (_lockFD < 0 || fstat(_lockFD, &st) || !S_ISREG(st.st_mode) ||
      st.st_uid != geteuid() || st.st_nlink != 1 ||
      (st.st_mode & 0777) != 0600 || flock(_lockFD, LOCK_EX | LOCK_NB)) {
    [self close];
    FDFail(error);
    return nil;
  }
  [directory setResourceValue:@YES
                       forKey:NSURLIsExcludedFromBackupKey
                        error:nil];
#if TARGET_OS_IPHONE
  if (![NSFileManager.defaultManager setAttributes:@{
        NSFileProtectionKey :
            NSFileProtectionCompleteUntilFirstUserAuthentication
      }
                                      ofItemAtPath:directory.path
                                             error:error]) {
    [self close];
    return nil;
  }
#endif
  // Recover only our own regular, private atomic-write remnants while holding
  // the lifetime lock.
  DIR *entries = fdopendir(dup(_directoryFD));
  if (!entries) {
    [self close];
    FDFail(error);
    return nil;
  }
  struct dirent *entry;
  BOOL cleaned = YES;
  while ((entry = readdir(entries))) {
    NSString *name = [NSString stringWithUTF8String:entry->d_name];
    if (!FDMatch(name, @"^\\.queue-[A-Fa-f0-9-]{36}\\.tmp$", 47))
      continue;
    struct stat temporary;
    if (fstatat(_directoryFD, entry->d_name, &temporary, AT_SYMLINK_NOFOLLOW) ||
        !S_ISREG(temporary.st_mode) || temporary.st_uid != geteuid() ||
        temporary.st_nlink != 1 || (temporary.st_mode & 0777) != 0600 ||
        unlinkat(_directoryFD, entry->d_name, 0)) {
      cleaned = NO;
      break;
    }
  }
  closedir(entries);
  if (!cleaned || fsync(_directoryFD)) {
    [self close];
    FDFail(error);
    return nil;
  }
  @try {
    [self load];
  } @catch (...) {
    [self close];
    FDFail(error);
    return nil;
  }
  return self;
}
- (void)close {
  if (_lockFD >= 0) {
    flock(_lockFD, LOCK_UN);
    close(_lockFD);
    _lockFD = -1;
  }
  if (_directoryFD >= 0) {
    close(_directoryFD);
    _directoryFD = -1;
  }
  _closed = YES;
}
- (void)dealloc {
  [self close];
}
- (NSMutableDictionary *)load {
  if (_closed)
    @throw [NSException exceptionWithName:@"FoundationDiagnostics"
                                   reason:@"storage-unavailable"
                                 userInfo:nil];
  int fd =
      openat(_directoryFD, "queue.json", O_RDONLY | O_NOFOLLOW | O_CLOEXEC);
  if (fd < 0) {
    if (errno == ENOENT)
      return FDEmpty();
    @throw [NSException exceptionWithName:@"FoundationDiagnostics"
                                   reason:@"storage-unavailable"
                                 userInfo:nil];
  }
  struct stat st;
  BOOL valid = !fstat(fd, &st) && S_ISREG(st.st_mode) &&
               st.st_uid == geteuid() && st.st_nlink == 1 &&
               (st.st_mode & 0777) == 0600 && st.st_size > 0 &&
               st.st_size <= FDStateLimit;
  NSMutableData *data = [NSMutableData new];
  uint8_t buffer[4096];
  ssize_t n;
  if (valid) {
    while ((n = read(fd, buffer, sizeof(buffer))) > 0) {
      [data appendBytes:buffer length:(NSUInteger)n];
      if (data.length > FDStateLimit) {
        valid = NO;
        break;
      }
    }
    if (n < 0)
      valid = NO;
  }
  close(fd);
  id state = valid ? [NSJSONSerialization
                         JSONObjectWithData:data
                                    options:NSJSONReadingMutableContainers
                                      error:nil]
                   : nil;
  if (!FDState(state))
    @throw [NSException exceptionWithName:@"FoundationDiagnostics"
                                   reason:@"storage-unavailable"
                                 userInfo:nil];
  return state;
}
- (BOOL)save:(NSDictionary *)state error:(NSError **)error {
  NSData *data = [FDJSON(state) dataUsingEncoding:NSUTF8StringEncoding];
  if (!FDState(state) || !data || data.length > FDStateLimit || _closed)
    return FDFail(error);
  NSString *name =
      [NSString stringWithFormat:@".queue-%@.tmp", NSUUID.UUID.UUIDString];
  int fd = openat(_directoryFD, name.UTF8String,
                  O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW | O_CLOEXEC, 0600);
  if (fd < 0)
    return FDFail(error);
  const uint8_t *p = (const uint8_t *)data.bytes;
  NSUInteger left = data.length;
  BOOL ok = YES;
  while (left) {
    ssize_t n = write(fd, p, left);
    if (n < 0 && errno == EINTR)
      continue;
    if (n <= 0) {
      ok = NO;
      break;
    }
    p += n;
    left -= (NSUInteger)n;
  }
  if (ok && fsync(fd))
    ok = NO;
  if (close(fd))
    ok = NO;
  if (ok && renameat(_directoryFD, name.UTF8String, _directoryFD, "queue.json"))
    ok = NO;
  if (ok && fsync(_directoryFD))
    ok = NO;
  if (!ok) {
    unlinkat(_directoryFD, name.UTF8String, 0);
    return FDFail(error);
  }
  return YES;
}
- (NSUInteger)epoch {
  return [[self load][@"epoch"] unsignedIntegerValue];
}
- (uint64_t)clearedThrough {
  return [[self load][@"clearedThrough"] unsignedLongLongValue];
}
- (NSUInteger)rejectedCount {
  return [[self load][@"rejectedCount"] unsignedIntegerValue];
}
- (BOOL)registerAssociation:(NSDictionary *)association
                      error:(NSError **)error {
  if (!FDAssociation(association))
    return FDFail(error);
  NSMutableDictionary *s = [self load];
  NSMutableArray *h = [s[@"history"] mutableCopy];
  NSUInteger same = [h indexOfObjectPassingTest:^BOOL(
                           NSDictionary *prior, NSUInteger index, BOOL *stop) {
    return [prior[@"context"] isEqual:association[@"context"]] &&
           [prior[@"version"] isEqual:association[@"version"]] &&
           [prior[@"build"] isEqual:association[@"build"]] &&
           [prior[@"mainUUID"] isEqual:association[@"mainUUID"]];
  }];
  if (same != NSNotFound) {
    NSMutableDictionary *merged = [h[same][@"images"] mutableCopy];
    for (NSString *uuid in association[@"images"]) {
      if (merged[uuid] && ![merged[uuid] isEqual:association[@"images"][uuid]])
        return FDFail(error);
      if (merged.count < 64 || merged[uuid])
        merged[uuid] = association[@"images"][uuid];
    }
    NSMutableDictionary *updated = [association mutableCopy];
    updated[@"images"] = merged;
    [h removeObjectAtIndex:same];
    [h addObject:updated];
  } else
    [h addObject:association];
  while (h.count > 16)
    [h removeObjectAtIndex:0];
  s[@"history"] = h;
  while ([FDJSON(s) dataUsingEncoding:NSUTF8StringEncoding].length >
             FDStateLimit &&
         h.count > 1) {
    [h removeObjectAtIndex:0];
    s[@"history"] = h;
  }
  return [self save:s error:error];
}
- (NSDictionary *)associationForVersion:(NSString *)version
                                  build:(NSString *)build
                                  uuids:(NSSet<NSString *> *)uuids {
  NSMutableArray *matches = [NSMutableArray new];
  for (NSDictionary *a in [self load][@"history"])
    if ([a[@"version"] isEqual:version] && [a[@"build"] isEqual:build] &&
        [uuids containsObject:a[@"mainUUID"]])
      [matches addObject:a];
  return matches.count == 1 ? matches.firstObject : nil;
}
- (BOOL)acceptFrames:(NSArray *)frames
         association:(NSDictionary *)association
              source:(NSString *)source
                kind:(NSString *)kind
          capturedAt:(uint64_t)at
       expectedEpoch:(NSUInteger)epoch
               error:(NSError **)error {
  return [self enqueueFrames:frames
                 association:association
                      source:source
                        kind:kind
                  capturedAt:at
                    duration:nil
                   exception:nil
               expectedEpoch:epoch
                       error:error];
}
- (BOOL)enqueueFrames:(NSArray *)frames
          association:(NSDictionary *)association
               source:(NSString *)source
                 kind:(NSString *)kind
           capturedAt:(uint64_t)at
             duration:(NSNumber *)duration
            exception:(NSString *)exception
        expectedEpoch:(NSUInteger)epoch
                error:(NSError **)error {
  NSMutableDictionary *s = [self load];
  if ([s[@"epoch"] unsignedIntegerValue] != epoch ||
      at <= [s[@"clearedThrough"] unsignedLongLongValue])
    return NO;
  if (!association || ![s[@"history"] containsObject:association]) {
    s[@"rejectedCount"] = @([s[@"rejectedCount"] unsignedLongLongValue] + 1);
    [self save:s error:error];
    return NO;
  }
  NSMutableArray *safe = [NSMutableArray new];
  for (id f in frames)
    if (FDFrame(f) && safe.count < 32)
      [safe addObject:f];
  NSMutableDictionary *d = [@{
    @"kind" : kind,
    @"platform" : @"ios",
    @"moduleId" : @"host",
    @"buildId" : association[@"context"][@"buildId"],
    @"source" : source,
    @"frames" : safe,
    @"capturedAt" : @(at)
  } mutableCopy];
  if (!safe.count)
    d[@"framesUnavailable"] = @"os-no-stack";
  if (duration) {
    if (!FDInteger(duration, 86400000))
      return FDFail(error);
    d[@"durationMs"] = duration;
  }
  if (exception) {
    if (!FDMatch(exception, @"^[A-Za-z_$][A-Za-z0-9_.$]*$", 200))
      return FDFail(error);
    d[@"exceptionType"] = exception;
  }
  NSData *identity =
      [FDJSON(@{@"context" : association[@"context"], @"diagnostic" : d})
          dataUsingEncoding:NSUTF8StringEncoding];
  unsigned char hash[CC_SHA256_DIGEST_LENGTH];
  CC_SHA256(identity.bytes, (CC_LONG)identity.length, hash);
  NSMutableString *hex = [NSMutableString new];
  for (NSUInteger i = 0; i < sizeof(hash); i++)
    [hex appendFormat:@"%02x", hash[i]];
  d[@"reportId"] = [@"ios-" stringByAppendingString:hex];
  NSDictionary *report =
      @{@"context" : association[@"context"], @"diagnostic" : d};
  // Bound the complete transport report, not only the stack array.
  while ([FDJSON(report) dataUsingEncoding:NSUTF8StringEncoding].length >
             FDReportLimit &&
         safe.count) {
    [safe removeLastObject];
    if (!safe.count)
      d[@"framesUnavailable"] = @"os-no-stack";
  }
  if (!FDReport(report))
    return FDFail(error);
  NSMutableArray *seen = [s[@"seen"] mutableCopy];
  if ([seen containsObject:d[@"reportId"]])
    return NO;
  [seen addObject:d[@"reportId"]];
  while (seen.count > 256)
    [seen removeObjectAtIndex:0];
  s[@"seen"] = seen;
  NSMutableArray *reports = [s[@"reports"] mutableCopy];
  [reports addObject:report];
  while (reports.count > 32)
    [reports removeObjectAtIndex:0];
  s[@"reports"] = reports;
  while ([FDJSON(s) dataUsingEncoding:NSUTF8StringEncoding].length >
             FDStateLimit &&
         reports.count > 1) {
    [reports removeObjectAtIndex:0];
    s[@"reports"] = reports;
  }
  if ([FDJSON(s) dataUsingEncoding:NSUTF8StringEncoding].length > FDStateLimit)
    return FDFail(error);
  return [self save:s error:error];
}
- (NSString *)pending:(NSUInteger)limit {
  if (limit < 1 || limit > 32)
    @throw [NSException exceptionWithName:@"FoundationDiagnostics"
                                   reason:@"invalid-request"
                                 userInfo:nil];
  NSArray *reports = [self load][@"reports"];
  return FDJSON(@{
    @"protocolVersion" : @1,
    @"reports" :
        [reports subarrayWithRange:NSMakeRange(0, MIN(limit, reports.count))]
  });
}
- (BOOL)acknowledge:(NSString *)reportId error:(NSError **)error {
  if (!FDIdentifier(reportId))
    return FDFail(error);
  NSMutableDictionary *s = [self load];
  NSMutableArray *reports = [s[@"reports"] mutableCopy];
  NSUInteger index = [reports indexOfObjectPassingTest:^BOOL(
                                  NSDictionary *r, NSUInteger i, BOOL *stop) {
    return [r[@"diagnostic"][@"reportId"] isEqual:reportId];
  }];
  if (index == NSNotFound)
    return NO;
  [reports removeObjectAtIndex:index];
  s[@"reports"] = reports;
  return [self save:s error:error];
}
- (NSUInteger)clear:(uint64_t)now error:(NSError **)error {
  NSMutableDictionary *old = [self load], *s = FDEmpty();
  NSUInteger count = [old[@"reports"] count];
  s[@"epoch"] = @([old[@"epoch"] unsignedLongLongValue] + 1);
  s[@"clearedThrough"] =
      @(MAX(now, [old[@"clearedThrough"] unsignedLongLongValue]));
  if (![self save:s error:error])
    return NSNotFound;
  return count;
}
- (BOOL)acceptTree:(NSData *)tree
              kind:(NSString *)kind
           version:(NSString *)version
             build:(NSString *)build
        capturedAt:(uint64_t)at
          duration:(NSNumber *)duration
         exception:(NSString *)exception
     expectedEpoch:(NSUInteger)epoch
             error:(NSError **)error {
  if (tree.length > 1048576)
    return FDFail(error);
  id root = [NSJSONSerialization JSONObjectWithData:tree options:0 error:nil];
  if (![root isKindOfClass:NSDictionary.class])
    return FDFail(error);
  id t = root[@"callStackTree"] ?: root;
  NSArray *stacks =
      [t isKindOfClass:NSDictionary.class] ? t[@"callStacks"] : nil;
  if (![stacks isKindOfClass:NSArray.class] || stacks.count > 64)
    return FDFail(error);
  NSMutableArray *all = [NSMutableArray new];
  NSArray *selected = nil;
  NSUInteger visited = 0;
  for (id stack in stacks) {
    if (![stack isKindOfClass:NSDictionary.class] ||
        ![stack[@"callStackRootFrames"] isKindOfClass:NSArray.class])
      return FDFail(error);
    if (!selected || [stack[@"threadAttributed"] isEqual:@YES])
      selected = stack[@"callStackRootFrames"];
    [all addObjectsFromArray:stack[@"callStackRootFrames"]];
  }
  NSMutableSet *uuids = [NSMutableSet new];
  NSMutableArray *work = [all mutableCopy];
  while (work.count) {
    id f = work.lastObject;
    [work removeLastObject];
    if (++visited > 2048 || ![f isKindOfClass:NSDictionary.class])
      return FDFail(error);
    NSString *uuid = FDUUID(f[@"binaryUUID"]);
    if (uuid)
      [uuids addObject:uuid];
    id sub = f[@"subFrames"];
    if (sub) {
      if (![sub isKindOfClass:NSArray.class])
        return FDFail(error);
      [work addObjectsFromArray:sub];
    }
  }
  NSDictionary *a = [self associationForVersion:version
                                          build:build
                                          uuids:uuids];
  NSMutableArray *frames = [NSMutableArray new];
  work = [(selected ?: @[]) mutableCopy];
  while (work.count && frames.count < 32) {
    NSDictionary *f = work.firstObject;
    [work removeObjectAtIndex:0];
    NSString *uuid = FDUUID(f[@"binaryUUID"]);
    NSDictionary *image = uuid ? a[@"images"][uuid] : nil;
    NSNumber *offset = f[@"offsetIntoBinaryTextSegment"];
    if (image && FDInteger(offset, 9007199254740991ULL)) {
      NSMutableDictionary *frame = [image mutableCopy];
      frame[@"relativeAddress"] =
          [NSString stringWithFormat:@"%llx", offset.unsignedLongLongValue];
      [frames addObject:frame];
    }
    NSArray *sub = f[@"subFrames"];
    if (sub.count)
      [work insertObjects:sub
                atIndexes:[NSIndexSet
                              indexSetWithIndexesInRange:NSMakeRange(
                                                             0, sub.count)]];
  }
  return [self enqueueFrames:frames
                 association:a
                      source:@"ios-metrickit"
                        kind:kind
                  capturedAt:at
                    duration:duration
                   exception:exception
               expectedEpoch:epoch
                       error:error];
}
@end
