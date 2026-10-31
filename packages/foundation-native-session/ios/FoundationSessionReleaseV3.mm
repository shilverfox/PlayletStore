#import "FoundationSessionReleaseV3Internal.h"
#import <FoundationNativeFiles/FoundationDebugModuleStoreV3.h>
#import <FoundationNativeStorage/FoundationResourceJsonV3.h>
#import <CommonCrypto/CommonDigest.h>
void FSR3Require(BOOL ok, NSString *code) {
  if (!ok)
    @throw [NSException exceptionWithName:@"FoundationReleaseV3" reason:code userInfo:nil];
}
static BOOL FSR3Match(id value, NSString *pattern) {
  if (![value isKindOfClass:NSString.class])
    return NO;
  NSRange r = [value rangeOfString:pattern options:NSRegularExpressionSearch];
  return r.location == 0 && r.length == [value length];
}
static NSString *FSR3Hash(NSData *bytes) {
  uint8_t digest[CC_SHA256_DIGEST_LENGTH];
  CC_SHA256(bytes.bytes, (CC_LONG)bytes.length, digest);
  NSMutableString *out = [NSMutableString new];
  for (NSUInteger i = 0; i < sizeof digest; i++)
    [out appendFormat:@"%02x", digest[i]];
  return out;
}
@implementation FoundationReleaseCurrentV3
+ (instancetype)parse:(NSDictionary *)raw {
  FoundationResourceExactV3(raw, @[ @"protocolVersion", @"identity", @"fence" ]);
  FSR3Require(FoundationResourceUIntV3(raw[@"protocolVersion"], 0) == 3, @"E_INVALID_REQUEST");
  NSDictionary *i = raw[@"identity"], *f = raw[@"fence"];
  FoundationResourceExactV3(
      i, @[ @"installation", @"appId", @"environment", @"accountId", @"generation" ]);
  FoundationResourceExactV3(
      f, @[ @"installation", @"bootId", @"realmId", @"environment", @"generation", @"revision" ]);
  FoundationReleaseCurrentV3 *v = [self new];
  v.identity = [[FoundationResourceIdentityV3 alloc]
      initWithInstallation:i[@"installation"]
                     appId:i[@"appId"]
               environment:i[@"environment"]
                 accountId:i[@"accountId"] == NSNull.null ? nil : i[@"accountId"]
                generation:FoundationResourceUIntV3(i[@"generation"], 0)];
  v.fence = [[FoundationResourceFenceV3 alloc]
      initWithInstallation:f[@"installation"]
                    bootId:f[@"bootId"]
                   realmId:f[@"realmId"]
               environment:f[@"environment"]
                generation:FoundationResourceUIntV3(f[@"generation"], 0)
                  revision:FoundationResourceUIntV3(f[@"revision"], 0)];
  FSR3Require([v.identity.installation isEqual:v.fence.installation] &&
                  [v.identity.environment isEqual:v.fence.environment] &&
                  v.identity.generation == v.fence.generation,
              @"E_STALE_FENCE");
  return v;
}
@end
static FoundationSessionResourceAuthorityV3 *FSR3Authority;
static FoundationNetworkLifecycleOwnerV3 *FSR3Network;
static FoundationInstalledModulePolicyV3 *FSR3Policy;
static FoundationReleaseScriptEvaluatorV3 FSR3Evaluate;
FoundationInstalledModulePolicyV3 *FoundationSessionReleaseRequiredPolicyV3(void) {
  FSR3Require(FSR3Policy != nil, @"E_RELEASE_HOST_UNAVAILABLE");
  return FSR3Policy;
}
void FoundationSessionConfigureReleaseV3(FoundationSessionResourceAuthorityV3 *authority,
                                         FoundationNetworkLifecycleOwnerV3 *network,
                                         FoundationInstalledModulePolicyV3 *policy,
                                         FoundationReleaseScriptEvaluatorV3 evaluate) {
  @synchronized(FoundationReleaseRuntimeV3.class) {
    FSR3Require(authority && network && policy && evaluate, @"E_RELEASE_HOST_UNAVAILABLE");
    FSR3Require(!FSR3Authority ||
                    (FSR3Authority == authority && FSR3Network == network && FSR3Policy == policy),
                @"E_RELEASE_HOST_CONFIGURED");
    if (!FSR3Authority) {
      FSR3Authority = authority;
      FSR3Network = network;
      FSR3Policy = policy;
      FSR3Evaluate = [evaluate copy];
    }
  }
}
@interface FSR3Entry : NSObject
@property NSString *token;
@property NSString *session;
@property FoundationReleaseCurrentV3 *current;
@property BOOL closed;
@property(nonatomic, copy) NSString *boundLaunch;
@property NSUInteger references;
@property(nonatomic, strong) NSException *drainFailure;
@property NSMutableDictionary *cancellations;
@property NSMutableArray *waiters;
@end
@implementation FSR3Entry
@end
@interface FoundationReleaseRuntimeV3 ()
@property NSMutableDictionary<NSString *, FSR3Entry *> *entries;
@property BOOL invalidated;
@property(nonatomic, copy) NSString *executionLaunch;
@property BOOL executionLaunchClosed;
@property uint64_t executionOrdinal;
@property uint64_t retiredThrough;
@property(nonatomic, strong) NSMutableDictionary *executionModules;
@property(nonatomic, weak) id caller;
@property(nonatomic, copy) void (^checkCaller)(FoundationResourceFenceV3 *);
- (void)releaseEntry:(FSR3Entry *)entry;
@end
@interface FoundationReleaseWorkV3 ()
@property FoundationReleaseRuntimeV3 *owner;
@property FSR3Entry *entry;
@property(nonatomic, copy) dispatch_block_t flight;
@property BOOL finished;
@property(nonatomic, strong) NSMutableSet *cancellationKeys;
@end
@implementation FoundationReleaseWorkV3
- (NSString *)sessionId {
  return _entry.session;
}
- (void)recordDrainFailure:(NSException *)error {
  @synchronized(_owner) {
    _entry.drainFailure = error;
  }
}
- (void)checkpoint {
  @synchronized(_owner) {
    FSR3Require(!_finished && !_owner.invalidated && !_entry.closed && !_entry.drainFailure,
                @"E_RELEASE_RUNTIME_CLOSED");
  }
  _owner.checkCaller(_entry.current.fence);
}
- (void)cancelWithKey:(id<NSCopying>)key work:(dispatch_block_t)cancel {
  BOOL closed;
  @synchronized(_owner) {
    closed = _entry.closed || _owner.invalidated;
    if (!closed) {
      _entry.cancellations[key] = [cancel copy];
      if (!_cancellationKeys)
        _cancellationKeys = [NSMutableSet new];
      [_cancellationKeys addObject:key];
    }
  }
  if (closed)
    cancel();
}
- (void)retainTransfer:(NSString *)handle revoke:(dispatch_block_t)revoke {
  BOOL closed;
  @synchronized(_owner) {
    closed = _entry.closed || _owner.invalidated;
    if (!closed) {
      FSR3Require(_entry.cancellations.count < 8192, @"E_RELEASE_RUNTIME_CAPACITY");
      _entry.cancellations[[@"transfer:" stringByAppendingString:handle]] = [revoke copy];
    }
  }
  if (closed)
    revoke();
}
- (id)withLivePublication:(id (^)(void))commit {
  @synchronized(_owner) {
    [self checkpoint];
    return commit();
  }
}
- (void)consumeExecutionLaunch:(NSString *)launch
                        module:(NSString *)module
                      artifact:(NSString *)artifact
                          path:(NSString *)path
                 inventorySize:(NSUInteger)size {
  @synchronized(_owner) {
    [self checkpoint];
    FSR3Require(size >= 1 && size <= 4096, @"E_RELEASE_INVENTORY");
    NSMutableDictionary *row = _owner.executionModules[module];
    FSR3Require(!row || [row[@"artifact"] isEqual:artifact], @"E_RELEASE_COMPOSITION_CHANGED");
    FSR3Require(!row || !row[@"paths"][path] && [row[@"paths"] count] < size,
                @"E_RELEASE_EXECUTION_CONSUMED");
    if (![_owner.executionLaunch isEqual:launch]) {
      _owner.retiredThrough = _owner.executionOrdinal;
      _owner.executionLaunch = launch;
      _owner.executionLaunchClosed = NO;
    }
    FSR3Require(!_owner.executionLaunchClosed, @"E_RELEASE_LAUNCH_CLOSED");
    _entry.boundLaunch = launch;
    if (!row) {
      row = [@{@"artifact" : artifact, @"paths" : [NSMutableDictionary new]} mutableCopy];
      if (!_owner.executionModules)
        _owner.executionModules = [NSMutableDictionary new];
      _owner.executionModules[module] = row;
    }
    NSMutableDictionary *paths = row[@"paths"];
    FSR3Require(_owner.executionOrdinal < UINT64_MAX, @"E_RELEASE_EXECUTION_CAPACITY");
    uint64_t ordinal = ++_owner.executionOrdinal;
    FSR3Require(ordinal > _owner.retiredThrough, @"E_RELEASE_EXECUTION_RETIRED");
    paths[path] = @(ordinal);
  }
}

- (void)close {
  dispatch_block_t flight;
  @synchronized(_owner) {
    if (_finished)
      return;
    _finished = YES;
    flight = _flight;
    _flight = nil;
    for (id key in _cancellationKeys)
      [_entry.cancellations removeObjectForKey:key];
    [_cancellationKeys removeAllObjects];
  }
  @try {
    if (flight)
      flight();
  } @catch (NSException *error) {
    [self recordDrainFailure:error];
    @throw;
  } @finally {
    [_owner releaseEntry:_entry];
  }
}
- (void)dealloc {
  @try {
    [self close];
  } @catch (NSException *e) {
  }
}
@end
@implementation FoundationReleaseRuntimeV3
- (instancetype)initWithCaller:(id)caller
                   checkCaller:(void (^)(FoundationResourceFenceV3 *))checkCaller {
  if ((self = [super init])) {
    _caller = caller;
    _checkCaller = [checkCaller copy];
    _entries = [NSMutableDictionary new];
  }
  return self;
}
- (NSDictionary *)open:(NSDictionary *)input {
  FoundationResourceExactV3(input, @[ @"protocolVersion", @"current" ]);
  FSR3Require(FoundationResourceUIntV3(input[@"protocolVersion"], 0) == 3, @"E_INVALID_REQUEST");
  FSR3Require(FSR3Authority && FSR3Policy && FSR3Network, @"E_RELEASE_HOST_UNAVAILABLE");
  FoundationReleaseCurrentV3 *c = [FoundationReleaseCurrentV3 parse:input[@"current"]];
  _checkCaller(c.fence);
  [FSR3Policy releaseConfigurationForEnvironment:c.identity.environment];
  [FSR3Authority withCurrentIdentity:c.identity
                               fence:c.fence
                                work:^id(FoundationResourceSessionScopeV3 *scope) {
                                  [scope requireCurrentProducerForDomain:@"network"
                                                                moduleId:@"host-release"];
                                  return nil;
                                }];
  @synchronized(self) {
    if (_entries.count >= 64)
      for (NSString *key in _entries.allKeys) {
        FSR3Entry *e = _entries[key];
        if (e.closed && e.references == 0 && e.drainFailure == nil)
          [_entries removeObjectForKey:key];
      }
    FSR3Require(!_invalidated && _entries.count < 64, @"E_RELEASE_RUNTIME_CAPACITY");
    FSR3Entry *e = [FSR3Entry new];
    e.token = [@"rel3:" stringByAppendingString:NSUUID.UUID.UUIDString.lowercaseString];
    e.session = NSUUID.UUID.UUIDString.lowercaseString;
    e.current = c;
    e.cancellations = [NSMutableDictionary new];
    e.waiters = [NSMutableArray new];
    _entries[e.token] = e;
    return @{@"protocolVersion" : @3, @"runtimeToken" : e.token, @"sessionId" : e.session};
  }
}
- (void)releaseEntry:(FSR3Entry *)e {
  NSArray *callbacks;
  @synchronized(self) {
    FSR3Require(e.references > 0, @"E_RELEASE_NATIVE_REFERENCE");
    e.references--;
    if (e.closed && e.references == 0 && e.drainFailure == nil) {
      callbacks = [e.waiters copy];
      [e.waiters removeAllObjects];
      [e.cancellations removeAllObjects];
    }
  }
  for (void (^cb)(NSException *) in callbacks)
    cb(e.drainFailure);
}
- (FoundationReleaseWorkV3 *)enter:(NSString *)token current:(FoundationReleaseCurrentV3 *)current {
  _checkCaller(current.fence);
  FSR3Entry *e;
  @synchronized(self) {
    e = _entries[token];
    FSR3Require(e && !e.closed && !_invalidated && !e.drainFailure &&
                    [e.current.identity isEqual:current.identity] &&
                    [e.current.fence.bootId isEqual:current.fence.bootId] &&
                    [e.current.fence.realmId isEqual:current.fence.realmId],
                @"E_RELEASE_RUNTIME_CLOSED");
    e.references++;
  }
  dispatch_block_t flight = nil;
  FoundationReleaseWorkV3 *work = nil;
  @try {
    flight = [FSR3Network beginNativeWorkForIdentity:current.identity
                                               fence:current.fence
                                            moduleId:@"host-release"];
    work = [FoundationReleaseWorkV3 new];
    work.owner = self;
    work.entry = e;
    work.flight = flight;
    [work checkpoint];
    return work;
  } @catch (NSException *exception) {
    if (work)
      [work close];
    else {
      if (flight)
        flight();
      [self releaseEntry:e];
    }
    @throw;
  }
}
- (NSString *)tokenForSession:(NSString *)session current:(FoundationReleaseCurrentV3 *)current {
  @synchronized(self) {
    for (FSR3Entry *e in _entries.allValues)
      if ([e.session isEqual:session]) {
        FSR3Require(!e.closed && !_invalidated && [e.current.identity isEqual:current.identity] &&
                        [e.current.fence.bootId isEqual:current.fence.bootId] &&
                        [e.current.fence.realmId isEqual:current.fence.realmId],
                    @"E_RELEASE_RUNTIME_CLOSED");
        return e.token;
      }
    FSR3Require(NO, @"E_RELEASE_RUNTIME_UNKNOWN");
    return nil;
  }
}
- (void)checkToken:(NSString *)token {
  @synchronized(self) {
    FSR3Require(_entries[token] != nil, @"E_RELEASE_RUNTIME_UNKNOWN");
  }
}
- (void)close:(NSDictionary *)input completion:(void (^)(NSException *))completion {
  FoundationResourceExactV3(input, @[ @"protocolVersion", @"runtimeToken" ]);
  FSR3Require(FoundationResourceUIntV3(input[@"protocolVersion"], 0) == 3, @"E_INVALID_REQUEST");
  NSArray *cancel;
  BOOL done;
  @synchronized(self) {
    FSR3Entry *e = _entries[input[@"runtimeToken"]];
    FSR3Require(e != nil, @"E_RELEASE_RUNTIME_UNKNOWN");
    e.closed = YES;
    if (e.boundLaunch && [e.boundLaunch isEqual:self.executionLaunch]) {
      self.executionLaunchClosed = YES;
      self.retiredThrough = self.executionOrdinal;
    }
    done = e.references == 0;
    if (!done)
      [e.waiters addObject:[completion copy]];
    cancel = [e.cancellations.allValues copy];
  }
  for (dispatch_block_t cb in cancel)
    @try {
      cb();
    } @catch (NSException *e) {
    }
  if (done) {
    NSException *error;
    @synchronized(self) {
      error = _entries[input[@"runtimeToken"]].drainFailure;
    }
    completion(error);
  }
}
- (void)invalidate {
  NSArray *keys;
  @synchronized(self) {
    _invalidated = YES;
    keys = _entries.allKeys;
  }
  for (NSString *key in keys)
    [self close:@{@"protocolVersion" : @3, @"runtimeToken" : key}
        completion:^(NSException *error){
        }];
}
@end
static NSString *FSR3Path(NSString *path) {
  FSR3Require([path isKindOfClass:NSString.class] && path.length <= 2048, @"E_RELEASE_PATH");
  for (NSString *part in [path componentsSeparatedByString:@"/"])
    FSR3Require(FSR3Match(part, @"^[A-Za-z0-9_][A-Za-z0-9._-]{0,255}$") && ![part isEqual:@"."] &&
                    ![part isEqual:@".."],
                @"E_RELEASE_PATH");
  FSR3Require(
      FSR3Match(
          path,
          @"^(staging/modules-release-v3-[A-Za-z0-9][A-Za-z0-9._-]{0,255}(/.+)?|installed/release/[A-Za-z0-9][A-Za-z0-9._-]{0,255}/[a-f0-9]{64}(/.+)?|pointers/release/[A-Za-z0-9][A-Za-z0-9._-]{0,255}(/[A-Za-z0-9_.-]+)?|pointers/release-combos/[a-f0-9]{64}\\.json|journals/release-v3-[A-Za-z0-9][A-Za-z0-9._-]{0,255}\\.json|quarantine/release-v3-[A-Za-z0-9][A-Za-z0-9._-]{0,255})$"),
      @"E_RELEASE_PATH");
  return path;
}
static BOOL FSR3Stage(NSString *p) {
  return FSR3Match(p, @"^staging/modules-release-v3-[A-Za-z0-9][A-Za-z0-9._-]{0,255}$");
}
static BOOL FSR3Installed(NSString *p) {
  return FSR3Match(p, @"^installed/release/[A-Za-z0-9][A-Za-z0-9._-]{0,255}/[a-f0-9]{64}$");
}
static BOOL FSR3Quarantine(NSString *p) {
  return FSR3Match(p, @"^quarantine/release-v3-[A-Za-z0-9][A-Za-z0-9._-]{0,255}$");
}
static BOOL FSR3Root(NSString *p) {
  return FSR3Match(p, @"^installed/release/[A-Za-z0-9][A-Za-z0-9._-]{0,255}$") || [@[
           @"installed/release", @"pointers/release", @"pointers/release-combos", @"staging",
           @"journals", @"quarantine"
         ] containsObject:p];
}
static NSString *FSR3Lock(NSString *p) {
  return [p hasPrefix:@"pointers/release-combos/"]
             ? [@"rc-" stringByAppendingString:[p.lastPathComponent substringToIndex:60]]
             : @"foundation-modules";
}
static void FSR3Fresh(FoundationReleaseCurrentV3 *c, FoundationReleaseWorkV3 *work) {
  [work checkpoint];
  [FSR3Authority withCurrentIdentity:c.identity
                               fence:c.fence
                                work:^id(FoundationResourceSessionScopeV3 *scope) {
                                  [scope requireCurrentProducerForDomain:@"network"
                                                                moduleId:@"host-release"];
                                  return nil;
                                }];
}
@implementation FoundationReleaseRuntimeV3 (Files)
- (NSDictionary *)file:(NSDictionary *)input {
  FoundationResourceExactV3(input, @[
    @"protocolVersion", @"runtimeToken", @"current", @"moduleLockToken", @"operation", @"args"
  ]);
  FSR3Require(FoundationResourceUIntV3(input[@"protocolVersion"], 0) == 3, @"E_INVALID_REQUEST");
  FoundationReleaseCurrentV3 *c = [FoundationReleaseCurrentV3 parse:input[@"current"]];
  NSString *op = input[@"operation"];
  NSDictionary *args = input[@"args"];
  FSR3Require([@[
                @"listChildren", @"mkdir", @"readText", @"removeTree", @"inspectFile", @"fileUrl",
                @"writeTextAtomic", @"moveDirectory"
              ] containsObject:op],
              @"E_INVALID_REQUEST");
  FoundationResourceExactV3(args, [op isEqual:@"moveDirectory"]     ? @[ @"source", @"target" ]
                                  : [op isEqual:@"writeTextAtomic"] ? @[ @"path", @"text" ]
                                                                    : @[ @"path" ]);
  NSString *p = [op isEqual:@"moveDirectory"] ? FSR3Path(args[@"source"]) : args[@"path"];
  if (![op isEqual:@"listChildren"] || !FSR3Root(p))
    FSR3Path(p);
  NSString *target = [op isEqual:@"moveDirectory"] ? FSR3Path(args[@"target"]) : p;
  FSR3Require([FSR3Lock(p) isEqual:FSR3Lock(target)], @"E_MODULE_LOCK_OWNER");
  if ([op isEqual:@"moveDirectory"])
    FSR3Require((FSR3Stage(p) && FSR3Installed(target)) ||
                    (FSR3Installed(p) && FSR3Quarantine(target)) ||
                    (FSR3Quarantine(p) && FSR3Installed(target)),
                @"E_RELEASE_PATH");
  if ([op isEqual:@"mkdir"])
    FSR3Require(FSR3Stage(p) ||
                    FSR3Match(p, @"^pointers/release/[A-Za-z0-9][A-Za-z0-9._-]{0,255}$"),
                @"E_RELEASE_PATH");
  if ([op isEqual:@"writeTextAtomic"]) {
    FSR3Require(![p hasPrefix:@"installed/"], @"E_RELEASE_IMMUTABLE");
    NSData *bytes = [args[@"text"] dataUsingEncoding:NSUTF8StringEncoding];
    FSR3Require(bytes && bytes.length <= 1048576, @"E_INVALID_REQUEST");
    if ([p hasSuffix:@"/signed-artifact.json"])
      [FSR3Policy verifySignedArtifact:FoundationResourceParseJsonV3(bytes, 1048576)];
  }
  if ([op isEqual:@"fileUrl"])
    FSR3Require([p hasPrefix:@"installed/"] && [p componentsSeparatedByString:@"/"].count >= 5,
                @"E_RELEASE_PATH");
  FoundationReleaseWorkV3 *work = [self enter:input[@"runtimeToken"] current:c];
  FoundationDebugModuleStoreV3 *physical = [FoundationDebugModuleStoreV3 new];
  NSString *token = input[@"moduleLockToken"] == NSNull.null ? nil : input[@"moduleLockToken"];
  @try {
    return [physical
        withNamedAccess:token
           expectedName:FSR3Lock(p)
                   work:^id(dispatch_block_t held) {
                     held();
                     FSR3Fresh(c, work);
                     if ([op isEqual:@"moveDirectory"] && FSR3Stage(p)) {
                       NSString *text = [physical
                           fileOperation:@"readText"
                                   input:@{
                                     @"path" : [p stringByAppendingString:@"/signed-artifact.json"]
                                   }];
                       NSDictionary *manifest = [FSR3Policy
                           verifySignedArtifact:FoundationResourceParseJsonV3(
                                                    [text dataUsingEncoding:NSUTF8StringEncoding],
                                                    1048576)];
                       FSR3Require(
                           [target isEqual:[NSString stringWithFormat:@"installed/release/%@/%@",
                                                                      manifest[@"moduleId"],
                                                                      [manifest[@"artifactId"]
                                                                          substringFromIndex:7]]],
                           @"E_RELEASE_INVENTORY");
                       NSMutableSet *expected =
                           [NSMutableSet setWithObject:@"signed-artifact.json"];
                       for (NSDictionary *file in manifest[@"files"])
                         [expected addObject:file[@"path"]];
                       NSMutableSet *remaining = [expected mutableCopy];
                       NSMutableArray *directories = [NSMutableArray arrayWithObject:@""];
                       NSUInteger count = 0;
                       while (directories.count) {
                         NSString *directory = directories.firstObject;
                         [directories removeObjectAtIndex:0];
                         NSArray *children =
                             [physical fileOperation:@"listChildren"
                                               input:@{
                                                 @"path" : directory.length
                                                     ? [p stringByAppendingPathComponent:directory]
                                                     : p
                                               }];
                         for (NSDictionary *child in children) {
                           FSR3Require(++count <= 16384, @"E_RELEASE_INVENTORY");
                           NSString *name =
                               directory.length
                                   ? [directory stringByAppendingPathComponent:child[@"name"]]
                                   : child[@"name"];
                           if ([child[@"isDirectory"] boolValue]) {
                             BOOL valid = NO;
                             for (NSString *file in expected)
                               if ([file hasPrefix:[name stringByAppendingString:@"/"]]) {
                                 valid = YES;
                                 break;
                               }
                             FSR3Require(valid, @"E_RELEASE_INVENTORY");
                             [directories addObject:name];
                           } else {
                             FSR3Require([remaining containsObject:name], @"E_RELEASE_INVENTORY");
                             [remaining removeObject:name];
                           }
                         }
                       }
                       FSR3Require(remaining.count == 0, @"E_RELEASE_INVENTORY");
                       for (NSDictionary *file in manifest[@"files"]) {
                         NSDictionary *actual = [physical
                             fileOperation:@"inspectFile"
                                     input:@{
                                       @"path" : [p stringByAppendingPathComponent:file[@"path"]]
                                     }];
                         FSR3Require([actual[@"sha256"] isEqual:file[@"sha256"]] &&
                                         [actual[@"size"] unsignedLongLongValue] ==
                                             FoundationResourceUIntV3(file[@"size"], 0),
                                     @"E_RELEASE_INVENTORY");
                       }
                     }
                     id value = [physical
                         fileOperation:[op isEqual:@"mkdir"] && FSR3Stage(p) ? @"mkdirExclusive"
                                                                             : op
                                 input:args
                         beforePublish:^{
                           held();
                           FSR3Fresh(c, work);
                         }];
                     [work checkpoint];
                     if ([op isEqual:@"listChildren"] && FSR3Root(p)) {
                       NSMutableArray *filtered = [NSMutableArray new];
                       for (NSDictionary *row in value) {
                         @try {
                           NSString *candidate = [p stringByAppendingPathComponent:row[@"name"]];
                           if (![p isEqual:@"installed/release"] &&
                               ![p isEqual:@"pointers/release"])
                             FSR3Path(candidate);
                           [filtered addObject:row];
                         } @catch (NSException *e) {
                         }
                       }
                       value = filtered;
                     }
                     return @{@"protocolVersion" : @3, @"value" : value ?: NSNull.null};
                   }];
  } @finally {
    [work close];
  }
}
- (NSDictionary *)receive:(NSDictionary *)input {
  FoundationResourceExactV3(input, @[
    @"protocolVersion", @"runtimeToken", @"current", @"moduleLockToken", @"stage", @"artifact",
    @"filePath", @"transferHandle"
  ]);
  FSR3Require(FoundationResourceUIntV3(input[@"protocolVersion"], 0) == 3, @"E_INVALID_REQUEST");
  FoundationReleaseCurrentV3 *c = [FoundationReleaseCurrentV3 parse:input[@"current"]];
  NSString *stage = FSR3Path(input[@"stage"]);
  FSR3Require(FSR3Stage(stage) && [input[@"moduleLockToken"] isKindOfClass:NSString.class] &&
                  [input[@"moduleLockToken"] length] > 0,
              @"E_RELEASE_PATH");
  NSDictionary *manifest = [FSR3Policy verifySignedArtifact:input[@"artifact"]];
  NSDictionary *selected;
  for (NSDictionary *file in manifest[@"files"])
    if ([file[@"path"] isEqual:input[@"filePath"]])
      selected = file;
  FSR3Require(selected != nil, @"E_RELEASE_INVENTORY");
  FoundationReleaseWorkV3 *work = [self enter:input[@"runtimeToken"] current:c];
  FoundationDebugModuleStoreV3 *physical = [FoundationDebugModuleStoreV3 new];
  @try {
    return
        [FSR3Network
            withTransferReadForIdentity:c.identity
                                  fence:c.fence
                               moduleId:@"host-release"
                                 handle:input[@"transferHandle"]
                                   work:^id(NSInputStream *stream,
                                            FoundationNetworkTransferInfoV3 *info) {
                                     FSR3Require(info.size == FoundationResourceUIntV3(
                                                                  selected[@"size"], 0) &&
                                                     [info.sha256 isEqual:selected[@"sha256"]],
                                                 @"E_RELEASE_INVENTORY");
                                     return
                                         [physical withModuleAccess:input[@"moduleLockToken"]
                                                               work:
                                                                   ^id(dispatch_block_t held) {
                                                                     return
                                                                         [physical copyIntoStage:
                                                                                       stage
                                                                                    relativePath:
                                                                                        input
                                                                                            [@"filePath"]
                                                                                           input:
                                                                                               stream
                                                                                            size:
                                                                                                info.size
                                                                                          sha256:
                                                                                              info.sha256
                                                                                      assertHeld:
                                                                                          held
                                                                                         publish:
                                                                                             ^id(dispatch_block_t
                                                                                                     commit) {
                                                                                               [info
                                                                                                   checkpoint];
                                                                                               [work
                                                                                                   checkpoint];
                                                                                               return [FSR3Authority withCurrentIdentity:
                                                                                                                         c.identity
                                                                                                                                   fence:
                                                                                                                                       c.fence
                                                                                                                                    work:
                                                                                                                                        ^id(FoundationResourceSessionScopeV3
                                                                                                                                                *
                                                                                                                                                    scope) {
                                                                                                                                          [scope
                                                                                                                                              requireCurrentProducerForDomain:
                                                                                                                                                  @"network"
                                                                                                                                                                     moduleId:
                                                                                                                                                                         @"host-release"];
                                                                                                                                          [work
                                                                                                                                              checkpoint];
                                                                                                                                          held();
                                                                                                                                          [info withLivePublication:^id {
                                                                                                                                            return [work
                                                                                                                                                withLivePublication:
                                                                                                                                                    ^id {
                                                                                                                                                      commit();
                                                                                                                                                      return nil;
                                                                                                                                                    }];
                                                                                                                                          }];
                                                                                                                                          return @{
                                                                                                                                            @"protocolVersion" :
                                                                                                                                                @3,
                                                                                                                                            @"size" :
                                                                                                                                                @(info.size),
                                                                                                                                            @"sha256" :
                                                                                                                                                info.sha256
                                                                                                                                          };
                                                                                                                                        }];
                                                                                             }];
                                                                   }];
                                   }];
  } @finally {
    [work close];
  }
}
@end
@implementation FoundationReleaseRuntimeV3 (Script)
- (BOOL)evaluate:(NSDictionary *)input {
  FoundationResourceExactV3(input, @[
    @"protocolVersion", @"runtimeToken", @"current", @"moduleLockToken", @"launch", @"namespace",
    @"moduleId", @"artifactId", @"relativePath"
  ]);
  FSR3Require(FoundationResourceUIntV3(input[@"protocolVersion"], 0) == 3, @"E_INVALID_REQUEST");
  FoundationReleaseCurrentV3 *c = [FoundationReleaseCurrentV3 parse:input[@"current"]];
  NSString *module = input[@"moduleId"], *namespacePath = input[@"namespace"],
           *artifact = input[@"artifactId"], *relative = input[@"relativePath"];
  FSR3Require(FSR3Match(module, @"^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$") &&
                  [namespacePath isEqual:[@"release/" stringByAppendingString:module]] &&
                  FSR3Match(artifact, @"^sha256:[a-f0-9]{64}$") &&
                  [relative isKindOfClass:NSString.class] && relative.length <= 1024,
              @"E_RELEASE_PATH");
  for (NSString *part in [relative componentsSeparatedByString:@"/"])
    FSR3Require(FSR3Match(part, @"^[A-Za-z0-9_][A-Za-z0-9._-]{0,255}$") && ![part isEqual:@"."] &&
                    ![part isEqual:@".."],
                @"E_RELEASE_PATH");
  NSDictionary *config = [FSR3Policy releaseConfigurationForEnvironment:c.identity.environment],
               *launch = input[@"launch"];
  FSR3Require([FSR3Hash(FoundationResourceJsonBytesV3(config[@"scope"], 1048576))
                  isEqual:launch[@"scopeKey"]] &&
                  FSR3Evaluate && self.caller,
              @"E_RELEASE_SCOPE");
  FoundationReleaseWorkV3 *work = [self enter:input[@"runtimeToken"] current:c];
  NSString *token = input[@"moduleLockToken"] == NSNull.null ? nil : input[@"moduleLockToken"];
  FoundationDebugModuleStoreV3 *physical = [FoundationDebugModuleStoreV3 new];
  __block NSUInteger inventorySize = 0;
  @try {
    NSData *bytes = [physical
        withModuleAccess:token
                    work:^id(dispatch_block_t held) {
                      held();
                      [work checkpoint];
                      NSData *bytes = [physical
                          readScriptBytes:[NSString
                                              stringWithFormat:@"installed/%@/%@/%@", namespacePath,
                                                               [artifact substringFromIndex:7],
                                                               relative]];
                      NSDictionary *manifest =
                          [FSR3Policy assertArtifactFileInNamespace:namespacePath
                                                           moduleId:module
                                                         artifactId:artifact
                                                       relativePath:relative
                                                         actualSize:bytes.length
                                                       actualSha256:FSR3Hash(bytes)];
                      inventorySize = [manifest[@"files"] count];
                      FSR3Require([manifest[@"bundleFormat"] isEqual:@"repack-federation-js"],
                                  @"E_RELEASE_SCRIPT_FORMAT");
                      NSString *text = [[NSString alloc] initWithData:bytes
                                                             encoding:NSUTF8StringEncoding];
                      FSR3Require(
                          text && [[text dataUsingEncoding:NSUTF8StringEncoding] isEqual:bytes] &&
                              [text rangeOfString:[NSString stringWithFormat:@"%C", (unichar)0]]
                                      .location == NSNotFound,
                          @"E_RELEASE_SCRIPT_FORMAT");
                      held();
                      return bytes;
                    }];
    [FSR3Authority withCurrentReleaseIdentity:c.identity
                                        fence:c.fence
                                       launch:launch
                                         work:^id(FoundationResourceSessionScopeV3 *scope) {
                                           [scope requireCurrentProducerForDomain:@"network"
                                                                         moduleId:@"host-release"];
                                           [FSR3Policy authorizeInstalledModule:module];
                                           [work checkpoint];
                                           [work consumeExecutionLaunch:
                                                     [[NSString alloc]
                                                         initWithData:FoundationResourceJsonBytesV3(
                                                                          launch, 1048576)
                                                             encoding:NSUTF8StringEncoding]
                                                                 module:module
                                                               artifact:artifact
                                                                   path:relative
                                                          inventorySize:inventorySize];
                                           return nil;
                                         }];
    [work checkpoint];
    id evaluated = FSR3Evaluate(
        self.caller, bytes,
        [NSString stringWithFormat:@"foundation-release3://%@/%@/%@", module, artifact, relative]);
    FSR3Require([evaluated isEqual:@YES], @"E_RELEASE_EVALUATION");
    return YES;
  } @finally {
    [work close];
  }
}
@end
