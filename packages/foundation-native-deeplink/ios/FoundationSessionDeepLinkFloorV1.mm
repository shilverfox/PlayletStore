#import "FoundationSessionDeepLinkFloorV1.h"
#import <CommonCrypto/CommonDigest.h>
namespace FSDLF1 {
using namespace FDIC1;
namespace detail {
NSData *Bytes(NSData *raw) {
  Check([raw isKindOfClass:NSData.class]);
  return [NSData dataWithBytes:raw.bytes length:raw.length];
}
NSData *Canonical(id v, NSUInteger limit) {
  NSData *b = UTF8(FDIC1::Canonical(v));
  Cap(b.length <= limit);
  return b;
}
NSDictionary *Parse(NSData *raw, NSUInteger limit) {
  Check([raw isKindOfClass:NSData.class]);
  Cap(raw.length <= limit);
  Check(raw.length > 0);
  NSString *s = [[NSString alloc] initWithData:raw encoding:NSUTF8StringEncoding];
  Check(s != nil);
  NSDictionary *v = Obj(Parser(s).parse());
  Check([Canonical(v, limit) isEqualToData:raw]);
  return v;
}
NSString *Hash(NSData *raw) {
  unsigned char b[CC_SHA256_DIGEST_LENGTH];
  Check(CC_SHA256(raw.bytes, (CC_LONG)raw.length, b) != nullptr);
  NSMutableString *s = [NSMutableString new];
  for (unsigned char c : b)
    [s appendFormat:@"%02x", c];
  return [s copy];
}
NSString *Hex(id v) {
  return Match(v, @"^[a-f0-9]{64}$");
}
id Binding(id v) {
  if (v == NSNull.null)
    return v;
  Exact(v, @[ @"version", @"digest" ]);
  FDIC1::UInt(v[@"version"], 1);
  Hex(v[@"digest"]);
  return v;
}
static BOOL Same(id a, id b) {
  return [FDIC1::Canonical(a) isEqual:FDIC1::Canonical(b)];
}
void Vector(NSArray *rows, NSString *beforeHash, NSString *candidateHash, NSDictionary *e,
            NSDictionary *p) {
  NSArray *names = @[ @"session-protected", @"deep-link", @"session-file-anchor" ];
  Check([rows isKindOfClass:NSArray.class] && rows.count == names.count);
  for (NSUInteger i = 0; i < rows.count; i++) {
    id r = rows[i];
    Exact(r, @[ @"name", @"before", @"after" ]);
    Check([r[@"name"] isEqual:names[i]]);
    id b = Binding(r[@"before"]), a = Binding(r[@"after"]);
    if (i == 0) {
      Check(b != NSNull.null && a != NSNull.null);
      auto n = FDIC1::UInt(b[@"version"], 1);
      Check(n < Max && FDIC1::UInt(a[@"version"], 1) == n + 1 &&
            [b[@"digest"] isEqual:beforeHash] && [a[@"digest"] isEqual:candidateHash]);
    } else if (i == 1) {
      Check((b == NSNull.null) == ![e[@"beforePresent"] boolValue]);
      Check(a != NSNull.null);
      if (b == NSNull.null)
        Check([e[@"beforePresent"] isEqual:@NO] && FDIC1::UInt(a[@"version"], 1) == 1);
      else {
        auto n = FDIC1::UInt(b[@"version"], 1);
        Check(Same(a, b) || (n < Max && FDIC1::UInt(a[@"version"], 1) == n + 1));
      }
      Check(FDIC1::UInt(a[@"version"], 1) == FDIC1::UInt(p[@"deepLinkRegistryVersion"], 1) &&
            [a[@"digest"] isEqual:p[@"deepLinkRegistryDigest"]]);
    } else {
      Check(b != NSNull.null && a != NSNull.null);
      auto n = FDIC1::UInt(b[@"version"], 1), next = FDIC1::UInt(a[@"version"], 1);
      Check([b[@"digest"] isEqual:beforeHash] && [a[@"digest"] isEqual:candidateHash] &&
            (next == n || (n < Max && next == n + 1)));
    }
  }
}
}
void ValidateScope(const Scope &s) {
  App(s.appId);
  Id(s.sessionInstallation);
  UUID(s.inboxInstallation);
}
NSData *EnrollmentPayload(const Scope &s, NSString *eid, NSString *digest) {
  ValidateScope(s);
  UUID(eid);
  detail::Hex(digest);
  return detail::Canonical(
      @{
        @"formatVersion" : @1,
        @"purpose" : @"session-deep-link-enrollment-v1",
        @"appId" : s.appId,
        @"sessionInstallation" : s.sessionInstallation,
        @"inboxInstallation" : s.inboxInstallation,
        @"enrollmentId" : eid,
        @"initialDLRDigest" : digest
      },
      4096);
}
NSString *Namespace(const Scope &s) {
  ValidateScope(s);
  return [NSString stringWithFormat:@"foundation.session.dl1.%@.%@", detail::Hash(UTF8(s.appId)),
                                    detail::Hash(UTF8(s.sessionInstallation))];
}
}
