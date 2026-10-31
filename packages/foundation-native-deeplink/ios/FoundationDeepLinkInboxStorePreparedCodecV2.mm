#import "FoundationDeepLinkInboxStorePreparedCodecV2.h"
#import <CommonCrypto/CommonDigest.h>
#include <cstring>
namespace FDISPC2 {
namespace {
[[noreturn]] void Fail(ErrorCode c = ErrorCode::InvalidRequest) {
  throw Error(c);
}
void Need(bool ok) {
  if (!ok)
    Fail();
}
NSData *Copy(NSData *d) {
  Need([d isKindOfClass:NSData.class]);
  return [NSData dataWithBytes:d.bytes length:d.length];
}
template <typename F> auto Protect(F f) -> decltype(f()) {
  try {
    @try {
      return f();
    } @catch (NSException *e) {
      Fail(([e.name isEqual:FDIC1::Error] && [e.reason isEqual:@"E_CAPACITY"])
               ? ErrorCode::Capacity
               : ErrorCode::InvalidRequest);
    }
  } catch (const Error &) {
    throw;
  } catch (...) {
    Fail();
  }
}
void Versions(uint64_t b, uint64_t a) {
  Need(b >= 1 && b < FDIC1::Max && a == b + 1);
}
NSData *Hash(NSData *d) {
  uint8_t h[32];
  Need(CC_SHA256(d.bytes, (CC_LONG)d.length, h) != nullptr);
  return [NSData dataWithBytes:h length:32];
}
bool Equal(NSData *a, NSData *b) {
  if (a.length != b.length)
    return false;
  uint8_t x = 0;
  for (NSUInteger n = 0; n < a.length; n++)
    x |= ((const uint8_t *)a.bytes)[n] ^ ((const uint8_t *)b.bytes)[n];
  return x == 0;
}
void U(NSMutableData *d, uint64_t v, unsigned count) {
  uint8_t b[8];
  for (unsigned i = 0; i < count; i++)
    b[i] = (uint8_t)(v >> ((count - 1 - i) * 8));
  [d appendBytes:b length:count];
}
NSData *ASCII(NSString *s) {
  Need([s isKindOfClass:NSString.class]);
  NSData *b = [s dataUsingEncoding:NSASCIIStringEncoding
              allowLossyConversion:NO];
  Need(b != nil && b.length == s.length);
  return Copy(b);
}
class Reader {
  NSData *__strong data_;
  NSUInteger at_ = 0;

public:
  explicit Reader(NSData *d) : data_(Copy(d)) {}
  NSUInteger left() const { return data_.length - at_; }
  NSData *take(NSUInteger n) {
    Need(n <= left());
    NSData *r = [data_ subdataWithRange:NSMakeRange(at_, n)];
    at_ += n;
    return Copy(r);
  }
  uint64_t u(unsigned n) {
    Need(n <= 8 && n <= left());
    uint64_t v = 0;
    for (unsigned i = 0; i < n; i++)
      v = (v << 8) | ((const uint8_t *)data_.bytes)[at_++];
    return v;
  }
  uint64_t safe(bool allowZero=false) {
    uint64_t v = 0;
    for (unsigned i = 0; i < 8; i++) {
      const auto n = u(1);
      Need(v <= (FDIC1::Max - n) / 256);
      v = v * 256 + n;
    }
    Need(v >= (allowZero?0:1));
    return v;
  }
  NSString *ascii(NSUInteger n) {
    NSData *b = take(n);
    for (NSUInteger i = 0; i < b.length; i++)
      Need(((const uint8_t *)b.bytes)[i] <= 127);
    NSString *s = [[NSString alloc] initWithData:b
                                        encoding:NSASCIIStringEncoding];
    Need(s != nil);
    return [s copy];
  }
  NSData *active() {
    const auto n = u(4);
    if (n > MaxActiveBytes)
      Fail(ErrorCode::Capacity);
    Need(n >= MinActiveBytes && n <= left());
    return take((NSUInteger)n);
  }
};
} // namespace
const char *Error::what() const noexcept {
  switch (code_) {
  case ErrorCode::InvalidRequest:
    return "E_INVALID_REQUEST";
  case ErrorCode::Authentication:
    return "E_INBOX_AUTHENTICATION";
  case ErrorCode::Capacity:
    return "E_INBOX_CAPACITY";
  }
  return "E_INVALID_REQUEST";
}
static NSData* ReferenceDigest(NSData*d){Need([d isKindOfClass:NSData.class]&&d.length==32);return[NSData dataWithBytes:d.bytes length:32];}
Reference::Reference(uint8_t m,uint64_t v,NSData*d):digest_(ReferenceDigest(d)),mode(m),deepLinkRegistryVersion(v){}
NSData *Reference::digestBytes()const{return Copy(digest_);}
Reference Structure::reference()const{return Reference(reference_.mode,reference_.deepLinkRegistryVersion,reference_.digestBytes());}
namespace detail {
void ValidateReference(const Reference &r){NSData*d=r.digestBytes();Need(d.length==32);bool zero=true;for(NSUInteger i=0;i<d.length;i++)if(((const uint8_t*)d.bytes)[i])zero=false;Need(r.mode<=2);if(r.mode<2)Need(r.deepLinkRegistryVersion==0&&zero);else Need(r.deepLinkRegistryVersion>=1&&r.deepLinkRegistryVersion<=FDIC1::Max&&!zero);}
void ValidateScope(const FDIC1::Scope &s) {
  Protect([&] { FDIC1::ValidScope(s); });
}
void ValidateTransaction(NSString *s) {
  Protect([&] { FDIC1::UUID(s); });
}
NSData *BoundedActive(NSData *raw,uint8_t version) {
  return Protect([&] {
    Need([raw isKindOfClass:NSData.class]);
    if (raw.length > MaxActiveBytes)
      Fail(ErrorCode::Capacity);
    Need(raw.length >= MinActiveBytes);
    NSData *d = Copy(raw);
    if (d.length > MaxActiveBytes)
      Fail(ErrorCode::Capacity);
    Need(d.length >= MinActiveBytes);
    const uint8_t *p = (const uint8_t *)d.bytes;
    Need(std::memcmp(p, "FDIB", 4) == 0 && p[4]==version && p[5]==1);
    uint64_t n = 0;
    for (unsigned i = 6; i < 10; i++)
      n = (n << 8) | p[i];
    Need(n >= 29 && n == d.length - 10);
    return d;
  });
}
} // namespace detail
Structure::Structure(const FDIC1::Scope &s, NSString *t, uint64_t b, uint64_t a,
                     NSData *bf, NSData *af, NSData *bh, NSData *ah,const Reference &ref)
    : scope_(s.appId, s.installation, s.platform), transaction_([t copy]),
      beforeVersion_(b), afterVersion_(a), reference_(ref), before_(Copy(bf)),
      candidate_(Copy(af)), beforeHash_(Copy(bh)), candidateHash_(Copy(ah)) {}
FDIC1::Scope Structure::scope() const {
  return FDIC1::Scope(scope_.appId, scope_.installation, scope_.platform);
}
NSString *Structure::transactionId() const { return [transaction_ copy]; }
uint64_t Structure::beforeVersion() const { return beforeVersion_; }
uint64_t Structure::afterVersion() const { return afterVersion_; }
NSData *Structure::beforeFrame() const { return Copy(before_); }
NSData *Structure::candidateFrame() const { return Copy(candidate_); }
NSData *Structure::beforeHash() const { return Copy(beforeHash_); }
NSData *Structure::candidateHash() const { return Copy(candidateHash_); }
NSString *Structure::description() const {
  return @"PreparedStructure(private-not-authenticated)";
}
NSData *Encode(const FDIC1::Scope &s, NSString *t, uint64_t bv, uint64_t av,
               NSData *bf, NSData *af,const Reference &ref) {
  return Protect([&] {
    detail::ValidateScope(s);
    detail::ValidateTransaction(t);
    Versions(bv, av);
    const FDIC1::Scope frozen(s.appId, s.installation, s.platform);
    NSString *tx = [t copy];
    detail::ValidateReference(ref);
    NSData *b = detail::BoundedActive(bf,ref.mode==1?1:2), *a = detail::BoundedActive(af,2),
           *app = ASCII(frozen.appId);
    const NSUInteger size = FixedBytes + app.length + b.length + a.length;
    if (size > MaxPlainBytes)
      Fail(ErrorCode::Capacity);
    NSMutableData *d = [NSMutableData dataWithBytes:"FDPT\2" length:5];
    U(d, app.length, 2);
    [d appendData:app];
    [d appendData:ASCII(frozen.installation)];
    U(d, 1, 1);
    [d appendData:ASCII(tx)];
    U(d, bv, 8);
    [d appendData:Hash(b)];
    U(d, av, 8);
    [d appendData:Hash(a)];
    U(d, b.length, 4);
    [d appendData:b];
    U(d, a.length, 4);
    [d appendData:a];
    U(d,ref.mode,1);U(d,ref.deepLinkRegistryVersion,8);[d appendData:ref.digestBytes()];
    Need(d.length == size);
    return Copy(d);
  });
}
Parsed Decode(NSData *raw, const FDIC1::Scope &s) {
  return Protect([&]() -> Parsed {
    detail::ValidateScope(s);
    Need([raw isKindOfClass:NSData.class]);
    if (raw.length > MaxPlainBytes)
      Fail(ErrorCode::Capacity);
    Need(raw.length >= MinPlainBytes);
    NSData *d = Copy(raw);
    if (d.length > MaxPlainBytes)
      Fail(ErrorCode::Capacity);
    Need(d.length >= MinPlainBytes);
    const FDIC1::Scope frozen(s.appId, s.installation, s.platform);
    Reader r(d);
    Need([r.ascii(4) isEqual:@"FDPT"] && r.u(1) == 2);
    const auto al = r.u(2);
    Need(al >= 1 && al <= 256);
    NSString *app = r.ascii((NSUInteger)al);
    FDIC1::App(app);
    NSString *install = r.ascii(36);
    FDIC1::UUID(install);
    Need(r.u(1) == 1 && [app isEqual:frozen.appId] &&
         [install isEqual:frozen.installation]);
    NSString *tx = r.ascii(36);
    detail::ValidateTransaction(tx);
    const auto bv = r.safe();
    NSData *bh = r.take(32);
    const auto av = r.safe();
    Versions(bv, av);
    NSData *ah = r.take(32);
    NSData *b = r.active(), *a = r.active();
    const auto mode=r.u(1);const auto rv=r.safe(true);NSData *rd=r.take(32);Reference ref((uint8_t)mode,rv,rd);
    detail::ValidateReference(ref);detail::BoundedActive(b,ref.mode==1?1:2);detail::BoundedActive(a,2);
    Need(r.left() == 0 && Equal(bh, Hash(b)) && Equal(ah, Hash(a)));
    return Parsed(new Structure(frozen, tx, bv, av, b, a, bh, ah,ref));
  });
}
} // namespace FDISPC2
