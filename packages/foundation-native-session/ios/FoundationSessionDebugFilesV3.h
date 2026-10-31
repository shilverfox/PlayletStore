#pragma once
#import "FoundationDebugIdentityRegistry.h"
static void FSDFilePortableV3(NSString *path) {
  FDCheck([path isKindOfClass:NSString.class] && path.length > 0 && path.length <= 4096,
          @"E_INVALID_REQUEST");
  for (NSString *part in [path componentsSeparatedByString:@"/"])
    FDCheck(part.length <= 255 && FDPortable(part) && ![part isEqual:@"."] && ![part isEqual:@".."],
            @"E_INVALID_REQUEST");
}
static NSDictionary *FSDFileRequestV3(NSDictionary *raw) {
  NSString *op = raw[@"operation"];
  NSArray *extra;
  if ([op isEqual:@"moveDirectory"])
    extra = @[ @"source", @"target" ];
  else if ([op isEqual:@"writeTextAtomic"])
    extra = @[ @"path", @"text" ];
  else {
    FDCheck([@[ @"listChildren", @"mkdir", @"readText", @"removeTree", @"inspectFile", @"fileUrl" ]
                containsObject:op],
            @"E_INVALID_REQUEST");
    extra = @[ @"path" ];
  }
  FDExact(raw, [@[ @"protocolVersion", @"identity", @"fence", @"moduleLockToken", @"operation" ]
                   arrayByAddingObjectsFromArray:extra]);
  FDCheck(FDInt(raw[@"protocolVersion"]) && [raw[@"protocolVersion"] isEqual:@3],
          @"E_INVALID_REQUEST");
  FDCheck(raw[@"moduleLockToken"] == NSNull.null ||
              FDMatch(raw[@"moduleLockToken"], @"^[0-9a-fA-F-]{36}$"),
          @"E_INVALID_REQUEST");
  for (NSString *key in @[ @"path", @"source", @"target" ])
    if (raw[key])
      FSDFilePortableV3(raw[key]);
  if ([op isEqual:@"writeTextAtomic"])
    FDCheck([raw[@"text"] isKindOfClass:NSString.class] &&
                [raw[@"text"] lengthOfBytesUsingEncoding:NSUTF8StringEncoding] <= 1048576,
            @"E_INVALID_REQUEST");
  return FDCopy(raw);
}
static NSArray *FSDFilesSessionsV3(NSDictionary *head, NSDictionary *identity, NSString *realm) {
  NSMutableArray *found = [NSMutableArray new];
  for (NSDictionary *r in head[@"live"])
    if ([r[@"status"] isEqual:@"prepared"] && [r[@"identity"] isEqual:identity])
      for (NSDictionary *s in r[@"payload"][@"sessions"])
        if ([s[@"creatorRealmId"] isEqual:realm] &&
            (s[@"executionRealmId"] == NSNull.null || [s[@"executionRealmId"] isEqual:realm]))
          [found addObject:s];
  return found;
}
static NSArray *FSDFileRootsV3(NSDictionary *s) {
  FDNamespace(s);
  NSMutableArray *roots =
      [NSMutableArray arrayWithObjects:[@"installed/" stringByAppendingString:s[@"namespace"]],
                                       [@"pointers/" stringByAppendingString:s[@"namespace"]], nil];
  [roots addObjectsFromArray:s[@"stages"]];
  for (NSDictionary *r in s[@"repairs"]) {
    FDRepair(r, s);
    [roots addObject:r[@"journal"]];
    [roots addObject:r[@"quarantine"]];
  }
  return roots;
}
static BOOL FSDFileOwnsV3(NSDictionary *s, NSString *path, BOOL ancestor) {
  for (NSString *root in FSDFileRootsV3(s))
    if ([path isEqual:root] || [path hasPrefix:[root stringByAppendingString:@"/"]] ||
        (ancestor && [root hasPrefix:[path stringByAppendingString:@"/"]]))
      return YES;
  return NO;
}
static NSSet *FSDFileAuthorizeV3(NSArray *sessions, NSDictionary *request) {
  NSString *op = request[@"operation"];
  NSArray *paths = [op isEqual:@"moveDirectory"] ? @[ request[@"source"], request[@"target"] ]
                                                 : @[ request[@"path"] ];
  NSMutableSet *owners = [NSMutableSet new];
  if ([op isEqual:@"listChildren"] && [@[
        @"journals", @"staging", @"installed", @"installed/debug", @"pointers", @"pointers/debug"
      ] containsObject:paths[0]]) {
    for (NSDictionary *s in sessions)
      [owners addObject:s[@"owner"][@"moduleId"]];
    return owners;
  }
  for (NSString *path in paths) {
    BOOL found = NO;
    for (NSDictionary *s in sessions)
      if (FSDFileOwnsV3(s, path, [op isEqual:@"listChildren"])) {
        found = YES;
        [owners addObject:s[@"owner"][@"moduleId"]];
      }
    FDCheck(found, @"E_DEBUG_MODULE_FILE_OWNER");
  }
  if ([op isEqual:@"moveDirectory"]) {
    BOOL allowed = NO;
    NSString *source = paths[0], *target = paths[1];
    for (NSDictionary *s in sessions) {
      NSString *prefix = [@"installed/" stringByAppendingFormat:@"%@/", s[@"namespace"]];
      if ([s[@"stages"] containsObject:source] && [target hasPrefix:prefix] &&
          FDMatch([target substringFromIndex:prefix.length], @"^[a-f0-9]{64}$"))
        allowed = YES;
      for (NSDictionary *r in s[@"repairs"])
        if (([source isEqual:r[@"target"]] && [target isEqual:r[@"quarantine"]]) ||
            ([source isEqual:r[@"quarantine"]] && [target isEqual:r[@"target"]]) ||
            ([source isEqual:r[@"stage"]] && [target isEqual:r[@"target"]]))
          allowed = YES;
    }
    FDCheck(allowed, @"E_DEBUG_MODULE_FILE_OWNER");
  }
  return owners;
}
static NSArray *FSDFileFilterV3(NSArray *sessions, NSString *path, NSArray *entries) {
  FDCheck([entries isKindOfClass:NSArray.class] && entries.count <= 10000, @"E_DEBUG_CAPACITY");
  NSMutableArray *kept = [NSMutableArray new];
  for (NSDictionary *entry in entries) {
    FDExact(entry, @[ @"name", @"isDirectory" ]);
    NSString *name = entry[@"name"];
    FDCheck(FDPortable(name) && ![name containsString:@"/"], @"E_DEBUG_MODULE_FILE_OWNER");
    for (NSDictionary *s in sessions)
      if (FSDFileOwnsV3(s, [path stringByAppendingPathComponent:name], YES)) {
        [kept addObject:entry];
        break;
      }
  }
  return kept;
}
