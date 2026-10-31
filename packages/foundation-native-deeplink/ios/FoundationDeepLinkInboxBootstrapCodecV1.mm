#import "FoundationDeepLinkInboxBootstrapCodecV1.h"
#import <CommonCrypto/CommonDigest.h>
namespace FDIB2 {
namespace {
[[noreturn]] void Fail(NSString *c = @"E_INVALID_REQUEST") {
  @throw [NSException exceptionWithName:@"FoundationDeepLinkInboxBootstrapV1"
                                 reason:c
                               userInfo:nil];
}
void Need(BOOL b) {
  if (!b)
    Fail();
}
NSData *Copy(NSData *d) {
  Need([d isKindOfClass:NSData.class]);
  return [NSData dataWithBytes:d.bytes length:d.length];
}
void Scope(const FDIC1::Scope &s) {
  FDIC1::ValidScope(s);
  Need([s.platform isEqual:@"ios"]);
}
uint32_t U32(NSData *d, NSUInteger at) {
  Need(at <= d.length && d.length - at >= 4);
  const uint8_t *p = (const uint8_t *)d.bytes + at;
  return ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) |
         ((uint32_t)p[2] << 8) | p[3];
}
void Put(NSMutableData *d, NSUInteger v) {
  Need(v <= UINT32_MAX);
  uint8_t p[4] = {(uint8_t)(v >> 24), (uint8_t)(v >> 16), (uint8_t)(v >> 8),
                  (uint8_t)v};
  [d appendBytes:p length:4];
}
void Active(NSData *d) {
  Need(d.length >= 39 && d.length <= FDIE1::MaxFrameBytes);
  const uint8_t *b = (const uint8_t *)d.bytes;
  Need(memcmp(b, "FDIB\1\1", 6) == 0 && U32(d, 6) == d.length - 10);
}
} // namespace
NSString *Hash(NSData *d) {
  Need([d isKindOfClass:NSData.class] && d.length <= UINT32_MAX);
  uint8_t h[CC_SHA256_DIGEST_LENGTH];
  CC_SHA256(d.bytes, (CC_LONG)d.length, h);
  NSMutableString *s = [NSMutableString stringWithCapacity:64];
  for (uint8_t v : h)
    [s appendFormat:@"%02x", v];
  return [s copy];
}
NSData *Descriptor(const FDIC1::Scope &s) {
  Scope(s);
  NSString *t = [NSString
      stringWithFormat:
          @"{\"appId\":\"%@\",\"formatVersion\":1,\"inboxInstallation\":\"%@\","
          @"\"keyPolicyVersion\":1,\"platform\":\"ios\",\"purpose\":\"native-"
          @"deep-link-inbox-bootstrap-v1\"}",
          s.appId, s.installation];
  NSData *d = [t dataUsingEncoding:NSASCIIStringEncoding
              allowLossyConversion:NO];
  Need(d != nil);
  return d;
}
NSData *Preflight(NSData *input) {
  Need([input isKindOfClass:NSData.class]);
  if (input.length > MaxBindingBytes)
    Fail(@"E_INBOX_CAPACITY");
  Need(input.length >= 85);
  NSData *d = Copy(input);
  const uint8_t *b = (const uint8_t *)d.bytes;
  Need(memcmp(b, "FDII\1", 5) == 0);
  uint64_t n = U32(d, 5);
  Need(n >= 1 && n <= MaxBindingBytes - 84);
  uint64_t end = 9 + n;
  Need(end + 4 + 32 <= d.length);
  uint64_t f = U32(d, (NSUInteger)end);
  Need(f >= 39 && f <= FDIE1::MaxFrameBytes && end + 4 + f + 32 == d.length);
  Active([d subdataWithRange:NSMakeRange((NSUInteger)end + 4, (NSUInteger)f)]);
  return d;
}
Binding::Binding(NSData *r, NSData *f, NSData *t, NSData *b,
                 const FDIC1::Scope &s)
    : raw_(Copy(r)), frame_(Copy(f)), tag_(Copy(t)), body_(Copy(b)), scope_(s) {
}
Decoded Decode(NSData *input, const FDIC1::Scope &s) {
  Scope(s);
  NSData *d = Preflight(input);
  NSUInteger n = U32(d, 5), end = 9 + n, f = U32(d, end), start = end + 4;
  Need([[d subdataWithRange:NSMakeRange(9, n)] isEqual:Descriptor(s)]);
  return Decoded(new Binding(d, [d subdataWithRange:NSMakeRange(start, f)],
                             [d subdataWithRange:NSMakeRange(start + f, 32)],
                             [d subdataWithRange:NSMakeRange(0, start + f)],
                             s));
}
NSData *Encode(const FDIC1::Scope &s, NSData *f, NSData *tag) {
  NSData *a = Descriptor(s);
  Need([f isKindOfClass:NSData.class] && [tag isKindOfClass:NSData.class] &&
       tag.length == 32);
  Active(f);
  if (f.length + a.length + 45 > MaxBindingBytes)
    Fail(@"E_INBOX_CAPACITY");
  NSMutableData *d = [NSMutableData dataWithBytes:"FDII\1" length:5];
  Put(d, a.length);
  [d appendData:a];
  Put(d, f.length);
  [d appendData:f];
  [d appendData:tag];
  return FDIB2::Decode(d, s)->bytes();
}
NSData *Binding::bytes() const { return Copy(raw_); }
NSData *Binding::activeFrame() const { return Copy(frame_); }
NSData *Binding::tag32() const { return Copy(tag_); }
NSString *Binding::rawHash() const { return Hash(raw_); }
FDIC1::Scope Binding::scope() const { return scope_; }
NSData *Binding::possessionInput() const {
  static const char p[] = "foundation-deeplink-inbox-bootstrap-possession-v1";
  NSMutableData *d = [NSMutableData dataWithBytes:p length:sizeof(p)];
  [d appendData:body_];
  return Copy(d);
}
} // namespace FDIB2
