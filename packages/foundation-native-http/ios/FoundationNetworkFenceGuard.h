#pragma once
#import <Foundation/Foundation.h>
#import <CommonCrypto/CommonDigest.h>
#import <math.h>

// Pure policy; the production caller holds Boot -> Session OS locks around its use.
static inline void FNCheck(BOOL value, NSString *code) {
  if (!value)
    @throw [NSException exceptionWithName:@"FoundationNetworkFence" reason:code userInfo:nil];
}
static inline BOOL FNIdentifier(id value) {
  return
      [value isKindOfClass:NSString.class] && [value length] > 0 && [value length] <= 256 &&
      [value rangeOfCharacterFromSet:[NSCharacterSet characterSetWithRange:NSMakeRange(0, 32)]]
              .location == NSNotFound &&
      [value rangeOfString:[NSString stringWithFormat:@"%C", (unichar)127]].location == NSNotFound;
}
static inline BOOL FNInteger(id value) {
  return [value isKindOfClass:NSNumber.class] &&
         CFGetTypeID((__bridge CFTypeRef)value) != CFBooleanGetTypeID() &&
         isfinite([value doubleValue]) && [value doubleValue] >= 0 &&
         [value doubleValue] <= 9007199254740991.0 &&
         floor([value doubleValue]) == [value doubleValue];
}
static inline void FNExact(id raw, NSArray *keys) {
  FNCheck([raw isKindOfClass:NSDictionary.class] &&
              [[NSSet setWithArray:[raw allKeys]] isEqual:[NSSet setWithArray:keys]],
          @"E_INVALID_REQUEST");
}
static inline void FNJSHeaders(id raw) {
  FNCheck([raw isKindOfClass:NSDictionary.class] && [raw count] <= 100, @"E_INVALID_REQUEST");
  for (id key in raw)
    FNCheck([key isKindOfClass:NSString.class] &&
                ![[key lowercaseString] isEqual:@"authorization"] &&
                [raw[key] isKindOfClass:NSString.class],
            @"E_INVALID_REQUEST");
}
static inline NSDictionary *FNIdentity(id raw) {
  FNExact(raw, @[ @"installation", @"appId", @"environment", @"accountId", @"generation" ]);
  for (NSString *k in @[ @"installation", @"appId", @"environment" ])
    FNCheck(FNIdentifier(raw[k]), @"E_INVALID_REQUEST");
  FNCheck([@[ @"development", @"staging", @"production" ] containsObject:raw[@"environment"]] &&
              FNInteger(raw[@"generation"]) &&
              (raw[@"accountId"] == NSNull.null || FNIdentifier(raw[@"accountId"])),
          @"E_INVALID_REQUEST");
  return [raw copy];
}
static inline NSDictionary *FNFence(id raw) {
  FNExact(raw,
          @[ @"installation", @"bootId", @"realmId", @"environment", @"generation", @"revision" ]);
  for (NSString *k in @[ @"installation", @"bootId", @"realmId", @"environment" ])
    FNCheck(FNIdentifier(raw[k]), @"E_INVALID_REQUEST");
  FNCheck([@[ @"development", @"staging", @"production" ] containsObject:raw[@"environment"]] &&
              FNInteger(raw[@"generation"]) && FNInteger(raw[@"revision"]),
          @"E_INVALID_REQUEST");
  return [raw copy];
}
static inline NSString *FNIdentityKey(NSDictionary *raw) {
  NSDictionary *identity = FNIdentity(raw);
  NSData *bytes = [NSJSONSerialization
      dataWithJSONObject:identity
                 options:(NSJSONWritingSortedKeys | NSJSONWritingWithoutEscapingSlashes)
                   error:nil];
  FNCheck(bytes != nil, @"E_INVALID_REQUEST");
  uint8_t hash[CC_SHA256_DIGEST_LENGTH];
  CC_SHA256(bytes.bytes, (CC_LONG)bytes.length, hash);
  NSMutableString *key = [NSMutableString new];
  for (NSUInteger i = 0; i < sizeof(hash); i++)
    [key appendFormat:@"%02x", hash[i]];
  return key;
}
static inline BOOL FNMatchesPublic(NSDictionary *identity, NSDictionary *state,
                                   NSString *binaryAppId) {
  NSDictionary *f = FNFence(state[@"fence"]);
  return [identity[@"appId"] isEqual:binaryAppId] &&
         [identity[@"installation"] isEqual:f[@"installation"]] &&
         [identity[@"environment"] isEqual:f[@"environment"]] &&
         [identity[@"generation"] isEqual:f[@"generation"]] &&
         [identity[@"accountId"] isEqual:state[@"accountId"]];
}
static inline BOOL FNRetirementIsNew(NSDictionary *raw, NSDictionary *state, NSDictionary *previous,
                                     NSSet *retired, NSString *binaryAppId) {
  NSDictionary *identity = FNIdentity(raw), *current = FNFence(state[@"fence"]);
  FNCheck([identity[@"appId"] isEqual:binaryAppId] &&
              [identity[@"installation"] isEqual:current[@"installation"]] &&
              [identity[@"environment"] isEqual:current[@"environment"]],
          @"E_STALE_FENCE");
  if ([retired containsObject:FNIdentityKey(identity)])
    return NO;
  FNCheck(previous && FNMatchesPublic(identity, previous, binaryAppId), @"E_STALE_FENCE");
  return YES;
}
static inline NSString *FNAuthorize(NSDictionary *rawIdentity, NSDictionary *rawFence,
                                    NSString *authentication, NSDictionary *state,
                                    NSDictionary *credentials, NSSet *retired,
                                    NSString *binaryAppId, uint64_t now) {
  NSDictionary *identity = FNIdentity(rawIdentity), *fence = FNFence(rawFence);
  FNCheck([@[ @"native-session", @"none" ] containsObject:authentication], @"E_INVALID_REQUEST");
  FNCheck([identity[@"appId"] isEqual:binaryAppId], @"E_STALE_FENCE");
  FNCheck(![retired containsObject:FNIdentityKey(identity)], @"E_IDENTITY_RETIRED");
  FNCheck([fence isEqual:FNFence(state[@"fence"])] && FNMatchesPublic(identity, state, binaryAppId),
          @"E_STALE_FENCE");
  FNCheck([@[ @"anonymous", @"authenticated" ] containsObject:state[@"phase"]] &&
              [state[@"cleanupPending"] isEqual:@NO],
          @"E_STALE_FENCE");
  if ([state[@"phase"] isEqual:@"authenticated"])
    FNCheck(FNInteger(state[@"expiresAt"]) && [state[@"expiresAt"] unsignedLongLongValue] > now,
            @"E_SESSION_EXPIRED");
  if ([authentication isEqual:@"none"])
    return nil;
  FNCheck([state[@"phase"] isEqual:@"authenticated"] && identity[@"accountId"] != NSNull.null &&
              [credentials isKindOfClass:NSDictionary.class],
          @"E_AUTH_REQUIRED");
  FNCheck(FNInteger(credentials[@"expiresAt"]) &&
              [credentials[@"expiresAt"] unsignedLongLongValue] > now,
          @"E_SESSION_EXPIRED");
  id token = credentials[@"accessToken"];
  FNCheck(
      [token isKindOfClass:NSString.class] && [token length] > 0 && [token length] <= 16384 &&
          [token rangeOfString:@"^[\\x21-\\x7e]+$" options:NSRegularExpressionSearch].location !=
              NSNotFound,
      @"E_AUTH_REQUIRED");
  return [@"Bearer " stringByAppendingString:token];
}
