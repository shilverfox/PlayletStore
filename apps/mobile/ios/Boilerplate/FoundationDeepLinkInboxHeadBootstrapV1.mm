#import "FoundationDeepLinkInboxHeadBootstrapV1.h"
namespace FDIBS2 {
namespace detail {
struct HeadAccess {
  static std::shared_ptr<HeadBootstrap> object(std::shared_ptr<const Owner> o) {
    return std::shared_ptr<HeadBootstrap>(new HeadBootstrap(std::move(o)));
  }
  static std::shared_ptr<const SeedObservation> seed(const HeadBootstrap &b) {
    const auto &o = *b.owner_;
    auto pre = o.provider->observeExisting();
    if (pre.phase() != FDIK2::Phase::Completed)
      @throw
          [NSException exceptionWithName:@"FoundationDeepLinkInboxBootstrapV1"
                                  reason:@"E_INBOX_KEY_STATE_BLOCKED"
                                userInfo:nil];
    std::shared_ptr<const SeedObservation> result;
    o.files->lockedExisting([&](std::shared_ptr<FDIBF2::Lease> lease) {
      auto keys = std::shared_ptr<FDIBK2::Keys>(
          new FDIBK2::Keys(o.app, o.chain, o.provider, lease));
      NSData *raw = lease->read(FDIBF2::Leaf::Binding);
      if (!raw)
        @throw
            [NSException exceptionWithName:@"FoundationDeepLinkInboxBootstrapV1"
                                    reason:@"E_INBOX_KEY_STATE_BLOCKED"
                                  userInfo:nil];
      auto proof = keys->authenticateBound(raw);
      lease->withExistingInbox([&] {
        auto durable = lease->durableInitial(proof);
        keys->seedInitialHead(durable);
        durable->checkedBytes();
        result = std::shared_ptr<const SeedObservation>(new SeedObservation());
      });
    });
    if (!result)
      @throw
          [NSException exceptionWithName:@"FoundationDeepLinkInboxBootstrapV1"
                                  reason:@"E_INBOX_KEY_STATE_BLOCKED"
                                userInfo:nil];
    return result;
  }
};
} // namespace detail
HeadBootstrap::HeadBootstrap(std::shared_ptr<const detail::Owner> o)
    : owner_(std::move(o)) {}
std::shared_ptr<HeadBootstrap> HeadBootstrap::ForCurrentApp() {
  return detail::HeadAccess::object(detail::NativeOwner());
}
std::shared_ptr<const SeedObservation>
HeadBootstrap::seedInitialOrResume() const {
  @autoreleasepool {
    return detail::HeadAccess::seed(*this);
  }
}
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
std::shared_ptr<HeadBootstrap>
HeadBootstrap::Synthetic(NSString *h, NSString *a, FDIO2::Keychain::CopyPort c,
                         FDIO2::Keychain::AddPort add,
                         FDIO2::Keychain::RandomPort r,
                         std::shared_ptr<FDIBF2::TestConfig> cfg) {
  return detail::HeadAccess::object(detail::SyntheticOwner(
      h, a, std::move(c), std::move(add), std::move(r), std::move(cfg)));
}
#endif
} // namespace FDIBS2
