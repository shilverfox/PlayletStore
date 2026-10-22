#pragma once
#import <Foundation/Foundation.h>
#import <CoreFoundation/CoreFoundation.h>
#import <CommonCrypto/CommonHMAC.h>
#import <CommonCrypto/CommonDigest.h>
#include <math.h>

// Native-private pure encoding/crypto. No OS-key lookup, enrollment, I/O,
// Session/producer authorization or capability. Wrapper owns all latch gates.
static const NSUInteger FCKP1MaxMessageBytes = 906;
static void FCKP1Require(BOOL ok) {
  if (!ok) @throw [NSException exceptionWithName:@"FoundationSessionCandidateKeyPossessionV1" reason:@"E_INVALID_REQUEST" userInfo:nil];
}
static BOOL FCKP1LowerHex(unichar c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'); }
static NSData *FCKP1Identifier(id value) {
  FCKP1Require([value isKindOfClass:NSString.class]); NSString *s=value;
  auto alnum=[](unichar c){return (c>='A'&&c<='Z')||(c>='a'&&c<='z')||(c>='0'&&c<='9');};
  FCKP1Require(s.length>=1&&s.length<=256&&alnum([s characterAtIndex:0]));
  for(NSUInteger i=0;i<s.length;i++){unichar c=[s characterAtIndex:i];FCKP1Require(alnum(c)||c==':'||c=='.'||c=='_'||c=='-');}
  return [s dataUsingEncoding:NSUTF8StringEncoding allowLossyConversion:NO];
}
static NSData *FCKP1UUID(id value) {
  FCKP1Require([value isKindOfClass:NSString.class]);NSString *s=value;FCKP1Require(s.length==36);
  for(NSUInteger i=0;i<36;i++){unichar c=[s characterAtIndex:i];FCKP1Require((i==8||i==13||i==18||i==23)?c=='-':FCKP1LowerHex(c));}
  return [s dataUsingEncoding:NSUTF8StringEncoding allowLossyConversion:NO];
}
static NSData *FCKP1Hex32(id value) {
  FCKP1Require([value isKindOfClass:NSString.class]);NSString *s=value;FCKP1Require(s.length==64);
  for(NSUInteger i=0;i<64;i++)FCKP1Require(FCKP1LowerHex([s characterAtIndex:i]));
  auto nibble=[](unichar c)->uint8_t{return (uint8_t)(c<='9'?c-'0':c-'a'+10);};uint8_t bytes[32];
  for(NSUInteger i=0;i<32;i++)bytes[i]=(uint8_t)((nibble([s characterAtIndex:i*2])<<4)|nibble([s characterAtIndex:i*2+1]));
  return [NSData dataWithBytes:bytes length:32];
}
static void FCKP1VersionOne(id value) {
  FCKP1Require([value isKindOfClass:NSNumber.class]&&CFGetTypeID((__bridge CFTypeRef)value)!=CFBooleanGetTypeID());
  FCKP1Require(isfinite([value doubleValue])&&[value doubleValue]==1.0);
  if([value isKindOfClass:NSDecimalNumber.class]){NSDecimal original=[value decimalValue],one=NSDecimalNumber.one.decimalValue;FCKP1Require(NSDecimalCompare(&original,&one)==NSOrderedSame);}
  else FCKP1Require([value compare:@1]==NSOrderedSame);
}
static void FCKP1Text(NSMutableData *result,NSData *bytes) {
  FCKP1Require(bytes&&bytes.length<=UINT32_MAX);uint32_t n=(uint32_t)bytes.length;
  uint8_t frame[4]={(uint8_t)(n>>24),(uint8_t)(n>>16),(uint8_t)(n>>8),(uint8_t)n};[result appendBytes:frame length:4];[result appendData:bytes];
}
static NSData *FCKP1Canonical(NSDictionary *target) {
  FCKP1Require([target isKindOfClass:NSDictionary.class]);
  NSArray *fields=@[@"formatVersion",@"purpose",@"algorithm",@"candidateCanonicalVersion",@"appId",@"installation",@"keyId",@"enrollmentTransactionId",@"planCipherHash",@"sourceSessionCipherHash",@"compositePrepareCipherHash",@"sessionTransactionId",@"sessionCandidateCipherHash",@"challenge"];
  FCKP1Require([[NSSet setWithArray:target.allKeys]isEqualToSet:[NSSet setWithArray:fields]]);
  FCKP1VersionOne(target[@"formatVersion"]);FCKP1VersionOne(target[@"candidateCanonicalVersion"]);
  FCKP1Require([target[@"purpose"]isKindOfClass:NSString.class]&&[target[@"purpose"]isEqual:@"session-candidate-key-binding-v1"]&&[target[@"algorithm"]isKindOfClass:NSString.class]&&[target[@"algorithm"]isEqual:@"HMAC-SHA256"]);
  NSMutableData *message=[NSMutableData dataWithData:[@"foundation-session-candidate-key-possession-v1" dataUsingEncoding:NSUTF8StringEncoding]];
  const uint8_t zero=0,versions[8]={0,0,0,1,0,0,0,1};[message appendBytes:&zero length:1];[message appendBytes:versions length:8];
  FCKP1Text(message,[@"session-candidate-key-binding-v1" dataUsingEncoding:NSUTF8StringEncoding]);FCKP1Text(message,[@"HMAC-SHA256" dataUsingEncoding:NSUTF8StringEncoding]);
  FCKP1Text(message,FCKP1Identifier(target[@"appId"]));FCKP1Text(message,FCKP1Identifier(target[@"installation"]));
  FCKP1Text(message,FCKP1UUID(target[@"keyId"]));FCKP1Text(message,FCKP1UUID(target[@"enrollmentTransactionId"]));
  [message appendData:FCKP1Hex32(target[@"planCipherHash"])];[message appendData:FCKP1Hex32(target[@"sourceSessionCipherHash"])];
  [message appendData:FCKP1Hex32(target[@"compositePrepareCipherHash"])];FCKP1Text(message,FCKP1UUID(target[@"sessionTransactionId"]));
  [message appendData:FCKP1Hex32(target[@"sessionCandidateCipherHash"])];[message appendData:FCKP1Hex32(target[@"challenge"])];
  FCKP1Require(message.length<=FCKP1MaxMessageBytes);return [message copy];
}
static NSData *FCKP1Possession(NSDictionary *target,NSData *nativeKey) {
  FCKP1Require([nativeKey isKindOfClass:NSData.class]&&nativeKey.length==32);NSData *message=FCKP1Canonical(target);
  uint8_t digest[CC_SHA256_DIGEST_LENGTH];CCHmac(kCCHmacAlgSHA256,nativeKey.bytes,nativeKey.length,message.bytes,message.length,digest);
  return [NSData dataWithBytes:digest length:CC_SHA256_DIGEST_LENGTH];
}
static BOOL FCKP1Equal32(NSData *left,NSData *right) {
  if(![left isKindOfClass:NSData.class]||![right isKindOfClass:NSData.class]||left.length!=32||right.length!=32)return NO;
  const volatile uint8_t *a=(const volatile uint8_t *)left.bytes,*b=(const volatile uint8_t *)right.bytes;volatile uint32_t difference=0;
  for(NSUInteger i=0;i<32;i++)difference=difference|(uint32_t)(a[i]^b[i]);return difference==0;
}
static BOOL FCKP1Matches(NSDictionary *target,NSData *nativeKey,NSData *expected) {
  if(![expected isKindOfClass:NSData.class]||expected.length!=32)return NO;return FCKP1Equal32(FCKP1Possession(target,nativeKey),expected);
}
