#pragma once
#import "FoundationDeepLinkInboxBootstrapV1.h"
namespace FDIBS2 {
class SeedObservation final {
  SeedObservation() = default;
  friend struct detail::HeadAccess;

public:
  SeedObservation(const SeedObservation &) = delete;
};
class HeadBootstrap final {
  std::shared_ptr<const detail::Owner> owner_;
  explicit HeadBootstrap(std::shared_ptr<const detail::Owner>);
  friend struct detail::HeadAccess;

public:
  static std::shared_ptr<HeadBootstrap> ForCurrentApp();
  std::shared_ptr<const SeedObservation> seedInitialOrResume() const;
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
  static std::shared_ptr<HeadBootstrap>
  Synthetic(NSString *home, NSString *app, FDIO2::Keychain::CopyPort,
            FDIO2::Keychain::AddPort, FDIO2::Keychain::RandomPort,
            std::shared_ptr<FDIBF2::TestConfig> config = {});
#endif
};
} // namespace FDIBS2
