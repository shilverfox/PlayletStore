#import "FoundationDebugHostInternal.h"
#import <FoundationNativeStorage/FoundationResourceJsonV3.h>
static FoundationInstalledModulePolicyV3 *policy;
static void (^changed)(NSDictionary *);
static void fail(NSString *code) {
  @throw [NSException exceptionWithName:@"FoundationDevtools" reason:code userInfo:nil];
}
BOOL FoundationDebugHostAvailable(void) {
#if DEBUG
  @synchronized(FoundationInstalledModulePolicyV3.class) {
    return policy != nil &&
           [NSBundle.mainBundle.infoDictionary[@"FoundationInternalHost"] boolValue];
  }
#else
  return NO;
#endif
}
void FoundationDebugRequireHost(void) {
  if (!FoundationDebugHostAvailable())
    fail(@"E_NOT_INTERNAL");
}
void FoundationDebugConfigureHost(BOOL internalHost, FoundationInstalledModulePolicyV3 *value,
                                  void (^callback)(NSDictionary *)) {
#if DEBUG
  if (!internalHost || !value || !callback ||
      ![NSBundle.mainBundle.infoDictionary[@"FoundationInternalHost"] boolValue])
    fail(@"E_NOT_INTERNAL");
  @synchronized(FoundationInstalledModulePolicyV3.class) {
    if (policy)
      fail(@"E_DEBUG_HOST_CONFIGURED");
    policy = value;
    changed = [callback copy];
  }
#else
  fail(@"E_NOT_INTERNAL");
#endif
}
FoundationInstalledModulePolicyV3 *FoundationDebugInstalledPolicy(void) {
  FoundationDebugRequireHost();
  return policy;
}
void FoundationDebugSnapshotChanged(NSDictionary *snapshot) {
  FoundationDebugRequireHost();
  changed(snapshot);
}
NSDictionary *FoundationDebugAsset(NSString *name) {
  NSString *path = [NSBundle.mainBundle pathForResource:name.stringByDeletingPathExtension
                                                 ofType:name.pathExtension];
  NSFileHandle *handle = [NSFileHandle fileHandleForReadingAtPath:path];
  if (!handle)
    fail(@"E_DEBUG_CONFIGURATION");
  NSData *data;
  @try {
    data = [handle readDataOfLength:1048577];
  } @finally {
    [handle closeFile];
  }
  id value = FoundationResourceParseJsonV3(data, 1048576);
  if (![value isKindOfClass:NSDictionary.class])
    fail(@"E_DEBUG_CONFIGURATION");
  return value;
}
NSDictionary *FoundationDebugConfiguration(void) {
  FoundationDebugRequireHost();
  NSDictionary *input = FoundationDebugAsset(@"native-devtools.json");
  FoundationResourceExactV3(input, @[
    @"schemaVersion", @"appId", @"sdkVersion", @"sdkCapabilities", @"trustedSessionOrigins",
    @"trustedArtifactOrigins", @"artifactBaseUrls", @"identities", @"allowLoopbackHttp"
  ]);
  if (FoundationResourceUIntV3(input[@"schemaVersion"], 1) != 1 ||
      ![input[@"appId"] isEqual:NSBundle.mainBundle.bundleIdentifier])
    fail(@"E_DEBUG_CONFIGURATION");
  NSDictionary *descriptor = FoundationDebugAsset(@"native-runtime-compatibility.json");
  if (![descriptor[@"platform"] isEqual:@"ios"] ||
      ![descriptor[@"runtimeScope"] isEqual:@"build-inputs"] ||
      ![descriptor[@"bundleFormat"] isEqual:@"repack-federation-js"])
    fail(@"E_DEBUG_RUNTIME_COMPATIBILITY");
  NSMutableDictionary *host = [NSMutableDictionary new];
  for (NSString *key in @[
         @"platform", @"engineId", @"bundleFormat", @"runtimeId", @"runtimeScope",
         @"basePackageFingerprint"
       ])
    host[key] = descriptor[key];
  host[@"sdkVersion"] = input[@"sdkVersion"];
  host[@"sdkCapabilities"] = input[@"sdkCapabilities"];
  host[@"modules"] = @{};
  NSMutableDictionary *result = input.mutableCopy;
  result[@"host"] = host;
  result[@"artifactPublicKeys"] =
      FoundationDebugAsset(@"native-host-manifest.json")[@"artifactPublicKeys"];
  return result;
}
