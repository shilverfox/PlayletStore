#import "FoundationDeepLinkInboxKeyProviderV1.h"
#import <CommonCrypto/CommonDigest.h>
#import <CommonCrypto/CommonHMAC.h>
#import "FoundationDeepLinkInboxNamespaceV1.h"
namespace FDIK2 {
namespace {
[[noreturn]] void Block() {
  @throw [NSException exceptionWithName:@"FoundationDeepLinkInboxKeyProviderV1"
                                 reason:@"E_INBOX_KEY_STATE_BLOCKED"
                               userInfo:nil];
}
void Need(BOOL b) {
  if (!b)
    Block();
}
NSData *Copy(NSData *d) {
  return [NSData dataWithBytes:d.bytes length:d.length];
}
bool Equal(NSData *a, NSData *b) {
  if (a.length != b.length)
    return false;
  const uint8_t *x = (const uint8_t *)a.bytes, *y = (const uint8_t *)b.bytes;
  uint8_t out = 0;
  for (NSUInteger i = 0; i < a.length; i++)
    out |= x[i] ^ y[i];
  return out == 0;
}
NSData *MAC(NSData *k, NSData *input) {
  Need(k.length == 32);
  uint8_t h[CC_SHA256_DIGEST_LENGTH];
  CCHmac(kCCHmacAlgSHA256, k.bytes, k.length, input.bytes, input.length, h);
  return [NSData dataWithBytes:h length:sizeof(h)];
}
void Put(NSMutableData *out, NSData *b) {
  Need(b.length <= UINT32_MAX);
  uint8_t p[4] = {(uint8_t)(b.length >> 24), (uint8_t)(b.length >> 16),
                  (uint8_t)(b.length >> 8), (uint8_t)b.length};
  [out appendBytes:p length:4];
  [out appendData:b];
}
NSData *Empty(const FDIC1::Scope &s) {
  return FDIC1::Encode(
      @{
        @"appId" : s.appId,
        @"formatVersion" : @1,
        @"inboxInstallation" : s.installation,
        @"platform" : @"ios",
        @"purpose" : @"native-deep-link-ingress-v1",
        @"version" : @1,
        @"nextIngressSeq" : @1,
        @"timeFloor" : @0,
        @"records" : @[],
        @"episodes" : @[]
      },
      s);
}
} // namespace
namespace detail {
struct Owner {
  NSString *__strong app;
  std::shared_ptr<FDIO2::Keychain> chain;
  Owner(NSString *a, std::shared_ptr<FDIO2::Keychain> k)
      : app([a copy]), chain(std::move(k)) {
    FDIC1::App(app);
  }
};
struct Snapshot : FDIN3::Parsed {
  NSMutableDictionary<NSString *, NSData *> *__strong materials =
      [NSMutableDictionary dictionary];
  Phase phase() const {
    return !installation ? Phase::NoInstallationEvidence
           : complete    ? Phase::Completed
           : bound       ? Phase::Bound
                         : Phase::InProgress;
  }
  HeadStage stage() const {
    return headReady      ? (heads.size() == 1 ? HeadStage::ReadySingle
                                               : HeadStage::ReadyPair)
           : heads.size() ? HeadStage::SeedHead
           : headIntent   ? HeadStage::SeedIntent
                          : HeadStage::Unseeded;
  }
};
struct Initial {
  NSData *__strong plain;
  const FDIC1::Scope scope;
  Initial(NSData *d, const FDIC1::Scope &s) : plain(Copy(d)), scope(s) {}
};
struct HeadProof {
  std::shared_ptr<const Snapshot> snapshot;
  NSArray<NSData *> *__strong tags;
  HeadProof(std::shared_ptr<const Snapshot> s, NSArray *t)
      : snapshot(std::move(s)), tags([t copy]) {}
};
struct Access {
  static std::shared_ptr<KeyProvider>
  provider(NSString *a, std::shared_ptr<FDIO2::Keychain> k) {
    Need([k->service() isEqual:FDIO2::Service(a)]);
    return std::shared_ptr<KeyProvider>(
        new KeyProvider(std::make_shared<Owner>(a, std::move(k))));
  }
  static std::shared_ptr<Snapshot> read(const Owner &o) {
    auto s = std::make_shared<Snapshot>();
    static_cast<FDIN3::Parsed &>(*s) = *FDIN3::Parse(o.app, o.chain->discoverAttributes());
    for (NSString *name in s->attrs) {
      NSDictionary *d = o.chain->loadExact(name, s->attrs[name]);
      s->materials[name] = d[@"material"];
    }
    return s;
  }
  static bool same(const Snapshot &a, const Snapshot &b) {
    if (![a.attrs isEqual:b.attrs] || a.materials.count != b.materials.count)
      return false;
    for (NSString *n in a.materials) {
      if (!b.materials[n] || !Equal(a.materials[n], b.materials[n]))
        return false;
    }
    return true;
  }
  static std::shared_ptr<Snapshot> observe(const Owner &o) {
    auto a = read(o), b = read(o);
    Need(same(*a, *b));
    return b;
  }
  static NSData *key(const Owner &o, const Snapshot &s, NSString *role) {
    Need(s.installation != nil);
    NSString *n = [NSString
        stringWithFormat:@"%@.%@.%@", FDIO2::Base(o.app), role, s.installation];
    NSData *k = s.materials[n];
    Need(k.length == 32);
    return k;
  }
  static NSData *decrypt(const Owner &o, const Snapshot &s,
                         const FDIB2::Decoded &b) {
    NSData *tag = MAC(key(o, s, @"auth"), b->possessionInput());
    Need(Equal(tag, b->tag32()));
    FDIC1::Scope scope(o.app, s.installation, @"ios");
    NSData *clear =
        FDIE1::OpenActive(b->activeFrame(), scope, key(o, s, @"aes"))
            ->canonicalBytes();
    Need(Equal(clear, Empty(scope)));
    return clear;
  }
  static std::shared_ptr<const InitialCandidate> initial(const Owner &o,
                                                         NSData *raw) {
    NSData *copy = FDIB2::Preflight(raw);
    auto a = read(o);
    Need(a->bound && a->installation && a->aes && a->auth);
    FDIC1::Scope scope(o.app, a->installation, @"ios");
    auto b = FDIB2::Decode(copy, scope);
    Need([b->rawHash() isEqual:a->bound]);
    NSData *one = decrypt(o, *a, b);
    auto next = read(o);
    Need(same(*a, *next));
    NSData *two = decrypt(o, *next, b);
    Need(Equal(one, two));
    Need(same(*next, *read(o)));
    return std::shared_ptr<const InitialCandidate>(
        new InitialCandidate(std::make_shared<Initial>(two, scope)));
  }
  static NSArray<NSData *> *headTags(const Owner &o, const Snapshot &s) {
    NSMutableArray *out = [NSMutableArray array];
    for (NSString *n in
         [[s.attrs allKeys] sortedArrayUsingSelector:@selector(compare:)]) {
      NSString *role = [[[n substringFromIndex:FDIO2::Base(o.app).length + 1]
          componentsSeparatedByString:@"."] firstObject];
      if (![role hasPrefix:@"head"])
        continue;
      static const char domain[] =
          "foundation-deeplink-inbox-head-possession-v1";
      NSMutableData *input = [NSMutableData dataWithBytes:domain
                                                   length:sizeof(domain)];
      Put(input, [role dataUsingEncoding:NSASCIIStringEncoding]);
      Put(input, [n dataUsingEncoding:NSASCIIStringEncoding]);
      [out addObject:MAC(s.materials[n], input)];
    }
    return [out copy];
  }
  static std::shared_ptr<const HeadObservation> heads(const Owner &o) {
    auto a = read(o);
    NSArray *one = headTags(o, *a);
    auto b = read(o);
    Need(same(*a, *b));
    NSArray *two = headTags(o, *b);
    Need(one.count == two.count);
    for (NSUInteger i = 0; i < one.count; i++)
      Need(Equal(one[i], two[i]));
    Need(same(*b, *read(o)));
    return std::shared_ptr<const HeadObservation>(
        new HeadObservation(std::make_shared<HeadProof>(b, two)));
  }
  static Discovery discovery(const Owner &o) {
    auto s = observe(o);
    return Discovery(s->phase(), s->installation);
  }
};
} // namespace detail
Discovery::Discovery(Phase p, NSString *i)
    : phase_(p), installation_([i copy]) {}
Phase Discovery::phase() const { return phase_; }
NSString *Discovery::inboxInstallation() const { return [installation_ copy]; }
InitialCandidate::InitialCandidate(std::shared_ptr<const detail::Initial> v)
    : value_(std::move(v)) {}
NSData *InitialCandidate::canonicalBytes() const { return Copy(value_->plain); }
NSDictionary *InitialCandidate::ledger() const {
  return FDIC1::Decode(value_->plain, value_->scope);
}
HeadObservation::HeadObservation(std::shared_ptr<const detail::HeadProof> v)
    : value_(std::move(v)) {}
HeadStage HeadObservation::stage() const { return value_->snapshot->stage(); }
std::vector<Head> HeadObservation::heads() const {
  std::vector<Head> out;
  for (const auto &h : value_->snapshot->heads)
    out.push_back({h.version, [h.digest copy], [h.transaction copy]});
  return out;
}
KeyProvider::KeyProvider(std::shared_ptr<const detail::Owner> o)
    : owner_(std::move(o)) {}
std::shared_ptr<KeyProvider> KeyProvider::ForCurrentApp() {
  NSString *a = NSBundle.mainBundle.bundleIdentifier;
  FDIC1::App(a);
  return detail::Access::provider(a, FDIO2::Keychain::ForCurrentApp());
}
Discovery KeyProvider::observeExisting() const {
  return detail::Access::discovery(*owner_);
}
std::shared_ptr<const InitialCandidate>
KeyProvider::openBoundInitial(NSData *b) const {
  return detail::Access::initial(*owner_, b);
}
std::shared_ptr<const HeadObservation>
KeyProvider::observeHeadsExisting() const {
  return detail::Access::heads(*owner_);
}
#ifdef FOUNDATION_INBOX_KEYS_TEST_PORTS
std::shared_ptr<KeyProvider>
KeyProvider::SyntheticForApp(NSString *a, FDIO2::Keychain::CopyPort p) {
  return detail::Access::provider(
      a, FDIO2::Keychain::SyntheticForApp(a, std::move(p)));
}
#endif
} // namespace FDIK2
