#import "FoundationDeepLinkInboxBootstrapKeysV1.h"
#import <CommonCrypto/CommonHMAC.h>
#import "FoundationDeepLinkInboxNamespaceV1.h"
namespace FDIBK2 {
namespace {
[[noreturn]] void Block() {
  @throw [NSException exceptionWithName:@"FoundationDeepLinkInboxBootstrapV1"
                                 reason:@"E_INBOX_KEY_STATE_BLOCKED"
                               userInfo:nil];
}
void Need(bool ok) {
  if (!ok)
    Block();
}
NSData *Copy(NSData *d) {
  return [NSData dataWithBytes:d.bytes length:d.length];
}
bool Equal(NSData *a, NSData *b) {
  if (a.length != b.length)
    return false;
  uint8_t x = 0;
  for (NSUInteger i = 0; i < a.length; i++)
    x |= ((const uint8_t *)a.bytes)[i] ^ ((const uint8_t *)b.bytes)[i];
  return x == 0;
}
NSData *Mac(NSData *k, NSData *input) {
  Need(k.length == 32);
  uint8_t out[32];
  CCHmac(kCCHmacAlgSHA256, k.bytes, k.length, input.bytes, input.length, out);
  return [NSData dataWithBytes:out length:32];
}
NSDictionary *EmptyLedger(const FDIC1::Scope &s) {
  return @{
    @"appId" : s.appId,
    @"episodes" : @[],
    @"formatVersion" : @1,
    @"inboxInstallation" : s.installation,
    @"nextIngressSeq" : @1,
    @"platform" : @"ios",
    @"purpose" : @"native-deep-link-ingress-v1",
    @"records" : @[],
    @"timeFloor" : @0,
    @"version" : @1
  };
}
} // namespace
struct Keys::State {
  NSString *__strong app;
  std::shared_ptr<FDIO2::Keychain> chain;
  std::shared_ptr<FDIK2::KeyProvider> provider;
  std::shared_ptr<FDIBF2::Lease> lease;
  State(NSString *a, std::shared_ptr<FDIO2::Keychain> c,
        std::shared_ptr<FDIK2::KeyProvider> p, std::shared_ptr<FDIBF2::Lease> l)
      : app([a copy]), chain(std::move(c)), provider(std::move(p)),
        lease(std::move(l)) {}
  struct Read {
    Snapshot summary;
    NSMutableDictionary<NSString *, NSDictionary *> *__strong attrs =
        [NSMutableDictionary dictionary];
    NSMutableDictionary<NSString *, NSData *> *__strong material =
        [NSMutableDictionary dictionary];
  };
  Read read() const;
  static bool same(const Read &, const Read &);
};
Keys::Keys(NSString *a, std::shared_ptr<FDIO2::Keychain> c,
           std::shared_ptr<FDIK2::KeyProvider> p,
           std::shared_ptr<FDIBF2::Lease> l)
    : state_(std::make_shared<State>(a, std::move(c), std::move(p),
                                     std::move(l))) {
  FDIC1::App(a);
  Need([a isEqual:state_->lease->app()] &&
       [state_->chain->service() isEqual:FDIO2::Service(a)]);
}
// This source only loads items already fully validated by the shared S2a
// nine-role verifier. Own before/after snapshots bind exact
// attributes+material, not a caller's parsed alias, to every effect and
// possession check.
bool Keys::State::same(const Read &a, const Read &b) {
  if (![a.attrs isEqual:b.attrs] || a.material.count != b.material.count)
    return false;
  for (NSString *n in a.material)
    if (!b.material[n] || !Equal(a.material[n], b.material[n]))
      return false;
  return true;
}
Keys::State::Read Keys::State::read() const {
  lease->checkpoint();
  Read out;
  auto parsed = FDIN3::Parse(app, chain->discoverAttributes());
  out.attrs = parsed->attrs;
  auto &s = out.summary;
  s.installation = parsed->installation; s.intent = parsed->intent;
  s.bound = parsed->bound; s.complete = parsed->complete;
  s.headIntent = parsed->headIntent; s.headReady = parsed->headReady;
  s.aes = parsed->aes; s.auth = parsed->auth; s.heads = parsed->heads;
  s.count = out.attrs.count;
  for (NSString *n in out.attrs) {
    lease->checkpoint();
    NSDictionary *loaded = chain->loadExact(n, out.attrs[n]);
    out.material[n] = loaded[@"material"];
  }
  lease->checkpoint();
  return out;
}
Snapshot Keys::observe() const {
  auto a = state_->read(), b = state_->read();
  Need(State::same(a, b));
  return b.summary;
}
FDIC1::Scope Keys::scope() const {
  auto s = observe();
  Need(s.installation != nil);
  return FDIC1::Scope(state_->app, s.installation, @"ios");
}
void Keys::append(NSString *account) {
  state_->lease->checkpoint();
  auto before = state_->read();
  Need(before.summary.count < 9 && before.attrs[account] == nil);
  state_->lease->preflightOSEffect();
  state_->chain->appendIndependent(account);
  auto after = state_->read();
  Need(after.summary.count == before.summary.count + 1 &&
       after.attrs[account] != nil);
  for (NSString *n in before.attrs)
    Need([before.attrs[n] isEqual:after.attrs[n]] &&
         Equal(before.material[n], after.material[n]));
  state_->lease->checkpoint();
}
static void UnboundDisk(const std::shared_ptr<FDIBF2::Lease> &l) {
  auto i = l->inventory();
  Need(!i.hasInbox && i.present[(size_t)FDIBF2::Leaf::BootLock] &&
       i.sidecar == 0);
  for (size_t n = 1; n < 9; n++)
    Need(!i.present[n]);
}
void Keys::createIntent(const FDIC1::Scope &s) {
  FDIC1::ValidScope(s);
  Need([s.appId isEqual:state_->app]);
  UnboundDisk(state_->lease);
  auto before = observe();
  Need(!before.installation && before.count == 0);
  append([NSString stringWithFormat:@"%@.intent.%@.%@",
                                    FDIO2::Base(state_->app), s.installation,
                                    FDIB2::Hash(FDIB2::Descriptor(s))]);
  auto after = observe();
  Need([after.installation isEqual:s.installation] &&
       [after.intent isEqual:FDIB2::Hash(FDIB2::Descriptor(s))] && !after.aes &&
       !after.auth && !after.bound && !after.complete);
}
void Keys::provisionInitialKeys() {
  UnboundDisk(state_->lease);
  auto s = observe();
  Need(s.installation && s.intent && !s.bound && !s.complete && !s.headIntent &&
       !s.headReady && s.heads.empty() && (!s.auth || s.aes));
  NSString *b = FDIO2::Base(state_->app);
  if (!s.aes)
    append([NSString stringWithFormat:@"%@.aes.%@", b, s.installation]);
  s = observe();
  Need(s.aes);
  if (!s.auth)
    append([NSString stringWithFormat:@"%@.auth.%@", b, s.installation]);
}
NSData *Keys::checkBinding(NSData *input, bool boundRequired) const {
  NSData *raw = FDIB2::Preflight(input);
  state_->lease->checkpoint();
  auto before = state_->read();
  auto s = before.summary;
  Need(s.installation && s.intent && s.aes && s.auth);
  FDIC1::Scope scope(state_->app, s.installation, @"ios");
  auto b = FDIB2::Decode(raw, scope);
  Need((!s.bound || [s.bound isEqual:b->rawHash()]) &&
       (!s.complete || [s.complete isEqual:b->rawHash()]) &&
       (!boundRequired || s.bound));
  NSString *base = FDIO2::Base(state_->app),
           *aes = [base stringByAppendingFormat:@".aes.%@", s.installation],
           *auth = [base stringByAppendingFormat:@".auth.%@", s.installation];
  auto decrypt = [&](const State::Read &r) {
    Need(Equal(Mac(r.material[auth], b->possessionInput()), b->tag32()));
    NSData *clear = FDIE1::OpenActive(b->activeFrame(), scope, r.material[aes])
                        ->canonicalBytes();
    Need(Equal(clear, FDIC1::Encode(EmptyLedger(scope), scope)));
    return clear;
  };
  NSData *first = decrypt(before);
  auto after = state_->read();
  Need(State::same(before, after));
  Need(Equal(first, decrypt(after)));
  Need(State::same(after, state_->read()));
  state_->lease->checkpoint();
  return Copy(raw);
}
BindingProof::BindingProof(std::shared_ptr<const Keys> k, NSData *raw, bool b)
    : owner_(std::move(k)), raw_(Copy(raw)), bound_(b),
      scope_(owner_->scope()) {
  frame_ = FDIB2::Decode(raw_, scope_)->activeFrame();
}
NSData *BindingProof::checkedBytes() const {
  return owner_->checkBinding(raw_, bound_);
}
FDIC1::Scope BindingProof::scope() const { return scope_; }
NSData *BindingProof::activeFrame() const { return Copy(frame_); }
void BindingProof::requireBound() const { Need(bound_); }
std::shared_ptr<const BindingProof>
Keys::authenticateInitial(NSData *raw) const {
  NSData *copy = checkBinding(raw, false);
  return std::shared_ptr<const BindingProof>(
      new BindingProof(shared_from_this(), copy, false));
}
std::shared_ptr<const BindingProof> Keys::authenticateBound(NSData *raw) const {
  NSData *copy = checkBinding(raw, true);
  return std::shared_ptr<const BindingProof>(
      new BindingProof(shared_from_this(), copy, true));
}
std::shared_ptr<const BindingProof> Keys::createInitialBinding() {
  UnboundDisk(state_->lease);
  auto before = state_->read();
  auto s = before.summary;
  Need(s.installation && s.aes && s.auth && !s.bound && !s.complete &&
       !s.headIntent && !s.headReady && s.heads.empty());
  FDIC1::Scope scope(state_->app, s.installation, @"ios");
  NSString *b = FDIO2::Base(state_->app);
  NSData *frame = FDIE1::SealActive(
      EmptyLedger(scope), scope,
      before.material[[b stringByAppendingFormat:@".aes.%@", s.installation]]);
  NSData *unsignedBytes =
      FDIB2::Encode(scope, frame, [NSMutableData dataWithLength:32]);
  NSData *tag = Mac(
      before.material[[b stringByAppendingFormat:@".auth.%@", s.installation]],
      FDIB2::Decode(unsignedBytes, scope)->possessionInput());
  NSData *raw = FDIB2::Encode(scope, frame, tag);
  Need(State::same(before, state_->read()));
  return authenticateInitial(raw);
}
void Keys::appendBound(
    const std::shared_ptr<const FDIBF2::DurableBinding> &proof) {
  Need((bool)proof);
  NSData *raw = proof->checkedBytes();
  auto b = FDIB2::Decode(checkBinding(raw, false), scope());
  auto s = observe();
  Need(!s.complete && !state_->lease->inventory().hasInbox);
  if (!s.bound) {
    state_->lease->preflightBound(authenticateInitial(raw));
    append([FDIO2::Base(state_->app)
        stringByAppendingFormat:@".bound.%@", b->rawHash()]);
  }
  Need([observe().bound isEqual:b->rawHash()]);
  state_->provider->openBoundInitial(raw);
}
void Keys::appendComplete(
    const std::shared_ptr<const FDIBF2::DurableInitial> &proof) {
  Need((bool)proof);
  NSData *raw = proof->checkedBytes();
  auto b = FDIB2::Decode(checkBinding(raw, true), scope());
  proof->checkedFor(b->scope(), b->activeFrame());
  auto s = observe();
  Need([s.bound isEqual:b->rawHash()]);
  if (!s.complete)
    append([FDIO2::Base(state_->app)
        stringByAppendingFormat:@".complete.%@", b->rawHash()]);
  Need([observe().complete isEqual:b->rawHash()]);
  state_->provider->openBoundInitial(raw);
}
void Keys::seedInitialHead(
    const std::shared_ptr<const FDIBF2::DurableInitial> &proof) {
  Need((bool)proof);
  NSData *raw = proof->checkedBytes();
  auto b = FDIB2::Decode(checkBinding(raw, true), scope());
  proof->checkedFor(b->scope(), b->activeFrame());
  NSString *digest = FDIB2::Hash(b->activeFrame()),
           *base = FDIO2::Base(state_->app),
           *installation = b->scope().installation;
  auto exact = [&]() {
    proof->checkedBytes();
    checkBinding(raw, true);
    auto s = observe();
    Need(s.complete && [s.complete isEqual:b->rawHash()] &&
         (!s.headIntent || [s.headIntent isEqual:digest]) &&
         (!s.headReady || [s.headReady isEqual:digest]) && s.heads.size() <= 1);
    for (const auto &h : s.heads)
      Need(h.version == 1 && [h.digest isEqual:digest] &&
           [h.transaction isEqual:installation]);
    return s;
  };
  auto s = exact();
  if (!s.headIntent) {
    append([NSString
        stringWithFormat:@"%@.head-intent.%@.%@", base, installation, digest]);
    s = exact();
  }
  if (s.heads.empty()) {
    append([NSString stringWithFormat:@"%@.head.%@.1.%@.%@", base, installation,
                                      digest, installation]);
    s = exact();
  }
  if (!s.headReady) {
    append([base stringByAppendingFormat:@".head-ready.%@", digest]);
    s = exact();
  }
  Need(s.headReady && s.heads.size() == 1 &&
       state_->provider->observeHeadsExisting()->stage() ==
           FDIK2::HeadStage::ReadySingle);
}
} // namespace FDIBK2
