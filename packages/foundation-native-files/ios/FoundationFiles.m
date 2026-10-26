#import "FoundationFiles.h"
#import "FoundationFilesHostConfiguration.h"
#import <React/RCTInvalidating.h>
#import <Foundation/Foundation.h>
#include <stdio.h>
#include <fcntl.h>
#include <unistd.h>
#include <sys/stat.h>
#include <sys/file.h>
#include <errno.h>
#include <math.h>

@interface FoundationFiles ()
@property(nonatomic, strong) dispatch_queue_t queue;
@property(nonatomic, strong) NSMutableDictionary<NSString *, NSNumber *> *locks;
@property(nonatomic) BOOL lockClosed;
@property(nonatomic) NSUInteger pendingLocks;
@property(nonatomic, strong) FoundationFilesHostConfiguration *hostConfiguration;
@end
@implementation FoundationFiles
RCT_EXPORT_MODULE(FoundationFiles)
+ (BOOL)requiresMainQueueSetup {
  return NO;
}
- (instancetype)init {
  if ((self = [super init])) {
    _queue = dispatch_queue_create("foundation.files", DISPATCH_QUEUE_SERIAL);
    _locks = [NSMutableDictionary new];
    _hostConfiguration = FoundationFilesAcquireHostConfiguration();
  }
  return self;
}
- (dispatch_queue_t)methodQueue {
  return _queue;
}
- (NSString *)root {
  NSString *base = [NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory,
                                                        NSUserDomainMask, YES) firstObject];
  NSString *root = [base stringByAppendingPathComponent:@"foundation"];
  [[NSFileManager defaultManager] createDirectoryAtPath:root
                            withIntermediateDirectories:YES
                                             attributes:nil
                                                  error:nil];
  NSURL *url = [NSURL fileURLWithPath:root];
  [url setResourceValue:@YES forKey:NSURLIsExcludedFromBackupKey error:nil];
  return root;
}
- (NSString *)target:(NSString *)path {
  if (![path isKindOfClass:NSString.class] || path.length == 0)
    @throw [NSException exceptionWithName:@"file" reason:@"Invalid path" userInfo:nil];
  NSString *current = [self root];
  if ([[[NSFileManager defaultManager] attributesOfItemAtPath:current error:nil][NSFileType]
          isEqual:NSFileTypeSymbolicLink])
    @throw [NSException exceptionWithName:@"file" reason:@"Symlink root forbidden" userInfo:nil];
  NSRegularExpression *allowed =
      [NSRegularExpression regularExpressionWithPattern:@"^[A-Za-z0-9_][A-Za-z0-9._-]*$"
                                                options:0
                                                  error:nil];
  for (NSString *part in [path componentsSeparatedByString:@"/"]) {
    if ([allowed numberOfMatchesInString:part options:0 range:NSMakeRange(0, part.length)] != 1 ||
        [part isEqual:@"."] || [part isEqual:@".."])
      @throw [NSException exceptionWithName:@"file" reason:@"Invalid path" userInfo:nil];
    current = [current stringByAppendingPathComponent:part];
    NSDictionary *attrs = [[NSFileManager defaultManager] attributesOfItemAtPath:current error:nil];
    if ([attrs[NSFileType] isEqual:NSFileTypeSymbolicLink])
      @throw [NSException exceptionWithName:@"file" reason:@"Symlink forbidden" userInfo:nil];
  }
  return current;
}
- (void)fail:(RCTPromiseRejectBlock)reject exception:(NSException *)error {
  reject(@"file", error.reason, nil);
}
- (void)syncDirectory:(NSString *)directory {
  int fd = open(directory.fileSystemRepresentation, O_RDONLY);
  if (fd < 0)
    @throw [NSException exceptionWithName:@"file" reason:@"Directory open failed" userInfo:nil];
  int result = fsync(fd);
  close(fd);
  if (result != 0)
    @throw [NSException exceptionWithName:@"file" reason:@"Directory sync failed" userInfo:nil];
}
RCT_REMAP_METHOD(mkdir, mkdir : (NSString *)path resolver : (RCTPromiseResolveBlock)
                            resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    if (![path hasPrefix:@"staging/"])
      @throw [NSException exceptionWithName:@"file"
                                     reason:@"Only staging directories can be created"
                                   userInfo:nil];
    NSString *file = [self target:path];
    NSFileManager *fm = [NSFileManager defaultManager];
    NSError *error = nil;
    if ([fm fileExistsAtPath:file])
      @throw [NSException exceptionWithName:@"file"
                                     reason:@"Directory already exists"
                                   userInfo:nil];
    if (![fm createDirectoryAtPath:[file stringByDeletingLastPathComponent]
            withIntermediateDirectories:YES
                             attributes:nil
                                  error:&error]) {
      reject(@"file", error.localizedDescription, error);
      return;
    }
    [self target:path];
    if (mkdir(file.fileSystemRepresentation, 0700) != 0) {
      reject(@"file", @"Directory creation failed", nil);
      return;
    }
    resolve(nil);
  } @catch (NSException *error) {
    [self fail:reject exception:error];
  }
}
RCT_REMAP_METHOD(readText, readText : (NSString *)path resolver : (RCTPromiseResolveBlock)
                               resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    NSString *file = [self target:path];
    NSFileManager *fm = [NSFileManager defaultManager];
    if (![fm fileExistsAtPath:file]) {
      resolve(NSNull.null);
      return;
    }
    NSDictionary *attrs = [fm attributesOfItemAtPath:file error:nil];
    if (![attrs[NSFileType] isEqual:NSFileTypeRegular] ||
        [attrs[NSFileSize] unsignedLongLongValue] > 1048576)
      @throw [NSException exceptionWithName:@"file"
                                     reason:@"Missing or oversized text"
                                   userInfo:nil];
    NSError *error = nil;
    NSString *text = [NSString stringWithContentsOfFile:file
                                               encoding:NSUTF8StringEncoding
                                                  error:&error];
    if (!text) {
      reject(@"file", error.localizedDescription, error);
      return;
    }
    resolve(text);
  } @catch (NSException *error) {
    [self fail:reject exception:error];
  }
}
RCT_REMAP_METHOD(fileUrl, fileUrl : (NSString *)path resolver : (RCTPromiseResolveBlock)
                              resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    if (![path hasPrefix:@"installed/"])
      @throw [NSException exceptionWithName:@"file"
                                     reason:@"Only installed files can execute"
                                   userInfo:nil];
    NSString *file = [self target:path];
    NSDictionary *attrs = [NSFileManager.defaultManager attributesOfItemAtPath:file error:nil];
    if (![attrs[NSFileType] isEqual:NSFileTypeRegular])
      @throw [NSException exceptionWithName:@"file" reason:@"Missing installed file" userInfo:nil];
    resolve([NSURL fileURLWithPath:file].absoluteString);
  } @catch (NSException *error) {
    [self fail:reject exception:error];
  }
}
RCT_REMAP_METHOD(writeTextAtomic,
                 writeTextAtomic : (NSString *)path text : (NSString *)text resolver : (
                     RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    BOOL journal = [path hasPrefix:@"journals/"] && [path.pathExtension isEqual:@"json"] &&
                   [path componentsSeparatedByString:@"/"].count == 2;
    BOOL signedMetadata =
        [path hasPrefix:@"installed/"] && [path.lastPathComponent isEqual:@"signed-artifact.json"];
    if (![path hasPrefix:@"pointers/"] && ![path hasPrefix:@"staging/"] && !journal &&
        !signedMetadata)
      @throw [NSException exceptionWithName:@"file"
                                     reason:@"Text write outside metadata"
                                   userInfo:nil];
    NSData *data = [text dataUsingEncoding:NSUTF8StringEncoding];
    if (!data || data.length > 1048576)
      @throw [NSException exceptionWithName:@"file" reason:@"Text limit" userInfo:nil];
    NSString *to = [self target:path];
    NSFileManager *fm = [NSFileManager defaultManager];
    NSError *error = nil;
    if (![fm createDirectoryAtPath:to.stringByDeletingLastPathComponent
            withIntermediateDirectories:YES
                             attributes:nil
                                  error:&error]) {
      reject(@"file", error.localizedDescription, error);
      return;
    }
    [self target:path];
    NSString *temporary = [to stringByAppendingFormat:@".%@.tmp", NSUUID.UUID.UUIDString];
    int fd = open(temporary.fileSystemRepresentation, O_WRONLY | O_CREAT | O_EXCL, 0600);
    if (fd < 0)
      @throw [NSException exceptionWithName:@"file" reason:@"Temporary open failed" userInfo:nil];
    @try {
      const uint8_t *bytes = data.bytes;
      size_t left = data.length;
      while (left) {
        ssize_t count = write(fd, bytes, left);
        if (count <= 0)
          @throw [NSException exceptionWithName:@"file" reason:@"Text write failed" userInfo:nil];
        bytes += count;
        left -= count;
      }
      if (fsync(fd) != 0)
        @throw [NSException exceptionWithName:@"file" reason:@"File sync failed" userInfo:nil];
      close(fd);
      fd = -1;
      if (rename(temporary.fileSystemRepresentation, to.fileSystemRepresentation) != 0)
        @throw [NSException exceptionWithName:@"file" reason:@"Atomic rename failed" userInfo:nil];
      [self syncDirectory:to.stringByDeletingLastPathComponent];
      resolve(nil);
    } @finally {
      if (fd >= 0)
        close(fd);
      unlink(temporary.fileSystemRepresentation);
    }
  } @catch (NSException *error) {
    [self fail:reject exception:error];
  }
}
RCT_REMAP_METHOD(moveDirectory, moveDirectory : (NSString *)source destination : (NSString *)
                                    destination resolver : (RCTPromiseResolveBlock)
                                        resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    if (!(([source hasPrefix:@"staging/"] && [destination hasPrefix:@"installed/"]) ||
          ([source hasPrefix:@"installed/"] && [destination hasPrefix:@"quarantine/"]) ||
          ([source hasPrefix:@"quarantine/"] && [destination hasPrefix:@"installed/"])))
      @throw [NSException exceptionWithName:@"file"
                                     reason:@"Invalid installation move"
                                   userInfo:nil];
    NSString *from = [self target:source];
    NSString *to = [self target:destination];
    NSFileManager *fm = [NSFileManager defaultManager];
    BOOL directory = NO;
    if (![fm fileExistsAtPath:from isDirectory:&directory] || !directory)
      @throw [NSException exceptionWithName:@"file" reason:@"Missing stage" userInfo:nil];
    NSError *error = nil;
    if (![fm createDirectoryAtPath:to.stringByDeletingLastPathComponent
            withIntermediateDirectories:YES
                             attributes:nil
                                  error:&error]) {
      reject(@"file", error.localizedDescription, error);
      return;
    }
    [self target:destination];
    if (renamex_np(from.fileSystemRepresentation, to.fileSystemRepresentation, RENAME_EXCL) != 0)
      @throw [NSException exceptionWithName:@"file"
                                     reason:@"Immutable directory move failed"
                                   userInfo:nil];
    [self syncDirectory:to.stringByDeletingLastPathComponent];
    [self syncDirectory:from.stringByDeletingLastPathComponent];
    resolve(nil);
  } @catch (NSException *error) {
    [self fail:reject exception:error];
  }
}
RCT_REMAP_METHOD(removeTree, removeTree : (NSString *)path resolver : (RCTPromiseResolveBlock)
                                 resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    BOOL journal = [path hasPrefix:@"journals/"] && [path.pathExtension isEqual:@"json"] &&
                   [path componentsSeparatedByString:@"/"].count == 2;
    if (![path hasPrefix:@"staging/"] && ![path hasPrefix:@"quarantine/"] && !journal)
      @throw [NSException exceptionWithName:@"file"
                                     reason:@"Protected tree removal forbidden"
                                   userInfo:nil];
    NSString *directory = [self target:path];
    NSFileManager *fm = [NSFileManager defaultManager];
    if (![fm fileExistsAtPath:directory]) {
      resolve(nil);
      return;
    }
    NSDirectoryEnumerator *entries = [fm enumeratorAtPath:directory];
    NSString *relative;
    while ((relative = entries.nextObject))
      [self target:[path stringByAppendingPathComponent:relative]];
    NSError *error = nil;
    if (![fm removeItemAtPath:directory error:&error]) {
      reject(@"file", error.localizedDescription, error);
      return;
    }
    resolve(nil);
  } @catch (NSException *error) {
    [self fail:reject exception:error];
  }
}
RCT_REMAP_METHOD(listChildren, listChildren : (NSString *)path resolver : (RCTPromiseResolveBlock)
                                   resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    NSString *directory = [self target:path];
    NSFileManager *fm = NSFileManager.defaultManager;
    BOOL isDirectory = NO;
    if (![fm fileExistsAtPath:directory isDirectory:&isDirectory]) {
      resolve(@[]);
      return;
    }
    if (!isDirectory)
      @throw [NSException exceptionWithName:@"file" reason:@"Not a directory" userInfo:nil];
    NSError *error = nil;
    NSArray *names = [fm contentsOfDirectoryAtPath:directory error:&error];
    if (!names || names.count > 10000) {
      reject(@"file", @"Cannot list bounded directory", error);
      return;
    }
    NSMutableArray *entries = [NSMutableArray new];
    for (NSString *name in names) {
      NSString *file = [self target:[path stringByAppendingPathComponent:name]];
      NSDictionary *attrs = [fm attributesOfItemAtPath:file error:&error];
      if (!attrs) {
        reject(@"file", @"Missing inventory item", error);
        return;
      }
      [entries addObject:@{
        @"name" : name,
        @"isDirectory" : @([attrs[NSFileType] isEqual:NSFileTypeDirectory])
      }];
    }
    resolve(entries);
  } @catch (NSException *error) {
    [self fail:reject exception:error];
  }
}
RCT_REMAP_METHOD(clearDebugNamespace,
                 clearDebugNamespace : (NSString *)namespaceValue resolver : (
                     RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    if (!self.hostConfiguration.allowsDebugNamespaceCleanup)
      @throw [NSException exceptionWithName:@"file" reason:@"Internal host required" userInfo:nil];
    NSArray *parts = [namespaceValue componentsSeparatedByString:@"/"];
    if (parts.count != 3 || ![parts[0] isEqual:@"debug"])
      @throw [NSException exceptionWithName:@"file" reason:@"Invalid debug namespace" userInfo:nil];
    [self target:namespaceValue];
    NSFileManager *fm = NSFileManager.defaultManager;
    for (NSString *prefix in @[ @"installed", @"pointers" ]) {
      NSString *relative = [prefix stringByAppendingPathComponent:namespaceValue];
      NSString *directory = [self target:relative];
      if ([fm fileExistsAtPath:directory]) {
        NSDirectoryEnumerator *enumerator = [fm enumeratorAtPath:directory];
        NSString *entry;
        while ((entry = enumerator.nextObject))
          [self target:[relative stringByAppendingPathComponent:entry]];
        NSError *error = nil;
        if (![fm removeItemAtPath:directory error:&error]) {
          reject(@"file", @"Debug cleanup failed", error);
          return;
        }
        [self syncDirectory:directory.stringByDeletingLastPathComponent];
      }
    }
    resolve(nil);
  } @catch (NSException *error) {
    [self fail:reject exception:error];
  }
}
RCT_REMAP_METHOD(acquireModuleLock,
                 acquireModuleLock : (NSString *)name timeoutMs : (double)timeoutMs resolver : (
                     RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject) {
  NSRegularExpression *rule =
      [NSRegularExpression regularExpressionWithPattern:@"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"
                                                options:0
                                                  error:nil];
  if (![name isKindOfClass:NSString.class] ||
      [rule numberOfMatchesInString:name options:0 range:NSMakeRange(0, name.length)] != 1 ||
      !isfinite(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000 || floor(timeoutMs) != timeoutMs) {
    reject(@"E_LOCK", @"Invalid lock request", nil);
    return;
  }
  @synchronized(self) {
    if (self.lockClosed || self.pendingLocks >= 16) {
      reject(@"E_LOCK", @"Files provider unavailable", nil);
      return;
    }
    self.pendingLocks++;
  }
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
    int fd = -1;
    BOOL transferred = NO;
    @try {
      NSString *handle = [NSString stringWithFormat:@"locks/%@.lock", name];
      NSString *file = [self target:handle];
      NSError *error = nil;
      if (![NSFileManager.defaultManager
                    createDirectoryAtPath:file.stringByDeletingLastPathComponent
              withIntermediateDirectories:YES
                               attributes:nil
                                    error:&error])
        @throw [NSException exceptionWithName:@"file" reason:@"Lock directory failed" userInfo:nil];
      [self target:handle];
      fd = open(file.fileSystemRepresentation, O_RDWR | O_CREAT | O_NOFOLLOW | O_CLOEXEC, 0600);
      if (fd < 0)
        @throw [NSException exceptionWithName:@"file" reason:@"Lock open failed" userInfo:nil];
      double deadline = NSProcessInfo.processInfo.systemUptime + timeoutMs / 1000;
      BOOL acquired = NO;
      while (NSProcessInfo.processInfo.systemUptime < deadline) {
        @synchronized(self) {
          if (self.lockClosed)
            @throw [NSException exceptionWithName:@"file"
                                           reason:@"Files provider closed"
                                         userInfo:nil];
        }
        if (flock(fd, LOCK_EX | LOCK_NB) == 0) {
          acquired = YES;
          break;
        }
        if (errno != EWOULDBLOCK && errno != EAGAIN)
          @throw [NSException exceptionWithName:@"file" reason:@"Lock unavailable" userInfo:nil];
        usleep(20000);
      }
      if (!acquired)
        @throw [NSException exceptionWithName:@"file" reason:@"Lock timed out" userInfo:nil];
      NSString *token = NSUUID.UUID.UUIDString;
      @synchronized(self) {
        if (self.lockClosed)
          @throw [NSException exceptionWithName:@"file"
                                         reason:@"Files provider closed"
                                       userInfo:nil];
        self.locks[token] = @(fd);
        transferred = YES;
      }
      resolve(token);
    } @catch (NSException *error) {
      reject(@"E_LOCK", error.reason, nil);
    } @finally {
      if (!transferred && fd >= 0) {
        flock(fd, LOCK_UN);
        close(fd);
      }
      @synchronized(self) {
        self.pendingLocks--;
      }
    }
  });
}
RCT_REMAP_METHOD(releaseModuleLock,
                 releaseModuleLock : (NSString *)token resolver : (RCTPromiseResolveBlock)
                     resolve rejecter : (RCTPromiseRejectBlock)reject) {
  NSNumber *value;
  @synchronized(self) {
    value = self.locks[token];
    if (value)
      [self.locks removeObjectForKey:token];
  }
  if (!value) {
    reject(@"E_LOCK", @"Unknown lock token", nil);
    return;
  }
  int fd = value.intValue;
  flock(fd, LOCK_UN);
  close(fd);
  resolve(nil);
}
- (void)invalidate {
  @synchronized(self) {
    self.lockClosed = YES;
    for (NSNumber *value in self.locks.allValues) {
      int fd = value.intValue;
      flock(fd, LOCK_UN);
      close(fd);
    }
    [self.locks removeAllObjects];
  }
}
RCT_REMAP_METHOD(writeBase64,
                 writeBase64 : (NSString *)path value : (NSString *)value resolver : (
                     RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    if (value.length > 1398104)
      @throw [NSException exceptionWithName:@"file" reason:@"Small-file limit" userInfo:nil];
    NSData *data = [[NSData alloc] initWithBase64EncodedString:value options:0];
    if (!data || data.length > 1048576)
      @throw [NSException exceptionWithName:@"file"
                                     reason:@"Invalid or oversized data"
                                   userInfo:nil];
    NSString *file = [self target:path];
    NSFileManager *fm = [NSFileManager defaultManager];
    [fm createDirectoryAtPath:[file stringByDeletingLastPathComponent]
        withIntermediateDirectories:YES
                         attributes:nil
                              error:nil];
    [self target:path];
    NSError *error = nil;
    if (![data writeToFile:file options:NSDataWritingWithoutOverwriting error:&error]) {
      reject(@"file", error.localizedDescription, error);
      return;
    }
    resolve(nil);
  } @catch (NSException *error) {
    [self fail:reject exception:error];
  }
}
RCT_REMAP_METHOD(readBase64, readBase64 : (NSString *)path resolver : (RCTPromiseResolveBlock)
                                 resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    NSString *file = [self target:path];
    NSDictionary *attrs = [[NSFileManager defaultManager] attributesOfItemAtPath:file error:nil];
    if (![attrs[NSFileType] isEqual:NSFileTypeRegular] ||
        [attrs[NSFileSize] unsignedLongLongValue] > 1048576)
      @throw [NSException exceptionWithName:@"file"
                                     reason:@"Missing or oversized file"
                                   userInfo:nil];
    NSData *data = [NSData dataWithContentsOfFile:file];
    if (!data) {
      reject(@"file", @"Read failed", nil);
      return;
    }
    resolve([data base64EncodedStringWithOptions:0]);
  } @catch (NSException *error) {
    [self fail:reject exception:error];
  }
}
RCT_REMAP_METHOD(remove, remove : (NSString *)path resolver : (RCTPromiseResolveBlock)
                             resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    NSString *file = [self target:path];
    BOOL directory = NO;
    NSFileManager *fm = [NSFileManager defaultManager];
    if ([fm fileExistsAtPath:file isDirectory:&directory]) {
      if (directory)
        @throw [NSException exceptionWithName:@"file"
                                       reason:@"Directory removal forbidden"
                                     userInfo:nil];
      NSError *error = nil;
      if (![fm removeItemAtPath:file error:&error]) {
        reject(@"file", error.localizedDescription, error);
        return;
      }
    }
    resolve(nil);
  } @catch (NSException *error) {
    [self fail:reject exception:error];
  }
}
RCT_REMAP_METHOD(commit,
                 commit : (NSString *)temp destination : (NSString *)destination resolver : (
                     RCTPromiseResolveBlock)resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    NSString *from = [self target:temp];
    NSString *to = [self target:destination];
    [[NSFileManager defaultManager] createDirectoryAtPath:[to stringByDeletingLastPathComponent]
                              withIntermediateDirectories:YES
                                               attributes:nil
                                                    error:nil];
    [self target:destination];
    if (rename(from.fileSystemRepresentation, to.fileSystemRepresentation) != 0) {
      reject(@"file", @"Atomic rename failed", nil);
      return;
    }
    resolve(nil);
  } @catch (NSException *error) {
    [self fail:reject exception:error];
  }
}
RCT_REMAP_METHOD(freeBytes, freeBytesWithResolver : (RCTPromiseResolveBlock)
                                resolve rejecter : (RCTPromiseRejectBlock)reject) {
  NSError *error = nil;
  NSDictionary *attrs = [[NSFileManager defaultManager] attributesOfFileSystemForPath:[self root]
                                                                                error:&error];
  if (!attrs) {
    reject(@"file", error.localizedDescription, error);
    return;
  }
  resolve(attrs[NSFileSystemFreeSize]);
}
RCT_REMAP_METHOD(list, list : (NSString *)prefix resolver : (RCTPromiseResolveBlock)
                           resolve rejecter : (RCTPromiseRejectBlock)reject) {
  @try {
    NSString *start = [self target:prefix];
    NSFileManager *fm = [NSFileManager defaultManager];
    BOOL directory = NO;
    if (![fm fileExistsAtPath:start isDirectory:&directory]) {
      resolve(@[]);
      return;
    }
    if (!directory)
      @throw [NSException exceptionWithName:@"file" reason:@"Not a directory" userInfo:nil];
    NSMutableArray *records = [NSMutableArray array];
    NSDirectoryEnumerator *entries = [fm enumeratorAtPath:start];
    NSString *relative;
    while ((relative = [entries nextObject])) {
      NSString *file = [self target:[prefix stringByAppendingPathComponent:relative]];
      NSDictionary *attrs = [fm attributesOfItemAtPath:file error:nil];
      if ([attrs[NSFileType] isEqual:NSFileTypeRegular])
        [records addObject:@{
          @"path" : [prefix stringByAppendingPathComponent:relative],
          @"size" : attrs[NSFileSize]
        }];
    }
    resolve(records);
  } @catch (NSException *error) {
    [self fail:reject exception:error];
  }
}
@end
