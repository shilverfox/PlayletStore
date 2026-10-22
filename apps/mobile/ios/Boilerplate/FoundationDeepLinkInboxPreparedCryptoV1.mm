#define __STDC_WANT_LIB_EXT1__ 1
#import "FoundationDeepLinkInboxPreparedCryptoV1.h"
#import <CommonCrypto/CommonDigest.h>
#include <cstring>
#include <string.h>
// The unchanged private S1 Swift AES-GCM ABI. The prepared wrapper alone
// supplies its fixed domain/purpose/header/scope; no new arbitrary-AAD API.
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
namespace FDIPE3 {
namespace {
using FDIPC3::Error;
using FDIPC3::ErrorCode;
[[noreturn]] void Fail(ErrorCode c = ErrorCode::InvalidRequest) {
  throw Error(c);
}
void Need(bool b) {
  if (!b)
    Fail();
}
void Auth(bool b) {
  if (!b)
    Fail(ErrorCode::Authentication);
}
template <typename F> auto Protect(F f) -> decltype(f()) {
  try {
    @try {
      return f();
    } @catch (NSException *e) {
      if (([e.name isEqual:FDIC1::Error] && [e.reason isEqual:@"E_CAPACITY"]) ||
          [e.reason isEqual:@"E_INBOX_CAPACITY"])
        Fail(ErrorCode::Capacity);
      if ([e.name isEqual:@"FoundationDeepLinkInboxCryptoV1"] &&
          [e.reason isEqual:@"E_INBOX_AUTHENTICATION"])
        Fail(ErrorCode::Authentication);
      Fail();
    }
  } catch (const Error &) {
    throw;
  } catch (...) {
    Fail();
  }
}
NSData *Copy(NSData *d) {
  Need([d isKindOfClass:NSData.class]);
  return [NSData dataWithBytes:d.bytes length:d.length];
}
void Wipe(NSMutableData *d) {
  if (d.length)
    (void)memset_s(d.mutableBytes, d.length, 0, d.length);
}
NSMutableData *Key(NSData *k) {
  @try {
    Auth([k isKindOfClass:NSData.class] && k.length == 32);
    NSMutableData *d = [NSMutableData dataWithBytes:k.bytes length:32];
    Auth(d.length == 32);
    return d;
  } @catch (...) {
    Fail(ErrorCode::Authentication);
  }
}
void U32(NSMutableData *d, NSUInteger n) {
  Need(n <= UINT32_MAX);
  uint8_t b[4] = {(uint8_t)(n >> 24), (uint8_t)(n >> 16), (uint8_t)(n >> 8),
                  (uint8_t)n};
  [d appendBytes:b length:4];
}
NSData *Header(NSUInteger n) {
  if (n > FDIPC3::MaxPlainBytes)
    Fail(ErrorCode::Capacity);
  Need(n >= FDIPC3::MinPlainBytes);
  NSMutableData *d = [NSMutableData dataWithBytes:"FDIP\1\1" length:6];
  U32(d, n + 28);
  return Copy(d);
}
NSData *AAD(const FDIC1::Scope &s, NSData *h) {
  static const char prefix[] = "foundation-deeplink-inbox-prepare-aead-v1";
  NSMutableData *d = [NSMutableData dataWithBytes:prefix length:sizeof(prefix)];
  [d appendData:h];
  for (NSString *t in @[
         s.appId, s.installation, s.platform,
         @"native-deep-link-inbox-prepare-v1"
       ]) {
    NSData *b = [t dataUsingEncoding:NSASCIIStringEncoding
                allowLossyConversion:NO];
    Need(b != nil);
    U32(d, b.length);
    [d appendData:b];
  }
  return Copy(d);
}
NSData *Frame(NSData *raw) {
  Need([raw isKindOfClass:NSData.class]);
  if (raw.length > MaxFrameBytes)
    Fail(ErrorCode::Capacity);
  Need(raw.length >= MinFrameBytes);
  NSData *d = Copy(raw);
  if (d.length > MaxFrameBytes)
    Fail(ErrorCode::Capacity);
  Need(d.length >= MinFrameBytes);
  const uint8_t *p = (const uint8_t *)d.bytes;
  Need(std::memcmp(p, "FDIP\1\1", 6) == 0);
  uint64_t n = 0;
  for (unsigned i = 6; i < 10; i++)
    n = (n << 8) | p[i];
  Need(n == d.length - 10 && n >= FDIPC3::MinPlainBytes + 28);
  return d;
}
NSString *Hash(NSData *d) {
  uint8_t h[32];
  Auth(CC_SHA256(d.bytes, (CC_LONG)d.length, h) != nullptr);
  NSMutableString *s = [NSMutableString stringWithCapacity:64];
  for (auto b : h)
    [s appendFormat:@"%02x", b];
  return [s copy];
}
void Successor(const FDIE1::Candidate &a, const FDIE1::Candidate &b,
               const FDIC1::Scope &s) {
  FDIC1::ValidateSuccessor(a->ledger(), b->ledger(), s);
}
} // namespace
PreparedCandidate::PreparedCandidate(const FDIC1::Scope &s, NSString *t,
                                     uint64_t bv, uint64_t av, NSData *b,
                                     NSData *a, NSData *bp, NSData *ap,
                                     NSString *h)
    : scope_(s.appId, s.installation, s.platform), transaction_([t copy]),
      hash_([h copy]), beforeVersion_(bv), afterVersion_(av), before_(Copy(b)),
      candidate_(Copy(a)), beforePlain_(Copy(bp)), candidatePlain_(Copy(ap)) {}
FDIC1::Scope PreparedCandidate::scope() const {
  return FDIC1::Scope(scope_.appId, scope_.installation, scope_.platform);
}
NSString *PreparedCandidate::transactionId() const {
  return [transaction_ copy];
}
uint64_t PreparedCandidate::beforeVersion() const { return beforeVersion_; }
uint64_t PreparedCandidate::afterVersion() const { return afterVersion_; }
NSData *PreparedCandidate::beforeFrame() const { return Copy(before_); }
NSData *PreparedCandidate::candidateFrame() const { return Copy(candidate_); }
NSData *PreparedCandidate::beforeCanonicalBytes() const {
  return Copy(beforePlain_);
}
NSData *PreparedCandidate::candidateCanonicalBytes() const {
  return Copy(candidatePlain_);
}
NSDictionary *PreparedCandidate::beforeLedger() const {
  return FDIC1::Decode(Copy(beforePlain_), scope_);
}
NSDictionary *PreparedCandidate::candidateLedger() const {
  return FDIC1::Decode(Copy(candidatePlain_), scope_);
}
NSString *PreparedCandidate::frameHash() const { return [hash_ copy]; }
NSString *PreparedCandidate::description() const {
  return @"PreparedCandidate(private-not-current)";
}
NSData *SealPrepared(NSData *before, NSData *after, const FDIC1::Scope &scope,
                     NSString *transaction, NSData *existingKey) {
  return Protect([&]() -> NSData * {
    FDIPC3::detail::ValidateScope(scope);
    FDIPC3::detail::ValidateTransaction(transaction);
    const FDIC1::Scope s(scope.appId, scope.installation, scope.platform);
    NSString *tx = [transaction copy];
    // Both complete fixed FDIB shapes are frozen before any key or AES
    // operation.
    NSData *b = FDIPC3::detail::BoundedActive(before),
           *a = FDIPC3::detail::BoundedActive(after);
    NSMutableData *k = nil, *plain = nil;
    @try {
      k = Key(existingKey);
      auto old = FDIE1::OpenActive(b, s, k), fresh = FDIE1::OpenActive(a, s, k);
      Successor(old, fresh, s);
      plain = [FDIPC3::Encode(s, tx, FDIC1::UInt(old->ledger()[@"version"], 1),
                              FDIC1::UInt(fresh->ledger()[@"version"], 1), b, a)
          mutableCopy];
      NSData *h = Header(plain.length), *aad = AAD(s, h), *sealed = nil;
      @try {
        NSError *error = nil;
        sealed = [FDIInboxCryptoKitV1 sealActive:plain
                                             key:k
                                             aad:aad
                                           error:&error];
        Auth(sealed != nil && error == nil &&
             sealed.length == plain.length + 28);
      } @catch (...) {
        Fail(ErrorCode::Authentication);
      }
      NSMutableData *out = [h mutableCopy];
      [out appendData:sealed];
      return Copy(out);
    } @finally {
      Wipe(plain);
      Wipe(k);
    }
  });
}
Candidate OpenPrepared(NSData *raw, const FDIC1::Scope &scope,
                       NSData *existingKey) {
  return Protect([&]() -> Candidate {
    FDIPC3::detail::ValidateScope(scope);
    const FDIC1::Scope s(scope.appId, scope.installation, scope.platform);
    NSData *d = Frame(raw),
           *h = [d subdataWithRange:NSMakeRange(0, HeaderBytes)],
           *aad = AAD(s, h);
    NSMutableData *k = nil, *plain = nil;
    @try {
      k = Key(existingKey);
      @try {
        NSError *error = nil;
        NSData *opened = [FDIInboxCryptoKitV1
            openActive:[d subdataWithRange:NSMakeRange(HeaderBytes,
                                                       d.length - HeaderBytes)]
                   key:k
                   aad:aad
                 error:&error];
        Auth(opened != nil && error == nil);
        plain = [opened mutableCopy];
      } @catch (...) {
        Fail(ErrorCode::Authentication);
      }
      auto body = FDIPC3::Decode(plain, s);
      NSData *b = body->beforeFrame(), *a = body->candidateFrame();
      auto old = FDIE1::OpenActive(b, s, k), fresh = FDIE1::OpenActive(a, s, k);
      Successor(old, fresh, s);
      Need(FDIC1::UInt(old->ledger()[@"version"], 1) == body->beforeVersion() &&
           FDIC1::UInt(fresh->ledger()[@"version"], 1) == body->afterVersion());
      return Candidate(new PreparedCandidate(
          s, body->transactionId(), body->beforeVersion(), body->afterVersion(),
          b, a, old->canonicalBytes(), fresh->canonicalBytes(), Hash(d)));
    } @finally {
      Wipe(plain);
      Wipe(k);
    }
  });
}
} // namespace FDIPE3
