#import "FoundationInstalledModulePolicyV3.h"
#import <FoundationNativeStorage/FoundationResourceJsonV3.h>
#import <FoundationNativeStorage/FoundationRecoverableMetadataCommit.h>
#import <Security/Security.h>
static void FHP3Require(BOOL ok) {
  if (!ok)
    @throw [NSException exceptionWithName:@"FoundationHostModulePolicy"
                                   reason:@"E_MODULE_NOT_AUTHORIZED"
                                 userInfo:nil];
}
static BOOL FHP3Match(id value, NSString *pattern) {
  if (![value isKindOfClass:NSString.class])
    return NO;
  NSRange r = [value rangeOfString:pattern options:NSRegularExpressionSearch];
  return r.location == 0 && r.length == [value length];
}
static NSDictionary *FHP3Asset(NSString *name) {
  NSString *path = [NSBundle.mainBundle pathForResource:name ofType:@"json"];
  FHP3Require(path != nil);
  NSData *bytes = [NSData dataWithContentsOfFile:path options:NSDataReadingMappedIfSafe error:nil];
  FHP3Require(bytes.length > 0 && bytes.length <= 1048576);
  id value = FoundationResourceParseJsonV3(bytes, 1048576);
  FHP3Require([value isKindOfClass:NSDictionary.class]);
  return value;
}
static NSDictionary *FHP3Compatibility(BOOL production) {
  NSDictionary *c = FHP3Asset(@"native-runtime-compatibility");
  FoundationResourceExactV3(c, @[
    @"schemaVersion", @"platform", @"engineId", @"bundleFormat", @"runtimeId",
    @"basePackageFingerprint", @"profile", @"runtimeScope"
  ]);
  FHP3Require(FoundationResourceUIntV3(c[@"schemaVersion"], 0) == 1 &&
              [c[@"platform"] isEqual:@"ios"] && [c[@"runtimeScope"] isEqual:@"build-inputs"] &&
              [@[ @"production", @"module-acceptance" ] containsObject:c[@"profile"]] &&
              FHP3Match(c[@"runtimeId"], @"^ios:sha256:[a-f0-9]{64}$") &&
              FHP3Match(c[@"basePackageFingerprint"], @"^[a-f0-9]{64}$"));
  if (production)
    FHP3Require([c[@"profile"] isEqual:@"production"]);
  return c;
}
static NSString *FHP3Root(void) {
  return [FMCCanonicalContainerBase(
      NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, YES)
          .firstObject) stringByAppendingPathComponent:@"foundation"];
}
static NSString *FHP3Checked(NSString *relative) {
  NSString *file = FHP3Root();
  FMCCheckDirectory(file, YES);
  for (NSString *part in [relative componentsSeparatedByString:@"/"]) {
    FHP3Require(FHP3Match(part, @"^[A-Za-z0-9_][A-Za-z0-9._-]{0,255}$") && ![part isEqual:@"."] &&
                ![part isEqual:@".."]);
    file = [file stringByAppendingPathComponent:part];
    struct stat st;
    if (lstat(file.fileSystemRepresentation, &st) != 0) {
      FHP3Require(errno == ENOENT);
      return nil;
    }
    FHP3Require(!S_ISLNK(st.st_mode) && st.st_uid == geteuid());
  }
  return file;
}
static NSArray *FHP3Names(NSString *relative) {
  NSString *file = FHP3Checked(relative);
  if (!file)
    return @[];
  FMCCheckDirectory(file, NO);
  NSArray *names = [NSFileManager.defaultManager contentsOfDirectoryAtPath:file error:nil];
  FHP3Require(names && names.count <= 256);
  return [names sortedArrayUsingSelector:@selector(compare:)];
}
static NSData *FHP3Read(NSString *relative) {
  NSString *file = FHP3Checked(relative);
  FHP3Require(file != nil);
  int fd = open(file.fileSystemRepresentation, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC);
  FHP3Require(fd >= 0);
  @try {
    struct stat before, after, named;
    FHP3Require(fstat(fd, &before) == 0 && S_ISREG(before.st_mode) && before.st_nlink == 1 &&
                before.st_uid == geteuid() && before.st_size > 0 && before.st_size <= 524288);
    NSMutableData *bytes = [NSMutableData dataWithLength:(NSUInteger)before.st_size];
    NSUInteger offset = 0;
    while (offset < bytes.length) {
      ssize_t n = read(fd, (uint8_t *)bytes.mutableBytes + offset, bytes.length - offset);
      if (n < 0 && errno == EINTR)
        continue;
      FHP3Require(n > 0);
      offset += (NSUInteger)n;
    }
    uint8_t extra;
    NSString *again = FHP3Checked(relative);
    FHP3Require(read(fd, &extra, 1) == 0 && fstat(fd, &after) == 0 && again &&
                lstat(again.fileSystemRepresentation, &named) == 0 &&
                before.st_dev == after.st_dev && before.st_ino == after.st_ino &&
                before.st_size == after.st_size &&
                before.st_mtimespec.tv_sec == after.st_mtimespec.tv_sec &&
                before.st_mtimespec.tv_nsec == after.st_mtimespec.tv_nsec &&
                before.st_ctimespec.tv_sec == after.st_ctimespec.tv_sec &&
                before.st_ctimespec.tv_nsec == after.st_ctimespec.tv_nsec &&
                before.st_dev == named.st_dev && before.st_ino == named.st_ino);
    return bytes;
  } @finally {
    close(fd);
  }
}
@interface FoundationInstalledModulePolicyV3 ()
@property BOOL internalHost;
@property BOOL production;
@property NSSet<NSString *> *known;
@property NSDictionary *declarations;
@property NSDictionary *keys;
@property NSDictionary *releaseService;
@property NSArray<NSDictionary *> *rules;
- (BOOL)validOrigin:(NSURLComponents *)origin;
- (void)authorizeDeclaration:(NSString *)module;
- (NSDictionary *)verified:(NSString *)module
                  artifact:(NSString *)artifact
                  relative:(NSString *)relative;
@end
@implementation FoundationInstalledModulePolicyV3
+ (instancetype)policyWithInternalHost:(BOOL)internalHost production:(BOOL)production {
  FHP3Require(!production || !internalHost);
  static FoundationInstalledModulePolicyV3 *policy;
  @synchronized(self) {
    if (policy) {
      FHP3Require(policy.internalHost == internalHost && policy.production == production);
      return policy;
    }
    policy = [[self alloc] initWithInternalHost:internalHost production:production];
    return policy;
  }
}
- (instancetype)initWithInternalHost:(BOOL)internalHost production:(BOOL)production {
  if ((self = [super init])) {
    _internalHost = internalHost;
    _production = production;
    NSDictionary *host = FHP3Asset(@"native-host-manifest");
    FoundationResourceExactV3(host, @[
      @"schemaVersion", @"hostModules", @"internalModules", @"artifactPublicKeys",
      @"controlServices"
    ]);
    FHP3Require(FoundationResourceUIntV3(host[@"schemaVersion"], 0) == 1);
    NSMutableSet *known = [NSMutableSet new];
    for (NSString *name in _internalHost ? @[ @"hostModules", @"internalModules" ]
                                         : @[ @"hostModules" ]) {
      NSArray *rows = host[name];
      FHP3Require([rows isKindOfClass:NSArray.class] && rows.count <= 128);
      for (NSString *module in rows) {
        FHP3Require(FHP3Match(module, @"^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$") &&
                    ![known containsObject:module]);
        [known addObject:module];
      }
    }
    _known = [known copy];
    BOOL diagnosticFixtures =
        _internalHost && [host[@"internalModules"] containsObject:@"host-native-diagnostics"];
    NSDictionary *decl = FHP3Asset(@"host-modules");
    FoundationResourceExactV3(decl, @[ @"schemaVersion", @"modules" ]);
    FHP3Require(FoundationResourceUIntV3(decl[@"schemaVersion"], 0) == 1 &&
                [decl[@"modules"] isKindOfClass:NSDictionary.class]);
    _declarations = decl[@"modules"];
    NSDictionary *acceptance = FHP3Asset(@"module-host-acceptance");
    NSMutableDictionary *keys = [NSMutableDictionary new];
    NSMutableArray *rules = [NSMutableArray new];
    if (_internalHost) {
      if ([acceptance[@"enabled"] isEqual:@YES]) {
        NSDictionary *raw = acceptance[@"release"][@"artifactPublicKeys"];
        FHP3Require([raw isKindOfClass:NSDictionary.class] && raw.count > 0 && raw.count <= 8);
        [keys addEntriesFromDictionary:raw];
      }
      if (diagnosticFixtures) {
        NSString *key = FHP3Asset(@"installationFixture")[@"ios"][@"publicKey"];
        FHP3Require([key isKindOfClass:NSString.class] && key.length > 0);
        keys[@"diagnostic-only"] = key;
      }
      void (^addRules)(NSString *, NSDictionary *, NSString *) = ^(
          NSString *module, NSDictionary *configuration, NSString *provision) {
        NSDictionary *scope = configuration[@"scope"];
        for (NSString *key in @[ @"appId", @"environment", @"channel" ])
          FHP3Require(FHP3Match(scope[key], @"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$"));
        NSURLComponents *origin = [NSURLComponents componentsWithString:configuration[@"origin"]];
        FHP3Require([self validOrigin:origin]);
        NSString *suffix = [module isEqual:@"host-configuration"] ? @"configs" : @"upgrades";
        NSString *path = [NSString
            stringWithFormat:@"/v1/apps/%@/environments/%@/channels/%@/%@/current", scope[@"appId"],
                             scope[@"environment"], scope[@"channel"], suffix];
        [rules addObject:@{
          @"module" : module,
          @"origin" : origin.URL,
          @"path" : path,
          @"query" : @YES
        }];
        NSURLComponents *endpoint = [NSURLComponents componentsWithString:provision];
        FHP3Require(endpoint && [endpoint.path isEqual:@"/provision"] && endpoint.query == nil &&
                    endpoint.fragment == nil && endpoint.user == nil && endpoint.password == nil);
        endpoint.path = @"/";
        FHP3Require([self validOrigin:endpoint]);
        [rules addObject:@{
          @"module" : module,
          @"origin" : endpoint.URL,
          @"path" : @"/provision",
          @"query" : @NO
        }];
      };
      if ([acceptance[@"enabled"] isEqual:@YES]) {
        NSMutableDictionary *c = [acceptance[@"configuration"] mutableCopy];
        c[@"scope"] = acceptance[@"scope"];
        addRules(@"host-configuration", c,
                 [c[@"provisionOrigin"] stringByAppendingString:@"/provision"]);
      } else if (diagnosticFixtures) {
        NSDictionary *c = FHP3Asset(@"configFixture");
        FHP3Require([c[@"enabled"] isKindOfClass:NSNumber.class] &&
                    CFGetTypeID((__bridge CFTypeRef)c[@"enabled"]) == CFBooleanGetTypeID());
        if ([c[@"enabled"] isEqual:@YES])
          addRules(@"host-configuration", c, c[@"provisionUrl"]);
      }
      if (diagnosticFixtures) {
        NSDictionary *u = FHP3Asset(@"upgradeFixture");
        FHP3Require([u[@"enabled"] isKindOfClass:NSNumber.class] &&
                    CFGetTypeID((__bridge CFTypeRef)u[@"enabled"]) == CFBooleanGetTypeID());
        if ([u[@"enabled"] isEqual:@YES])
          addRules(@"host-upgrade", u, u[@"provisionUrl"]);
      }
    }
    NSDictionary *compiledKeys = host[@"artifactPublicKeys"];
    FHP3Require([compiledKeys isKindOfClass:NSDictionary.class] && compiledKeys.count <= 8);
    for (NSString *name in compiledKeys) {
      FHP3Require(FHP3Match(name, @"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$") &&
                  [compiledKeys[name] isKindOfClass:NSString.class]);
      FHP3Require(keys[name] == nil || [keys[name] isEqual:compiledKeys[name]]);
      keys[name] = compiledKeys[name];
    }
    NSDictionary *services = host[@"controlServices"];
    FHP3Require([services isKindOfClass:NSDictionary.class]);
    for (NSString *name in services) {
      FHP3Require([@[ @"configuration", @"upgrade", @"release" ] containsObject:name]);
      NSDictionary *c = services[name];
      FoundationResourceExactV3(c, @[ @"scope", @"origin", @"provisionOrigin" ]);
      NSDictionary *scope = c[@"scope"];
      for (NSString *key in @[ @"appId", @"environment", @"channel" ])
        FHP3Require(FHP3Match(scope[key], @"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$"));
      NSURLComponents *origin = [NSURLComponents componentsWithString:c[@"origin"]],
                      *provision = [NSURLComponents componentsWithString:c[@"provisionOrigin"]];
      FHP3Require([self validOrigin:origin] && [self validOrigin:provision]);
      if ([name isEqual:@"release"]) {
        FoundationResourceExactV3(scope, @[ @"appId", @"environment", @"channel" ]);
        FHP3Require(
            [@[ @"development", @"staging", @"production" ] containsObject:scope[@"environment"]] &&
            [known containsObject:@"host-release"]);
        _releaseService =
            FoundationResourceParseJsonV3(FoundationResourceJsonBytesV3(c, 524288), 524288);
        continue;
      }
      NSString *module = [name isEqual:@"configuration"] ? @"host-configuration" : @"host-upgrade",
               *suffix = [name isEqual:@"configuration"] ? @"configs" : @"upgrades";
      [rules addObject:@{
        @"module" : module,
        @"origin" : origin.URL,
        @"path" : [NSString stringWithFormat:@"/v1/apps/%@/environments/%@/channels/%@/%@/current",
                                             scope[@"appId"], scope[@"environment"],
                                             scope[@"channel"], suffix],
        @"query" : @YES
      }];
      [rules addObject:@{
        @"module" : module,
        @"origin" : provision.URL,
        @"path" : @"/provision",
        @"query" : @NO
      }];
    }
    _keys = [keys copy];
    _rules = [rules copy];
  }
  return self;
}
- (BOOL)validOrigin:(NSURLComponents *)origin {
  return origin && origin.URL && origin.host.length > 0 &&
         (origin.path.length == 0 || [origin.path isEqual:@"/"]) && origin.user == nil &&
         origin.password == nil && origin.query == nil && origin.fragment == nil &&
         ([origin.scheme isEqual:@"https"] ||
          _internalHost && [origin.scheme isEqual:@"http"] &&
              [@[ @"localhost", @"127.0.0.1" ] containsObject:origin.host]);
}
- (void)authorizeDeclaration:(NSString *)module {
  FHP3Require(FHP3Match(module, @"^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$"));
  NSDictionary *declaration = _declarations[module];
  FHP3Require(declaration != nil);
  FoundationResourceExactV3(declaration,
                            @[ @"runtimeIdentity", @"expose", @"entryRoute", @"usages" ]);
  FHP3Require([declaration[@"runtimeIdentity"] hasPrefix:[module stringByAppendingString:@":"]] &&
              [declaration[@"expose"] isEqual:@"./App"] &&
              [declaration[@"entryRoute"] isEqual:@"App"]);
}
- (NSDictionary *)verifySignedArtifact:(NSDictionary *)candidate {
  NSDictionary *signedArtifact =
      FoundationResourceParseJsonV3(FoundationResourceJsonBytesV3(candidate, 524288), 524288);
  FoundationResourceExactV3(signedArtifact, @[ @"manifest", @"signature" ]);
  NSDictionary *manifest = signedArtifact[@"manifest"], *signature = signedArtifact[@"signature"];
  [self authorizeDeclaration:manifest[@"moduleId"]];
  FoundationResourceExactV3(signature, @[ @"algorithm", @"keyId", @"value" ]);
  FHP3Require(_declarations[manifest[@"moduleId"]] != nil &&
              [manifest[@"platform"] isEqual:@"ios"] &&
              FHP3Match(manifest[@"artifactId"], @"^sha256:[a-f0-9]{64}$") &&
              FoundationResourceUIntV3(manifest[@"schemaVersion"], 0) == 1 &&
              [signature[@"algorithm"] isEqual:@"ecdsa-p256-sha256"]);
  NSMutableDictionary *unsignedManifest = [manifest mutableCopy];
  [unsignedManifest removeObjectForKey:@"artifactId"];
  FHP3Require([FMCHash(FoundationResourceJsonBytesV3(unsignedManifest, 524288))
      isEqual:[manifest[@"artifactId"] substringFromIndex:7]]);
  NSString *encoded = _keys[signature[@"keyId"]];
  FHP3Require([encoded isKindOfClass:NSString.class] && encoded.length <= 256);
  NSData *spki = [[NSData alloc] initWithBase64EncodedString:encoded options:0],
         *der = [[NSData alloc] initWithBase64EncodedString:signature[@"value"] options:0];
  uint8_t prefix[] = {0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01,
                      0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00};
  FHP3Require(spki.length == 91 && memcmp(spki.bytes, prefix, sizeof(prefix)) == 0 &&
              ((const uint8_t *)spki.bytes)[26] == 4 && der.length >= 8 && der.length <= 80);
  CFErrorRef error = NULL;
  SecKeyRef key = SecKeyCreateWithData(
      (__bridge CFDataRef)[spki subdataWithRange:NSMakeRange(26, 65)], (__bridge CFDictionaryRef) @{
        (__bridge id)kSecAttrKeyType : (__bridge id)kSecAttrKeyTypeECSECPrimeRandom,
        (__bridge id)kSecAttrKeyClass : (__bridge id)kSecAttrKeyClassPublic,
        (__bridge id)kSecAttrKeySizeInBits : @256
      },
      &error);
  if (error)
    CFRelease(error);
  FHP3Require(key != NULL);
  BOOL valid =
      SecKeyVerifySignature(key, kSecKeyAlgorithmECDSASignatureMessageX962SHA256,
                            (__bridge CFDataRef)FoundationResourceJsonBytesV3(manifest, 524288),
                            (__bridge CFDataRef)der, NULL);
  CFRelease(key);
  FHP3Require(valid);
  NSDictionary *compat = FHP3Compatibility(self.production);
  FHP3Require([manifest[@"runtimeScope"] isEqual:@"build-inputs"]);
  for (NSString *field in
       @[ @"platform", @"engineId", @"bundleFormat", @"runtimeId", @"basePackageFingerprint" ])
    FHP3Require([compat[field] isEqual:manifest[field]]);

  NSArray *files = manifest[@"files"];
  FHP3Require([files isKindOfClass:NSArray.class] && files.count > 0 && files.count <= 4096);
  NSMutableSet *names = [NSMutableSet new];
  uint64_t total = 0;
  for (NSDictionary *file in files) {
    FoundationResourceExactV3(file, @[ @"path", @"size", @"sha256" ]);
    NSString *path = file[@"path"];
    FHP3Require([path isKindOfClass:NSString.class] && path.length <= 1024 &&
                ![names containsObject:path.lowercaseString]);
    for (NSString *part in [path componentsSeparatedByString:@"/"])
      FHP3Require(FHP3Match(part, @"^[A-Za-z0-9_][A-Za-z0-9._-]{0,255}$") && ![part isEqual:@"."] &&
                  ![part isEqual:@".."]);
    [names addObject:path.lowercaseString];
    uint64_t size = FoundationResourceUIntV3(file[@"size"], 0);
    FHP3Require(size <= 536870912 && total <= 536870912 - size &&
                FHP3Match(file[@"sha256"], @"^[a-f0-9]{64}$"));
    total += size;
  }
  return manifest;
}
- (NSDictionary *)verified:(NSString *)module
                  artifact:(NSString *)artifact
                  relative:(NSString *)relative {
  @try {
    NSData *raw = FHP3Read(relative);
    NSDictionary *manifest = [self verifySignedArtifact:FoundationResourceParseJsonV3(raw, 524288)];
    FHP3Require([manifest[@"moduleId"] isEqual:module] &&
                [manifest[@"artifactId"] isEqual:[@"sha256:" stringByAppendingString:artifact]] &&
                [FHP3Read(relative) isEqual:raw]);
    return manifest;
  } @catch (NSException *e) {
    return nil;
  }
}

- (void)authorizeInstalledModule:(NSString *)module {
  FHP3Require(FHP3Match(module, @"^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$"));
  if ([_known containsObject:module])
    return;
  [self authorizeDeclaration:module];
  FHP3Require(_keys.count > 0);
  __block NSUInteger budget = 0;
  BOOL (^installed)(NSString *) = ^BOOL(NSString *namespacePath) {
    for (NSString *artifact in FHP3Names([@"installed/" stringByAppendingString:namespacePath])) {
      FHP3Require(++budget <= 512 && FHP3Match(artifact, @"^[a-f0-9]{64}$"));
      NSString *relative = [NSString
          stringWithFormat:@"installed/%@/%@/signed-artifact.json", namespacePath, artifact];
      if ([self verified:module artifact:artifact relative:relative])
        return YES;
    }
    return NO;
  };
  if (installed(module) || installed([@"release/" stringByAppendingString:module]))
    return;
  if (_internalHost)
    for (NSString *session in FHP3Names(@"installed/debug")) {
      FHP3Require(++budget <= 512 && FHP3Match(session, @"^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$"));
      if (installed([NSString stringWithFormat:@"debug/%@/%@", session, module]))
        return;
    }
  FHP3Require(NO);
}
- (NSDictionary *)releaseConfigurationForEnvironment:(NSString *)environment {
  FHP3Require(_releaseService && [_releaseService[@"scope"][@"environment"] isEqual:environment]);
  return FoundationResourceParseJsonV3(FoundationResourceJsonBytesV3(_releaseService, 524288),
                                       524288);
}
- (NSDictionary *)authorizeReleaseDownload:(NSDictionary *)signedArtifact
                                  filePath:(NSString *)filePath
                                       url:(NSURL *)url
                               environment:(NSString *)environment {
  NSDictionary *config = [self releaseConfigurationForEnvironment:environment];
  NSDictionary *manifest = [self verifySignedArtifact:signedArtifact];
  NSURLComponents *expected = [NSURLComponents componentsWithString:config[@"origin"]];
  expected.path = [NSString
      stringWithFormat:@"/v1/blobs/%@/%@", config[@"scope"][@"appId"], manifest[@"artifactId"]];
  expected.queryItems = @[ [NSURLQueryItem queryItemWithName:@"path" value:filePath] ];
  NSURLComponents *input = [NSURLComponents componentsWithURL:url resolvingAgainstBaseURL:NO];
  NSArray<NSURLQueryItem *> *query = input.queryItems;
  NSNumber *actualPort = input.port ?: @([input.scheme isEqual:@"https"] ? 443 : 80),
           *expectedPort = expected.port ?: @([expected.scheme isEqual:@"https"] ? 443 : 80);
  FHP3Require([input.scheme isEqual:expected.scheme] && [input.host isEqual:expected.host] &&
              [actualPort isEqual:expectedPort] &&
              [input.percentEncodedPath isEqual:expected.percentEncodedPath] && input.user == nil &&
              input.password == nil && input.fragment == nil && query.count == 1 &&
              [query.firstObject.name isEqual:@"path"] &&
              [query.firstObject.value isEqual:filePath]);
  for (NSDictionary *file in manifest[@"files"])
    if ([file[@"path"] isEqual:filePath])
      return file;
  FHP3Require(NO);
  return nil;
}
- (BOOL)allowsModuleId:(NSString *)module url:(NSURL *)url method:(NSString *)method {
  if (![module isEqual:@"host-release"])
    return [self allowsModuleId:module url:url];
  if (!_releaseService)
    return NO;
  NSDictionary *scope = _releaseService[@"scope"];
  NSURLComponents *expected =
      [NSURLComponents componentsWithString:_releaseService[@"provisionOrigin"]];
  expected.path = @"/provision";
  if ([method isEqual:@"GET"] && [expected.URL.absoluteString isEqual:url.absoluteString])
    return YES;
  if (![method isEqual:@"POST"])
    return NO;
  for (NSString *action in @[ @"resolve", @"health" ]) {
    expected = [NSURLComponents componentsWithString:_releaseService[@"origin"]];
    expected.path = [NSString stringWithFormat:@"/v1/apps/%@/environments/%@/%@", scope[@"appId"],
                                               scope[@"environment"], action];
    if ([expected.URL.absoluteString isEqual:url.absoluteString])
      return YES;
  }
  return NO;
}
- (BOOL)allowsModuleId:(NSString *)module
                   url:(NSURL *)url
                method:(NSString *)method
                  body:(NSString *)body {
  if (![module isEqual:@"host-release"])
    return [self allowsModuleId:module url:url method:method];
  if (![self allowsModuleId:module url:url method:method])
    return NO;
  if ([method isEqual:@"GET"])
    return body == nil;
  @try {
    NSDictionary *input =
        FoundationResourceParseJsonV3([body dataUsingEncoding:NSUTF8StringEncoding], 1048576);
    return [input[@"channel"] isEqual:_releaseService[@"scope"][@"channel"]];
  } @catch (NSException *e) {
    return NO;
  }
}
- (BOOL)allowsModuleId:(NSString *)module url:(NSURL *)url {
  NSURLComponents *input = [NSURLComponents componentsWithURL:url resolvingAgainstBaseURL:NO];
  if (input.user || input.password || input.fragment)
    return NO;
  for (NSDictionary *rule in _rules) {
    NSURLComponents *origin = [NSURLComponents componentsWithURL:rule[@"origin"]
                                         resolvingAgainstBaseURL:NO];
    NSNumber *port = input.port ?: @([input.scheme isEqual:@"https"] ? 443 : 80),
             *expected = origin.port ?: @([origin.scheme isEqual:@"https"] ? 443 : 80);
    if (![rule[@"module"] isEqual:module] || ![origin.scheme isEqual:input.scheme] ||
        ![origin.host isEqual:input.host] || ![port isEqual:expected] ||
        ![rule[@"path"] isEqual:input.percentEncodedPath])
      continue;
    if (![rule[@"query"] boolValue])
      return input.query == nil;
    NSArray *items = input.queryItems;
    if (items.count != 2)
      return NO;
    NSMutableDictionary *query = [NSMutableDictionary new];
    for (NSURLQueryItem *item in items) {
      if (query[item.name] || item.value == nil)
        return NO;
      query[item.name] = item.value;
    }
    return query.count == 2 && [query[@"platform"] isEqual:@"ios"] &&
           FHP3Match(query[@"runtimeId"], @"^ios:sha256:[a-f0-9]{64}$");
  }
  return NO;
}
- (NSDictionary *)assertArtifactFileInNamespace:(NSString *)namespacePath
                                       moduleId:(NSString *)module
                                     artifactId:(NSString *)artifactId
                                   relativePath:(NSString *)relative
                                     actualSize:(uint64_t)actualSize
                                   actualSha256:(NSString *)actualSHA {
  FoundationInstalledModulePolicyV3 *policy = self;
  FHP3Require(
      policy.declarations[module] != nil &&
      ([namespacePath isEqual:module] ||
       [namespacePath isEqual:[@"release/" stringByAppendingString:module]] ||
       policy.internalHost &&
           FHP3Match(
               namespacePath,
               [NSString stringWithFormat:@"^debug/[A-Za-z0-9][A-Za-z0-9._-]{0,255}/%@$",
                                          [NSRegularExpression escapedPatternForString:module]])));
  FHP3Require(FHP3Match(artifactId, @"^sha256:[a-f0-9]{64}$") &&
              FHP3Match(actualSHA, @"^[a-f0-9]{64}$"));
  for (NSString *part in [relative componentsSeparatedByString:@"/"])
    FHP3Require(FHP3Match(part, @"^[A-Za-z0-9_][A-Za-z0-9._-]{0,255}$") && ![part isEqual:@"."] &&
                ![part isEqual:@".."]);
  NSString *artifact = [artifactId substringFromIndex:7];
  NSDictionary *manifest =
      [policy verified:module
              artifact:artifact
              relative:[NSString stringWithFormat:@"installed/%@/%@/signed-artifact.json",
                                                  namespacePath, artifact]];
  FHP3Require(manifest != nil);
  NSDictionary *compat = FHP3Asset(@"native-runtime-compatibility");
  for (NSString *field in
       @[ @"platform", @"engineId", @"bundleFormat", @"runtimeId", @"basePackageFingerprint" ])
    FHP3Require([compat[field] isEqual:manifest[field]]);
  NSArray *files = manifest[@"files"];
  FHP3Require([files isKindOfClass:NSArray.class] && files.count > 0 && files.count <= 4096);
  NSDictionary *found = nil;
  for (NSDictionary *file in files) {
    FoundationResourceExactV3(file, @[ @"path", @"size", @"sha256" ]);
    if ([file[@"path"] isEqual:relative]) {
      FHP3Require(found == nil);
      found = file;
    }
  }
  FHP3Require(found && FoundationResourceUIntV3(found[@"size"], 0) == actualSize &&
              [found[@"sha256"] isEqual:actualSHA]);
  return manifest;
}

@end
