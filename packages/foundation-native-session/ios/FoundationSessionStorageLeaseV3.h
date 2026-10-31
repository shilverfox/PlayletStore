#pragma once
#import "FoundationSessionCandidateCommitmentV3.h"
// Fixed storage-lease-v3 binary canonical-v1. Does not authorize a live lease.
// Caller owns actual native authority, protected key lifecycle and resource lock.
static NSData *FSSLV3Canonical(NSDictionary *binding) {
  FSCV3Exact(binding, @[
    @"formatVersion", @"purpose", @"identity", @"moduleId", @"accountEpoch", @"bootId", @"realmId"
  ]);
  FSCV3Require(FSCV3UInt(binding[@"formatVersion"]) == 1 &&
               [binding[@"purpose"] isEqual:@"storage-lease-v3"]);
  NSDictionary *identity = binding[@"identity"];
  FSCV3Exact(identity, @[ @"installation", @"appId", @"environment", @"accountId", @"generation" ]);
  FSCV3Require(
      [@[ @"development", @"staging", @"production" ] containsObject:identity[@"environment"]]);
  FSCV3Require([binding[@"moduleId"] isKindOfClass:NSString.class] &&
               [binding[@"moduleId"] rangeOfString:@":"].location == NSNotFound);
  NSMutableArray *parts = [NSMutableArray
      arrayWithObjects:[@"storage-lease-v3" dataUsingEncoding:NSASCIIStringEncoding],
                       FSCV3Marker(0), FSCV3U64(binding[@"formatVersion"]), nil];
  for (NSString *field in @[ @"installation", @"appId", @"environment" ])
    FSCV3Text(parts, FSCV3ASCII(identity[field], NO));
  if (identity[@"accountId"] == NSNull.null)
    [parts addObject:FSCV3Marker(0)];
  else {
    [parts addObject:FSCV3Marker(1)];
    FSCV3Text(parts, FSCV3ASCII(identity[@"accountId"], NO));
  }
  [parts addObject:FSCV3U64(identity[@"generation"])];
  for (NSString *field in @[ @"moduleId", @"accountEpoch", @"bootId", @"realmId" ])
    FSCV3Text(parts, FSCV3ASCII(binding[field], NO));
  NSMutableData *message = [NSMutableData new];
  for (NSData *part in parts)
    [message appendData:part];
  FSCV3Require(message.length <= 4096);
  return message;
}
static NSString *FSSLV3Derive(NSDictionary *binding, NSData *key) {
  FSCV3Require([key isKindOfClass:NSData.class] && key.length == 32);
  NSMutableData *message = [FSSLV3Canonical(binding) mutableCopy];
  uint8_t tag[CC_SHA256_DIGEST_LENGTH];
  CCHmac(kCCHmacAlgSHA256, key.bytes, key.length, message.bytes, message.length, tag);
  NSMutableString *result = [NSMutableString stringWithCapacity:64];
  for (NSUInteger i = 0; i < sizeof(tag); i++)
    [result appendFormat:@"%02x", tag[i]];
  volatile uint8_t *p = tag;
  for (NSUInteger i = 0; i < sizeof(tag); i++)
    p[i] = 0;
  [message resetBytesInRange:NSMakeRange(0, message.length)];
  return result;
}
