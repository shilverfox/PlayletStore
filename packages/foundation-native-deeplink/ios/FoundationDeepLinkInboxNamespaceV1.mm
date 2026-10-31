#import "FoundationDeepLinkInboxNamespaceV1.h"
#include <algorithm>
namespace FDIN3 {
namespace {
[[noreturn]] void Block() { @throw [NSException exceptionWithName:@"FoundationDeepLinkInboxKeyProviderV1" reason:@"E_INBOX_KEY_STATE_BLOCKED" userInfo:nil]; }
void Need(bool b) { if (!b) Block(); }
bool UUID(NSString *s) {
  @try {
    FDIC1::UUID(s);
    return true;
  } @catch (...) {
    return false;
  }
}
bool Hex(NSString *s) {
  return [s isKindOfClass:NSString.class] && s.length == 64 &&
         [s rangeOfString:@"^[a-f0-9]{64}$" options:NSRegularExpressionSearch]
                 .location == 0;
}
uint64_t Version(NSString *s) {
  Need(s.length >= 1 && s.length <= 16 && [s characterAtIndex:0] >= '1' &&
       [s characterAtIndex:0] <= '9');
  uint64_t v = 0;
  for (NSUInteger n = 0; n < s.length; n++) {
    unichar c = [s characterAtIndex:n];
    Need(c >= '0' && c <= '9');
    Need(v <= (FDIC1::Max - (c - '0')) / 10);
    v = v * 10 + c - '0';
  }
  return v;
}
}
std::shared_ptr<Parsed> Parse(NSString *app, NSArray<NSDictionary *> *rows) {
    auto s = std::make_shared<Parsed>();
    Need([rows isKindOfClass:NSArray.class] && rows.count <= 9);
    NSString *base = FDIO2::Base(app),
             *prefix = [base stringByAppendingString:@"."];
    auto scope = [&](NSString *i) {
      Need(UUID(i) && (!s->installation || [s->installation isEqual:i]));
      s->installation = [i copy];
    };
    for (NSDictionary *a in rows) {
      NSString *name = a[(__bridge id)kSecAttrAccount];
      Need([name hasPrefix:prefix]);
      NSArray<NSString *> *p = [[name substringFromIndex:prefix.length]
          componentsSeparatedByString:@"."];
      NSString *role = p[0];
      if ([role isEqual:@"intent"]) {
        Need(p.count == 3 && !s->intent && Hex(p[2]));
        scope(p[1]);
        Need([FDIB2::Hash(FDIB2::Descriptor(FDIC1::Scope(app, p[1], @"ios")))
            isEqual:p[2]]);
        s->intent = p[2];
      } else if ([role isEqual:@"aes"] || [role isEqual:@"auth"]) {
        Need(p.count == 2);
        scope(p[1]);
        if ([role isEqual:@"aes"]) {
          Need(!s->aes);
          s->aes = true;
        } else {
          Need(!s->auth);
          s->auth = true;
        }
      } else if ([role isEqual:@"bound"] || [role isEqual:@"complete"]) {
        Need(p.count == 2 && Hex(p[1]));
        if ([role isEqual:@"bound"]) {
          Need(!s->bound);
          s->bound = p[1];
        } else {
          Need(!s->complete);
          s->complete = p[1];
        }
      } else if ([role isEqual:@"head-intent"]) {
        Need(p.count == 3 && !s->headIntent && Hex(p[2]));
        scope(p[1]);
        s->headIntent = p[2];
      } else if ([role isEqual:@"head-ready"]) {
        Need(p.count == 2 && !s->headReady && Hex(p[1]));
        s->headReady = p[1];
      } else if ([role isEqual:@"head"]) {
        Need(p.count == 5 && s->heads.size() < 2 && Hex(p[3]) && UUID(p[4]));
        scope(p[1]);
        s->heads.push_back({Version(p[2]), [p[3] copy], [p[4] copy]});
      } else
        Block();
      Need(s->attrs[name] == nil);
      s->attrs[name] = a;
    }
    // Validate complete grammar before any secret-material read.
    if (!s->installation)
      Need(!s->intent && !s->aes && !s->auth && !s->bound && !s->complete &&
           !s->headIntent && !s->headReady && s->heads.empty());
    else {
      Need(s->intent != nil);
      if (s->bound || s->complete)
        Need(s->aes && s->auth && s->bound);
      if (s->complete)
        Need([s->complete isEqual:s->bound]);
    }
    std::sort(
        s->heads.begin(), s->heads.end(),
        [](const FDIK2::Head &a, const FDIK2::Head &b) { return a.version < b.version; });
    if (s->headIntent || s->headReady || !s->heads.empty()) {
      Need(s->complete && s->headIntent);
      if (s->headReady)
        Need([s->headReady isEqual:s->headIntent] && !s->heads.empty());
      else
        Need(s->heads.size() <= 1);
      if (s->heads.size() == 2)
        Need(s->heads[0].version < FDIC1::Max &&
             s->heads[1].version == s->heads[0].version + 1);
      for (const auto &h : s->heads)
        if (!s->headReady || h.version == 1)
          Need(h.version == 1 && [h.digest isEqual:s->headIntent] &&
               [h.transaction isEqual:s->installation]);
    }
    return s;
}
}
