#pragma once
#import <Foundation/Foundation.h>
#import <CoreFoundation/CoreFoundation.h>
#import <CommonCrypto/CommonHMAC.h>
#import <CommonCrypto/CommonDigest.h>
#include <math.h>

// Native-private crypto only: no bridge/capability, key enrollment, Session
// authorization or persistence. Caller owns protected key/state/OS transaction.
static const NSUInteger FSCV3MaxMessageBytes = 33882;
static void FSCV3Require(BOOL ok) {
  if (!ok) @throw [NSException exceptionWithName:@"FoundationSessionCandidateCommitmentV3" reason:@"E_INVALID_REQUEST" userInfo:nil];
}
static void FSCV3Exact(id value, NSArray *required, NSArray *optional = @[]) {
  FSCV3Require([value isKindOfClass:NSDictionary.class]);
  NSSet *keys = [NSSet setWithArray:[value allKeys]];
  FSCV3Require([[NSSet setWithArray:required] isSubsetOfSet:keys]);
  for (id key in keys) FSCV3Require([required containsObject:key] || [optional containsObject:key]);
}
static BOOL FSCV3Alnum(unichar c) { return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9'); }
static NSData *FSCV3ASCII(id value, BOOL isToken) {
  FSCV3Require([value isKindOfClass:NSString.class]);
  NSString *s = value;
  FSCV3Require(s.length >= 1 && s.length <= (isToken ? 16384 : 256));
  if (!isToken) FSCV3Require(FSCV3Alnum([s characterAtIndex:0]));
  for (NSUInteger i = 0; i < s.length; i++) {
    unichar c = [s characterAtIndex:i];
    FSCV3Require(isToken ? (c >= 0x21 && c <= 0x7e) : (FSCV3Alnum(c) || c == ':' || c == '.' || c == '_' || c == '-'));
  }
  // ASCII validation also rejects every surrogate. Never lossily replace UTF-16.
  NSData *bytes = [s dataUsingEncoding:NSUTF8StringEncoding allowLossyConversion:NO];
  FSCV3Require(bytes && bytes.length == s.length);
  return bytes;
}
static unsigned long long FSCV3UInt(id value) {
  FSCV3Require([value isKindOfClass:NSNumber.class] && CFGetTypeID((__bridge CFTypeRef)value) != CFBooleanGetTypeID());
  double d = [value doubleValue];
  FSCV3Require(isfinite(d) && d >= 0 && d <= 9007199254740991.0 && floor(d) == d);
  unsigned long long n = [value unsignedLongLongValue];
  // Do not round a higher precision native NSDecimalNumber into an integer.
  FSCV3Require(n <= 9007199254740991ULL);
  if ([value isKindOfClass:NSDecimalNumber.class]) {
    NSDecimal original = [value decimalValue];
    NSDecimal integer = [NSDecimalNumber decimalNumberWithMantissa:n exponent:0 isNegative:NO].decimalValue;
    // NSNumber compare can itself round a high-precision decimal through double.
    FSCV3Require(NSDecimalCompare(&original, &integer) == NSOrderedSame);
  } else FSCV3Require([value compare:@(n)] == NSOrderedSame);
  return n;
}
static NSData *FSCV3U64(id value) {
  unsigned long long n = FSCV3UInt(value);
  uint8_t bytes[8];
  for (NSUInteger i = 0; i < 8; i++) bytes[i] = (uint8_t)(n >> ((7 - i) * 8));
  return [NSData dataWithBytes:bytes length:8];
}
static void FSCV3Text(NSMutableArray *parts, NSData *text) {
  FSCV3Require(text.length <= UINT32_MAX);
  uint32_t n = (uint32_t)text.length;
  uint8_t bytes[4] = {(uint8_t)(n >> 24), (uint8_t)(n >> 16), (uint8_t)(n >> 8), (uint8_t)n};
  [parts addObject:[NSData dataWithBytes:bytes length:4]];
  [parts addObject:text];
}
static NSData *FSCV3Marker(uint8_t marker) { return [NSData dataWithBytes:&marker length:1]; }
static NSData *FSCV3Canonical(NSDictionary *target) {
  FSCV3Exact(target, @[@"identity", @"transitionTicket", @"credentials"]);
  NSDictionary *identity = target[@"identity"];
  FSCV3Exact(identity, @[@"installation", @"appId", @"environment", @"accountId", @"generation"]);
  NSData *installation = FSCV3ASCII(identity[@"installation"], NO), *app = FSCV3ASCII(identity[@"appId"], NO), *environment = FSCV3ASCII(identity[@"environment"], NO);
  FSCV3Require([@[@"development", @"staging", @"production"] containsObject:identity[@"environment"]]);
  NSData *generation = FSCV3U64(identity[@"generation"]), *ticket = FSCV3ASCII(target[@"transitionTicket"], NO);
  NSMutableArray *parts = [NSMutableArray arrayWithObject:[@"foundation-session-candidate-v3" dataUsingEncoding:NSUTF8StringEncoding]];
  [parts addObject:FSCV3Marker(0)];
  FSCV3Text(parts, installation); FSCV3Text(parts, app); FSCV3Text(parts, environment);
  if (identity[@"accountId"] == NSNull.null) {
    FSCV3Require(target[@"credentials"] == NSNull.null);
    [parts addObject:FSCV3Marker(0)]; [parts addObject:generation]; FSCV3Text(parts, ticket); [parts addObject:FSCV3Marker(0)];
  } else {
    NSData *account = FSCV3ASCII(identity[@"accountId"], NO);
    NSDictionary *credentials = target[@"credentials"];
    FSCV3Exact(credentials, @[@"accessToken", @"expiresAt"], @[@"refreshToken"]);
    [parts addObject:FSCV3Marker(1)]; FSCV3Text(parts, account); [parts addObject:generation]; FSCV3Text(parts, ticket);
    [parts addObject:FSCV3Marker(1)]; FSCV3Text(parts, FSCV3ASCII(credentials[@"accessToken"], YES)); [parts addObject:FSCV3U64(credentials[@"expiresAt"])];
    if ([credentials objectForKey:@"refreshToken"] != nil) {
      [parts addObject:FSCV3Marker(1)]; FSCV3Text(parts, FSCV3ASCII(credentials[@"refreshToken"], YES));
    } else [parts addObject:FSCV3Marker(0)];
  }
  NSUInteger size = 0;
  for (NSData *part in parts) { FSCV3Require(part.length <= FSCV3MaxMessageBytes - size); size += part.length; }
  NSMutableData *message = [NSMutableData dataWithCapacity:size];
  for (NSData *part in parts) [message appendData:part];
  return [message copy];
}
static NSData *FSCV3Commitment(NSDictionary *target, NSData *nativeKey) {
  FSCV3Require([nativeKey isKindOfClass:NSData.class] && nativeKey.length == 32);
  NSData *message = FSCV3Canonical(target);
  uint8_t digest[CC_SHA256_DIGEST_LENGTH];
  CCHmac(kCCHmacAlgSHA256, nativeKey.bytes, nativeKey.length, message.bytes, message.length, digest);
  return [NSData dataWithBytes:digest length:CC_SHA256_DIGEST_LENGTH];
}
static BOOL FSCV3Equal32(NSData *left, NSData *right) {
  if (![left isKindOfClass:NSData.class] || ![right isKindOfClass:NSData.class] || left.length != 32 || right.length != 32) return NO;
  const volatile uint8_t *a = (const volatile uint8_t *)left.bytes, *b = (const volatile uint8_t *)right.bytes;
  volatile uint32_t difference = 0;
  for (NSUInteger i = 0; i < 32; i++) difference = difference | (uint32_t)(a[i] ^ b[i]);
  return difference == 0;
}
static BOOL FSCV3Matches(NSDictionary *target, NSData *nativeKey, NSData *expected) {
  if (![expected isKindOfClass:NSData.class] || expected.length != 32) return NO;
  return FSCV3Equal32(FSCV3Commitment(target, nativeKey), expected);
}
