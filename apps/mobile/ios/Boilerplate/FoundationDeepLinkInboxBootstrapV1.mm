#import "FoundationDeepLinkInboxBootstrapV1.h"
namespace FDIBS2 {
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
NSDictionary *Empty(const FDIC1::Scope &s) {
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
namespace detail {
Owner::Owner(NSString *a, std::shared_ptr<FDIBF2::Files> f,
             std::shared_ptr<FDIO2::Keychain> c,
             std::shared_ptr<FDIK2::KeyProvider> p)
    : app([a copy]), files(std::move(f)), chain(std::move(c)),
      provider(std::move(p)) {
  FDIC1::App(app);
}
struct Access {
  static std::shared_ptr<const Owner> native() {
    NSString *a = NSBundle.mainBundle.bundleIdentifier;
    FDIC1::App(a);
    return std::shared_ptr<const Owner>(new Owner(
        a, FDIBF2::Files::ForCurrentApp(), FDIO2::Keychain::ForCurrentApp(),
        FDIK2::KeyProvider::ForCurrentApp()));
  }
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
  static std::shared_ptr<const Owner>
  synthetic(NSString *home, NSString *app, FDIO2::Keychain::CopyPort copy,
            FDIO2::Keychain::AddPort add, FDIO2::Keychain::RandomPort random,
            std::shared_ptr<FDIBF2::TestConfig> config) {
    auto provider = FDIK2::KeyProvider::SyntheticForApp(app, copy);
    auto chain = FDIO2::Keychain::SyntheticForBootstrap(
        app, std::move(copy), std::move(add), std::move(random));
    auto files = FDIBF2::Files::Synthetic(home, app, std::move(config));
    return std::shared_ptr<const Owner>(new Owner(
        app, std::move(files), std::move(chain), std::move(provider)));
  }
#endif

#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
  static void
  existing(const std::shared_ptr<const Owner> &o,
           const std::function<void(std::shared_ptr<FDIBF2::Lease>,
                                    std::shared_ptr<FDIBK2::Keys>)> &work) {
    o->files->lockedExisting([&](std::shared_ptr<FDIBF2::Lease> lease) {
      auto keys = std::shared_ptr<FDIBK2::Keys>(
          new FDIBK2::Keys(o->app, o->chain, o->provider, lease));
      lease->withExistingInbox([&] { work(lease, keys); });
    });
  }
#endif
  static std::shared_ptr<Bootstrap> object(std::shared_ptr<const Owner> o) {
    return std::shared_ptr<Bootstrap>(new Bootstrap(std::move(o)));
  }
  static std::shared_ptr<const BootstrapComplete>
  initialize(const Bootstrap &b) {
    const auto &o = *b.owner_;
    auto pre = o.provider->observeExisting();
    Need(o.provider->observeHeadsExisting()->stage() ==
         FDIK2::HeadStage::Unseeded);
    std::shared_ptr<const BootstrapComplete> result;
    auto work = [&](std::shared_ptr<FDIBF2::Lease> lease) {
      auto keys = std::shared_ptr<FDIBK2::Keys>(
          new FDIBK2::Keys(o.app, o.chain, o.provider, lease));
      auto state = keys->observe();
      Need(!state.headIntent && !state.headReady && state.heads.empty());
      auto inv = lease->inventory();
      // An empty namespace is observation only. This branch additionally
      // requires the concrete live bootstrap owner and exact absence of
      // Inbox/binding.
      if (!state.installation) {
        Need(!inv.hasInbox && !inv.present[(size_t)FDIBF2::Leaf::Binding] &&
             !inv.present[(size_t)FDIBF2::Leaf::BindingTemp]);
        NSString *i = [NSUUID.UUID.UUIDString lowercaseString];
        FDIC1::Scope scope(o.app, i, @"ios");
        NSUInteger frame = FDIC1::Encode(Empty(scope), scope).length + 38;
        NSUInteger binding = FDIB2::Descriptor(scope).length + frame + 45;
        lease->preflightInitial(binding, frame);
        keys->createIntent(scope);
        state = keys->observe();
      }
      Need(state.installation != nil);
      FDIC1::Scope scope(o.app, state.installation, @"ios");
      if (state.complete) {
        Need(state.bound && inv.hasInbox &&
             !inv.present[(size_t)FDIBF2::Leaf::BindingTemp]);
        NSData *raw = lease->read(FDIBF2::Leaf::Binding);
        Need(raw != nil);
        auto proof = keys->authenticateBound(raw);
        lease->withExistingInbox([&] {
          auto durable = lease->durableInitial(proof);
          durable->checkedBytes();
          keys->authenticateBound(raw);
          result = std::shared_ptr<const BootstrapComplete>(
              new BootstrapComplete(scope.installation));
        });
        return;
      }
      if (!state.bound) {
        Need(!inv.hasInbox);
        NSData *formal = lease->read(FDIBF2::Leaf::Binding),
               *temp = lease->read(FDIBF2::Leaf::BindingTemp);
        Need(!(formal && temp));
        std::shared_ptr<const FDIBK2::BindingProof> proof;
        if (formal || temp) {
          proof = keys->authenticateInitial(formal ?: temp);
        } else {
          NSUInteger frame = FDIC1::Encode(Empty(scope), scope).length + 38;
          NSUInteger binding = FDIB2::Descriptor(scope).length + frame + 45;
          lease->preflightInitial(binding, frame);
          keys->provisionInitialKeys();
          proof = keys->createInitialBinding();
        }
        auto durable = lease->publishBinding(proof);
        keys->appendBound(durable);
        state = keys->observe();
      }
      Need(state.bound != nil);
      NSData *raw = lease->read(FDIBF2::Leaf::Binding);
      Need(raw != nil && !lease->read(FDIBF2::Leaf::BindingTemp));
      auto proof = keys->authenticateBound(raw);
      lease->withBoundInbox(proof, [&] {
        lease->installInitial(proof);
        auto durable = lease->durableInitial(proof);
        keys->appendComplete(durable);
        durable->checkedBytes();
        keys->authenticateBound(raw);
        Need(keys->observe().complete != nil);
        result = std::shared_ptr<const BootstrapComplete>(
            new BootstrapComplete(scope.installation));
      });
    };
    // All durable OS prefixes were necessarily preceded by a durable
    // coordinator. Missing it after any OS material is corruption, never
    // permission to mkdir.
    if (pre.phase() == FDIK2::Phase::NoInstallationEvidence)
      o.files->lockedFreshOrUnbound(work);
    else
      o.files->lockedExisting(work);
    Need((bool)result);
    return result;
  }
};
std::shared_ptr<const Owner> NativeOwner() { return Access::native(); }
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
std::shared_ptr<const Owner>
SyntheticOwner(NSString *h, NSString *a, FDIO2::Keychain::CopyPort c,
               FDIO2::Keychain::AddPort add, FDIO2::Keychain::RandomPort r,
               std::shared_ptr<FDIBF2::TestConfig> cfg) {
  return Access::synthetic(h, a, std::move(c), std::move(add), std::move(r),
                           std::move(cfg));
}
#endif
} // namespace detail
BootstrapComplete::BootstrapComplete(NSString *i) : installation_([i copy]) {}
NSString *BootstrapComplete::inboxInstallation() const {
  return [installation_ copy];
}
Bootstrap::Bootstrap(std::shared_ptr<const detail::Owner> o)
    : owner_(std::move(o)) {}
std::shared_ptr<Bootstrap> Bootstrap::ForCurrentApp() {
  return detail::Access::object(detail::NativeOwner());
}
std::shared_ptr<const BootstrapComplete> Bootstrap::initializeOrResume() const {
  @autoreleasepool {
    return detail::Access::initialize(*this);
  }
}
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
std::shared_ptr<Bootstrap>
Bootstrap::Synthetic(NSString *h, NSString *a, FDIO2::Keychain::CopyPort c,
                     FDIO2::Keychain::AddPort add,
                     FDIO2::Keychain::RandomPort r,
                     std::shared_ptr<FDIBF2::TestConfig> cfg) {
  return detail::Access::object(detail::SyntheticOwner(
      h, a, std::move(c), std::move(add), std::move(r), std::move(cfg)));
}
void TestAccess::Existing(
    NSString *h, NSString *a, FDIO2::Keychain::CopyPort c,
    FDIO2::Keychain::AddPort add, FDIO2::Keychain::RandomPort r,
    const std::function<void(std::shared_ptr<FDIBF2::Lease>,
                             std::shared_ptr<FDIBK2::Keys>)> &work) {
  detail::Access::existing(detail::SyntheticOwner(h, a, std::move(c),
                                                  std::move(add), std::move(r),
                                                  {}),
                           work);
}
#endif
} // namespace FDIBS2
