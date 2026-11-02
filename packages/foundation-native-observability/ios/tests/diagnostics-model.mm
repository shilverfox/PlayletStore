#import "../FDDiagnosticsModel.h"
#include <stdio.h>
#import <sys/stat.h>
static NSUInteger checks = 0;
static void Check(BOOL condition) {
  checks++;
  if (!condition)
    @throw [NSException
        exceptionWithName:@"TestFailure"
                   reason:[NSString stringWithFormat:@"check-%lu",
                                                     (unsigned long)checks]
                 userInfo:nil];
}
static NSString *const UUID1 = @"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                       *const UUID2 = @"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
static NSDictionary *Context(NSString *build) {
  return @{
    @"appId" : @"test.app",
    @"hostVersion" : @"1.0",
    @"runtimeId" : [@"ios:" stringByAppendingString:build],
    @"releaseId" : [@"release-" stringByAppendingString:build],
    @"buildId" : build
  };
}
static NSDictionary *Association(NSString *version, NSString *build,
                                 NSString *uuid, NSDictionary *context) {
  return @{
    @"context" : context,
    @"version" : version,
    @"build" : build,
    @"mainUUID" : uuid,
    @"images" : @{
      uuid : @{
        @"assetId" : @"HostBinary",
        @"arch" : @"arm64",
        @"nativeBuildId" : uuid
      }
    }
  };
}
static NSDictionary *Frame(NSString *uuid, NSUInteger offset) {
  return @{
    @"binaryUUID" : uuid,
    @"binaryName" : @"/private/secret/path",
    @"address" : @18446744073709551615ULL,
    @"offsetIntoBinaryTextSegment" : @(offset),
    @"message" : @"secret-message",
    @"url" : @"https://secret.example/token",
    @"registers" : @{@"r0" : @"secret-memory"}
  };
}
static NSData *Tree(NSArray *frames) {
  return [FDJSON(@{
    @"callStacks" : @[
      @{@"threadAttributed" : @YES,
        @"callStackRootFrames" : frames}
    ]
  }) dataUsingEncoding:NSUTF8StringEncoding];
}
static NSArray *Pending(FDDiagnosticsStore *q) {
  return [NSJSONSerialization
      JSONObjectWithData:[[q pending:32] dataUsingEncoding:NSUTF8StringEncoding]
                 options:0
                   error:nil][@"reports"];
}
static BOOL Capture(FDDiagnosticsStore *q, NSUInteger at, NSUInteger offset) {
  return [q acceptTree:Tree(@[ Frame(UUID1, offset) ])
                  kind:@"native-crash"
               version:@"1.0"
                 build:@"1"
            capturedAt:at
              duration:nil
             exception:@"EXC_BAD_ACCESS"
         expectedEpoch:q.epoch
                 error:NULL];
}
int main(int argc, const char **argv) {
  @autoreleasepool {
    @try {
      NSString *root = argc > 1 ? [NSString stringWithUTF8String:argv[1]] : nil;
      Check(root != nil);
      NSURL *dir =
          [NSURL fileURLWithPath:[root stringByAppendingPathComponent:@"store"]
                     isDirectory:YES];
      Check([NSFileManager.defaultManager
                 createDirectoryAtURL:dir
          withIntermediateDirectories:YES
                           attributes:@{
                             NSFilePosixPermissions : @0700
                           }
                                error:NULL]);
      NSString *orphan =
          [dir.path stringByAppendingPathComponent:
                        @".queue-AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA.tmp"];
      Check([@"partial-private-write" writeToFile:orphan
                                       atomically:NO
                                         encoding:NSUTF8StringEncoding
                                            error:NULL]);
      Check(chmod(orphan.fileSystemRepresentation, 0600) == 0);
      NSError *error = nil;
      FDDiagnosticsStore *q =
          [[FDDiagnosticsStore alloc] initWithDirectory:dir error:&error];
      Check(q != nil && error == nil);
      Check(![NSFileManager.defaultManager fileExistsAtPath:orphan]);
      Check(q.epoch == 0);
      NSError *lockedError = nil;
      FDDiagnosticsStore *locked =
          [[FDDiagnosticsStore alloc] initWithDirectory:dir error:&lockedError];
      Check(locked == nil && lockedError != nil);
      NSDictionary *old =
          Association(@"1.0", @"1", UUID1, Context(@"original"));
      Check([q registerAssociation:old error:&error]);
      Check([q registerAssociation:Association(@"2.0", @"2", UUID2,
                                               Context(@"current"))
                             error:&error]);
      Check(Capture(q, 100001, 24));
      NSArray *reports = Pending(q);
      Check(reports.count == 1);
      Check([reports[0][@"context"][@"buildId"] isEqual:@"original"]);
      Check([reports[0][@"diagnostic"][@"frames"][0][@"relativeAddress"]
          isEqual:@"18"]);
      Check([reports[0][@"diagnostic"][@"exceptionType"]
          isEqual:@"EXC_BAD_ACCESS"]);
      NSString *json = FDJSON(reports);
      Check([json rangeOfString:@"secret"].location == NSNotFound);
      Check([json rangeOfString:@"registers"].location == NSNotFound);
      Check([json rangeOfString:@"18446744073709551615"].location ==
            NSNotFound);
      NSString *id1 = reports[0][@"diagnostic"][@"reportId"];
      Check(!Capture(q, 100001, 24));
      Check(Pending(q).count == 1);
      Check(![q acceptTree:Tree(@[ Frame(UUID2, 1) ])
                      kind:@"native-crash"
                   version:@"3.0"
                     build:@"3"
                capturedAt:100002
                  duration:nil
                 exception:nil
             expectedEpoch:q.epoch
                     error:NULL]);
      Check(q.rejectedCount == 1);
      [q close];
      q = [[FDDiagnosticsStore alloc] initWithDirectory:dir error:&error];
      Check(q != nil && Pending(q).count == 1);
      Check([q acknowledge:id1 error:&error]);
      [q close];
      q = [[FDDiagnosticsStore alloc] initWithDirectory:dir error:&error];
      Check(Pending(q).count == 0);
      Check(!Capture(q, 100001, 24));
      Check(![q acknowledge:id1 error:&error]);
      Check([q acceptTree:Tree(@[ Frame(UUID1, 42) ])
                     kind:@"app-hang"
                  version:@"1.0"
                    build:@"1"
               capturedAt:100004
                 duration:@1234
                exception:nil
            expectedEpoch:q.epoch
                    error:NULL]);
      Check([Pending(q)[0][@"diagnostic"][@"durationMs"] isEqual:@1234]);
      NSUInteger epoch = q.epoch;
      Check([q clear:200000 error:&error] == 1);
      Check(q.epoch == epoch + 1 && Pending(q).count == 0);
      Check([q registerAssociation:old error:&error]);
      Check(![q acceptTree:Tree(@[ Frame(UUID1, 9) ])
                      kind:@"native-crash"
                   version:@"1.0"
                     build:@"1"
                capturedAt:300001
                  duration:nil
                 exception:nil
             expectedEpoch:epoch
                     error:NULL]);
      Check(!Capture(q, 199999, 3));
      Check(Pending(q).count == 0);
      Check(Capture(q, 200001, 4));
      // A new association for the same version/build/UUID but different
      // original context is ambiguous.
      Check([q registerAssociation:Association(@"1.0", @"1", UUID1,
                                               Context(@"different"))
                             error:&error]);
      Check(!Capture(q, 200002, 4));
      Check(q.rejectedCount == 1);
      Check([q clear:300000 error:&error] == 1);
      Check([q registerAssociation:old error:&error]);
      for (NSUInteger i = 0; i < 40; i++)
        Check(Capture(q, 300001 + i, i));
      Check(Pending(q).count == 32);
      Check([Pending(q)[0][@"diagnostic"][@"capturedAt"] isEqual:@300009]);
      for (NSDictionary *r in Pending(q))
        Check([FDJSON(r) dataUsingEncoding:NSUTF8StringEncoding].length <=
              15360);
      // Failed atomic write cannot report an ACK or remove the existing durable
      // report.
      NSString *last = Pending(q).lastObject[@"diagnostic"][@"reportId"];
      Check(chmod(dir.fileSystemRepresentation, 0500) == 0);
      NSError *writeError = nil;
      Check(![q acknowledge:last error:&writeError] && writeError != nil);
      Check(chmod(dir.fileSystemRepresentation, 0700) == 0);
      Check(Pending(q).count == 32);
      NSMutableDictionary *invalid = [old mutableCopy];
      NSMutableDictionary *badContext = [Context(@"bad") mutableCopy];
      badContext[@"message"] = @"secret";
      invalid[@"context"] = badContext;
      Check(![q registerAssociation:invalid error:NULL]);
      NSData *huge = [NSMutableData dataWithLength:1048577];
      Check(![q acceptTree:huge
                      kind:@"native-crash"
                   version:@"1.0"
                     build:@"1"
                capturedAt:400000
                  duration:nil
                 exception:nil
             expectedEpoch:q.epoch
                     error:NULL]);
      NSMutableArray *many = [NSMutableArray new];
      for (NSUInteger i = 0; i < 40; i++)
        [many addObject:Frame(UUID1, i)];
      Check([q acceptTree:Tree(many)
                     kind:@"native-crash"
                  version:@"1.0"
                    build:@"1"
               capturedAt:400001
                 duration:nil
                exception:nil
            expectedEpoch:q.epoch
                    error:NULL]);
      Check([Pending(q).lastObject[@"diagnostic"][@"frames"] count] == 32);
      NSArray *output = Pending(q);
      [q close];
      // Corrupt/symlink storage is rejected and never repaired by erasing
      // someone else's file.
      NSURL *badDir =
          [NSURL fileURLWithPath:[root stringByAppendingPathComponent:@"bad"]
                     isDirectory:YES];
      Check([NSFileManager.defaultManager
                 createDirectoryAtURL:badDir
          withIntermediateDirectories:YES
                           attributes:@{
                             NSFilePosixPermissions : @0700
                           }
                                error:NULL]);
      NSString *outside = [root stringByAppendingPathComponent:@"outside"];
      Check([@"do-not-modify" writeToFile:outside
                               atomically:YES
                                 encoding:NSUTF8StringEncoding
                                    error:NULL]);
      Check([NSFileManager.defaultManager
          createSymbolicLinkAtPath:
              [badDir.path stringByAppendingPathComponent:@"queue.json"]
               withDestinationPath:outside
                             error:NULL]);
      error = nil;
      Check([[FDDiagnosticsStore alloc] initWithDirectory:badDir
                                                    error:&error] == nil &&
            error != nil);
      Check(
          [[NSString stringWithContentsOfFile:outside
                                     encoding:NSUTF8StringEncoding
                                        error:NULL] isEqual:@"do-not-modify"]);
      NSString *result = FDJSON(@{
        @"status" :
            @"PASS_NATIVE_FOUNDATION_MODEL_AND_DURABLE_STORAGE_NOT_OS_CAPTURE",
        @"checks" : @(checks),
        @"reports" : output
      });
      puts(result.UTF8String);
      return 0;
    } @catch (NSException *e) {
      printf("{\"status\":\"FAIL\",\"check\":%lu}\n", (unsigned long)checks);
      return 1;
    }
  }
}
