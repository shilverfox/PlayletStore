#define __STDC_WANT_LIB_EXT1__ 1
#import "FoundationDeepLinkInboxStoreCryptoV2.h"
#import <CommonCrypto/CommonDigest.h>
#import "FoundationDeepLinkInboxStoreCodecV2.h"
#include <string.h>

// Objective-C ABI implemented by our Swift TU, matching its emitted -Swift.h.
// Keeping this declaration TU-private avoids app/generated-project module-name
// coupling. Tests compile the real generated header and link both complete TUs.
@interface FDIInboxCryptoKitV1 : NSObject
+ (NSData *_Nullable)sealActive:(NSData *)plain
                            key:(NSData *)key
                            aad:(NSData *)aad
                          error:(NSError *_Nullable *_Nullable)error;
+ (NSData *_Nullable)openActive:(NSData *)sealed
                            key:(NSData *)key
                            aad:(NSData *)aad
                          error:(NSError *_Nullable *_Nullable)error;
@end

namespace FDISE2 {
namespace {
constexpr NSUInteger NonceBytes = 12, TagBytes = 16, MinSealed = 29;
NSString *const Domain = @"FoundationDeepLinkInboxStoreCryptoV2";
[[noreturn]] void Fail(NSString *code) {
  @throw [NSException exceptionWithName:Domain reason:code userInfo:nil];
}
void Check(BOOL ok) {
  if (!ok)
    Fail(@"E_INVALID_REQUEST");
}
void Auth(BOOL ok) {
  if (!ok)
    Fail(@"E_INBOX_AUTHENTICATION");
}
void Scope(const FDIC1::Scope &s) {
  @try {
    FDIC1::ValidScope(s);
  } @catch (...) {
    Fail(@"E_INVALID_REQUEST");
  }
}
NSData *Bytes(NSData *raw) {
  Check([raw isKindOfClass:NSData.class]);
  return [NSData dataWithBytes:raw.bytes length:raw.length];
}
void PutU32(NSMutableData *out, NSUInteger n) {
  Check(n <= UINT32_MAX);
  uint8_t b[4] = {(uint8_t)(n >> 24), (uint8_t)(n >> 16), (uint8_t)(n >> 8),
                  (uint8_t)n};
  [out appendBytes:b length:4];
}
NSData *Header(NSUInteger plain) {
  if (plain > FDIC1::MaxPlain)
    Fail(@"E_INBOX_CAPACITY");
  Check(plain > 0);
  NSMutableData *out = [NSMutableData dataWithBytes:"FDIB\2\1" length:6];
  PutU32(out, plain + NonceBytes + TagBytes);
  return Bytes(out);
}
NSData *AAD(const FDIC1::Scope &s, NSData *head) {
  static const char prefix[] = "foundation-deeplink-inbox-aead-v2";
  NSMutableData *out = [NSMutableData dataWithBytes:prefix
                                             length:sizeof(prefix)];
  [out appendData:head];
  for (NSString *text in @[
         s.appId, s.installation, s.platform,
         @"native-deep-link-inbox-active-v2"
       ]) {
    NSData *b = [text dataUsingEncoding:NSASCIIStringEncoding
                   allowLossyConversion:NO];
    Check(b != nil);
    PutU32(out, b.length);
    [out appendData:b];
  }
  return Bytes(out);
}
NSData *Frame(NSData *raw) {
  @try {
    Check([raw isKindOfClass:NSData.class]);
    if (raw.length > MaxFrameBytes)
      Fail(@"E_INBOX_CAPACITY");
    Check(raw.length >= HeaderBytes + MinSealed);
    NSData *frame = Bytes(raw);
    if (frame.length > MaxFrameBytes)
      Fail(@"E_INBOX_CAPACITY");
    Check(frame.length >= HeaderBytes + MinSealed);
    const uint8_t *p = (const uint8_t *)frame.bytes;
    Check(memcmp(p, "FDIB\2\1", 6) == 0);
    uint64_t n = ((uint64_t)p[6] << 24) | ((uint64_t)p[7] << 16) |
                 ((uint64_t)p[8] << 8) | p[9];
    Check(n >= MinSealed && n <= FDIC1::MaxPlain + NonceBytes + TagBytes);
    Check(n == frame.length - HeaderBytes);
    return frame;
  } @catch (NSException *e) {
    Fail([e.name isEqual:Domain] && [e.reason isEqual:@"E_INBOX_CAPACITY"]
             ? @"E_INBOX_CAPACITY"
             : @"E_INVALID_REQUEST");
  }
}
NSData *Canonical(NSData *raw, const FDIC1::Scope &s) {
  @try {
    NSData *encoded = FDISC2::EncodeProjection(FDISC2::DecodeProjection(raw, s), s);
    Check([encoded isEqualToData:raw]);
    return Bytes(encoded);
  } @catch (NSException *e) {
    Fail([e.name isEqual:FDIC1::Error] && [e.reason isEqual:@"E_CAPACITY"]
             ? @"E_INBOX_CAPACITY"
             : @"E_INVALID_REQUEST");
  }
}
NSData *EncodedSnapshot(NSDictionary *v, const FDIC1::Scope &s) {
  @try {
    return Canonical(FDISC2::EncodeProjection(v, s), s);
  } @catch (NSException *e) {
    if (([e.name isEqual:Domain] && [e.reason isEqual:@"E_INBOX_CAPACITY"]) ||
        ([e.name isEqual:FDIC1::Error] && [e.reason isEqual:@"E_CAPACITY"]))
      Fail(@"E_INBOX_CAPACITY");
    Fail(@"E_INVALID_REQUEST");
  }
}
NSMutableData *Key(NSData *key) {
  @try {
    Auth([key isKindOfClass:NSData.class] && key.length == 32);
    return [NSMutableData dataWithBytes:key.bytes length:32];
  } @catch (...) {
    Fail(@"E_INBOX_AUTHENTICATION");
  }
}
void Wipe(NSMutableData *bytes) {
  if (bytes.length)
    (void)memset_s(bytes.mutableBytes, bytes.length, 0, bytes.length);
}
NSString *Hash(NSData *frame) {
  unsigned char digest[CC_SHA256_DIGEST_LENGTH];
  Auth(CC_SHA256(frame.bytes, (CC_LONG)frame.length, digest) != nullptr);
  NSMutableString *out = [NSMutableString stringWithCapacity:64];
  for (unsigned char c : digest)
    [out appendFormat:@"%02x", c];
  return [out copy];
}
} // namespace

CryptoCandidate::CryptoCandidate(NSData *plain, const FDIC1::Scope &s,
                                 NSString *hash)
    : plain_(Bytes(plain)), scope_(s.appId, s.installation, s.platform),
      hash_([hash copy]) {}
NSDictionary *CryptoCandidate::ledger() const {
  return FDISC2::DecodeProjection(Bytes(plain_), scope_);
}
NSData *CryptoCandidate::canonicalBytes() const { return Bytes(plain_); }
NSString *CryptoCandidate::frameHash() const { return [hash_ copy]; }
NSString *CryptoCandidate::description() const {
  return @"CryptoCandidate(private)";
}

NSData *SealActive(NSDictionary *ledger, const FDIC1::Scope &scope,
                   NSData *existing32ByteKey) {
  Scope(scope);
  // Encode/decode/encode freezes and revalidates the complete old codec
  // snapshot before any key read or platform AEAD call. Caller mutable JSON is
  // not retained.
  NSMutableData *plain = [EncodedSnapshot(ledger, scope) mutableCopy];
  NSMutableData *key = nil;
  @try {
    NSData *head = Header(plain.length), *aad = AAD(scope, head);
    key = Key(existing32ByteKey);
    NSData *sealed;
    @try {
      NSError *error = nil;
      sealed = [FDIInboxCryptoKitV1 sealActive:plain
                                           key:key
                                           aad:aad
                                         error:&error];
      Auth(sealed != nil && error == nil &&
           sealed.length == plain.length + NonceBytes + TagBytes);
    } @catch (...) {
      Fail(@"E_INBOX_AUTHENTICATION");
    }
    NSMutableData *frame = [head mutableCopy];
    [frame appendData:sealed];
    return Bytes(frame);
  } @finally {
    Wipe(plain);
    Wipe(key);
  }
}
Candidate OpenActive(NSData *rawFrame, const FDIC1::Scope &scope,
                     NSData *existing32ByteKey) {
  Scope(scope);
  NSData *frame = Frame(rawFrame);
  NSData *head = [frame subdataWithRange:NSMakeRange(0, HeaderBytes)],
         *aad = AAD(scope, head);
  NSMutableData *key = Key(existing32ByteKey), *plain = nil;
  @try {
    @try {
      NSError *error = nil;
      NSData *opened = [FDIInboxCryptoKitV1
          openActive:[frame subdataWithRange:NSMakeRange(HeaderBytes,
                                                         frame.length -
                                                             HeaderBytes)]
                 key:key
                 aad:aad
               error:&error];
      Auth(opened != nil && error == nil);
      plain = [opened mutableCopy];
    } @catch (...) {
      Fail(@"E_INBOX_AUTHENTICATION");
    }
    NSData *exact = Canonical(plain, scope);
    return Candidate(new CryptoCandidate(exact, scope, Hash(frame)));
  } @finally {
    Wipe(plain);
    Wipe(key);
  }
}
} // namespace FDISE2
