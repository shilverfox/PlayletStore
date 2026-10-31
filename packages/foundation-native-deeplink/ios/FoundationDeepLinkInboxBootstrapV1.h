#pragma once
#import "FoundationDeepLinkInboxBootstrapKeysV1.h"
namespace FDIBS2 {
namespace detail {
struct Owner {
private:
  NSString *__strong app;
  std::shared_ptr<FDIBF2::Files> files;
  std::shared_ptr<FDIO2::Keychain> chain;
  std::shared_ptr<FDIK2::KeyProvider> provider;
  Owner(NSString *, std::shared_ptr<FDIBF2::Files>,
        std::shared_ptr<FDIO2::Keychain>, std::shared_ptr<FDIK2::KeyProvider>);
  friend struct Access;
  friend struct HeadAccess;
};
std::shared_ptr<const Owner> NativeOwner();
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
std::shared_ptr<const Owner>
SyntheticOwner(NSString *, NSString *, FDIO2::Keychain::CopyPort,
               FDIO2::Keychain::AddPort, FDIO2::Keychain::RandomPort,
               std::shared_ptr<FDIBF2::TestConfig>);
#endif
} // namespace detail
class BootstrapComplete final {
  NSString *__strong installation_;
  explicit BootstrapComplete(NSString *);
  friend struct detail::Access;

public:
  NSString *inboxInstallation() const;
};
class Bootstrap final {
  std::shared_ptr<const detail::Owner> owner_;
  explicit Bootstrap(std::shared_ptr<const detail::Owner>);
  friend struct detail::Access;

public:
  static std::shared_ptr<Bootstrap> ForCurrentApp();
  std::shared_ptr<const BootstrapComplete> initializeOrResume() const;
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
  static std::shared_ptr<Bootstrap>
  Synthetic(NSString *home, NSString *app, FDIO2::Keychain::CopyPort,
            FDIO2::Keychain::AddPort, FDIO2::Keychain::RandomPort,
            std::shared_ptr<FDIBF2::TestConfig> config = {});
#endif
};
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
// Explicit host-only observation seam. It still acquires real existing locks
// and authenticates through the same closed Keys; no supplied validator/bool.
struct TestAccess final {
  static void
  Existing(NSString *home, NSString *app, FDIO2::Keychain::CopyPort,
           FDIO2::Keychain::AddPort, FDIO2::Keychain::RandomPort,
           const std::function<void(std::shared_ptr<FDIBF2::Lease>,
                                    std::shared_ptr<FDIBK2::Keys>)> &);
};
#endif

} // namespace FDIBS2
