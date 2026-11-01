#define __STDC_WANT_LIB_EXT1__ 1
#import "FoundationDeepLinkInboxStorePreparedCryptoV2.h"
#import <CommonCrypto/CommonDigest.h>
#import "FoundationDeepLinkInboxCryptoV1.h"
#import "FoundationDeepLinkInboxStoreCodecV2.h"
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
namespace FDISPE2 {
namespace {
using FDISPC2::Error;
using FDISPC2::ErrorCode;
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
      if (([e.name isEqual:@"FoundationDeepLinkInboxStoreCryptoV2"]||[e.name isEqual:@"FoundationDeepLinkInboxCryptoV1"]) &&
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
  if (n > FDISPC2::MaxPlainBytes)
    Fail(ErrorCode::Capacity);
  Need(n >= FDISPC2::MinPlainBytes);
  NSMutableData *d = [NSMutableData dataWithBytes:"FDIP\2\1" length:6];
  U32(d, n + 28);
  return Copy(d);
}
NSData *AAD(const FDIC1::Scope &s, NSData *h) {
  static const char prefix[] = "foundation-deeplink-inbox-prepare-aead-v2";
  NSMutableData *d = [NSMutableData dataWithBytes:prefix length:sizeof(prefix)];
  [d appendData:h];
  for (NSString *t in @[
         s.appId, s.installation, s.platform,
         @"native-deep-link-inbox-prepare-v2"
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
  Need(std::memcmp(p, "FDIP\2\1", 6) == 0);
  uint64_t n = 0;
  for (unsigned i = 6; i < 10; i++)
    n = (n << 8) | p[i];
  Need(n == d.length - 10 && n >= FDISPC2::MinPlainBytes + 28);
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
NSDictionary *Clone(NSDictionary*v){return FDISC2::ParseCandidate(FDISC2::CanonicalCandidate(v));}
bool Same(id a,id b){return [FDIC1::Canonical(a)isEqual:FDIC1::Canonical(b)];}
NSDictionary *Legacy(NSDictionary*v){NSMutableDictionary*x=(NSMutableDictionary*)Clone(v);x[@"formatVersion"]=@1;x[@"purpose"]=@"native-deep-link-ingress-v1";[x removeObjectForKey:@"projection"];for(NSMutableDictionary*e in x[@"records"])[e removeObjectForKey:@"envelope"];return x;}
NSDictionary *DecodeBefore(NSData*b,const FDIC1::Scope&s,uint8_t mode){return mode==1?FDIC1::Decode(b,s):FDISC2::DecodeProjection(b,s);}
NSData *OpenBefore(NSData*b,const FDIC1::Scope&s,NSData*k,uint8_t mode){return mode==1?FDIE1::OpenActive(b,s,k)->canonicalBytes():FDISE2::OpenActive(b,s,k)->canonicalBytes();}
void Successor(NSDictionary*old,NSDictionary*fresh,const FDIC1::Scope&s,const FDISPC2::Reference&r){
  FDISPC2::detail::ValidateReference(r);
  if (r.mode == 1) {
    NSMutableDictionary *x = (NSMutableDictionary *)Clone(old);
    Need(FDIC1::UInt(old[@"version"], 1) < FDIC1::Max);
    x[@"formatVersion"] = @2;
    x[@"purpose"] = @"native-deep-link-inbox-projection-v2";
    x[@"version"] = @(FDIC1::UInt(old[@"version"], 1) + 1);
    x[@"timeFloor"] = fresh[@"timeFloor"];
    x[@"projection"] = NSNull.null;
    for (NSMutableDictionary *e in x[@"records"])
      e[@"envelope"] = NSNull.null;
    Need(FDIC1::UInt(fresh[@"timeFloor"]) >= FDIC1::UInt(old[@"timeFloor"]) && Same(x, fresh));
    return;
  }
  FDIC1::ValidateSuccessor(Legacy(old), Legacy(fresh), s);
  for (NSDictionary *b in old[@"records"])
    for (NSDictionary *a in fresh[@"records"])
      if ([a[@"deliveryToken"] isEqual:b[@"deliveryToken"]])
        Need(Same(a[@"envelope"], b[@"envelope"]));
  if (r.mode == 0)
    Need(Same(old[@"projection"], fresh[@"projection"]));
  else {
    NSDictionary *p = fresh[@"projection"];
    Need([p isKindOfClass:NSDictionary.class]);
    NSData *rd = r.digestBytes();
    NSMutableString *d = [NSMutableString new];
    for (NSUInteger i = 0; i < 32; i++)
      [d appendFormat:@"%02x", ((const uint8_t *)rd.bytes)[i]];
    Need(FDIC1::UInt(p[@"deepLinkRegistryVersion"], 1) == r.deepLinkRegistryVersion &&
         [p[@"deepLinkRegistryDigest"] isEqual:d]);
  }
}
} // namespace
PreparedCandidate::PreparedCandidate(const FDIC1::Scope &s, NSString *t,
                                     uint64_t bv, uint64_t av, NSData *b,
                                     NSData *a, NSData *bp, NSData *ap,
                                     NSString *h,const FDISPC2::Reference &ref)
    : scope_(s.appId, s.installation, s.platform), transaction_([t copy]),
      hash_([h copy]), beforeVersion_(bv), afterVersion_(av), reference_(ref), before_(Copy(b)),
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
  return DecodeBefore(Copy(beforePlain_), scope_,reference_.mode);
}
NSDictionary *PreparedCandidate::candidateLedger() const {
  return FDISC2::DecodeProjection(Copy(candidatePlain_), scope_);
}
NSString *PreparedCandidate::frameHash() const { return [hash_ copy]; }
FDISPC2::Reference PreparedCandidate::reference()const{return FDISPC2::Reference(reference_.mode,reference_.deepLinkRegistryVersion,reference_.digestBytes());}
NSString *PreparedCandidate::description() const {
  return @"PreparedCandidate(private-not-current)";
}
NSData *SealPrepared(NSData *before, NSData *after, const FDIC1::Scope &scope,
                     NSString *transaction, NSData *existingKey,const FDISPC2::Reference &ref) {
  return Protect([&]() -> NSData * {
    FDISPC2::detail::ValidateScope(scope);
    FDISPC2::detail::ValidateTransaction(transaction);
    const FDIC1::Scope s(scope.appId, scope.installation, scope.platform);
    NSString *tx = [transaction copy];
    // Both complete fixed FDIB shapes are frozen before any key or AES
    // operation.
    FDISPC2::detail::ValidateReference(ref);
    NSData *b = FDISPC2::detail::BoundedActive(before,ref.mode==1?1:2),
           *a = FDISPC2::detail::BoundedActive(after,2);
    NSMutableData *k = nil, *plain = nil, *oldPlain = nil;
    @try {
      k = Key(existingKey);
      oldPlain=[OpenBefore(b,s,k,ref.mode)mutableCopy];NSData*ob=oldPlain;auto fresh=FDISE2::OpenActive(a,s,k);NSDictionary*old=DecodeBefore(ob,s,ref.mode);
      Successor(old, fresh->ledger(), s,ref);
      plain = [FDISPC2::Encode(s, tx, FDIC1::UInt(old[@"version"], 1),
                              FDIC1::UInt(fresh->ledger()[@"version"], 1), b, a,ref)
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
      Wipe(oldPlain);
      Wipe(plain);
      Wipe(k);
    }
  });
}
Candidate OpenPrepared(NSData *raw, const FDIC1::Scope &scope,
                       NSData *existingKey) {
  return Protect([&]() -> Candidate {
    FDISPC2::detail::ValidateScope(scope);
    const FDIC1::Scope s(scope.appId, scope.installation, scope.platform);
    NSData *d = Frame(raw),
           *h = [d subdataWithRange:NSMakeRange(0, HeaderBytes)],
           *aad = AAD(s, h);
    NSMutableData *k = nil, *plain = nil, *oldPlain = nil;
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
      auto body = FDISPC2::Decode(plain, s);
      NSData *b = body->beforeFrame(), *a = body->candidateFrame();
      const auto ref=body->reference();oldPlain=[OpenBefore(b,s,k,ref.mode)mutableCopy];NSData*ob=oldPlain;auto fresh=FDISE2::OpenActive(a,s,k);NSDictionary*old=DecodeBefore(ob,s,ref.mode);
      Successor(old, fresh->ledger(), s,ref);
      Need(FDIC1::UInt(old[@"version"], 1) == body->beforeVersion() &&
           FDIC1::UInt(fresh->ledger()[@"version"], 1) == body->afterVersion());
      return Candidate(new PreparedCandidate(
          s, body->transactionId(), body->beforeVersion(), body->afterVersion(),
          b, a, ob, fresh->canonicalBytes(), Hash(d),ref));
    } @finally {
      Wipe(oldPlain);
      Wipe(plain);
      Wipe(k);
    }
  });
}
} // namespace FDISPE2
