#pragma once
#import "FoundationDeepLinkInboxBootstrapCodecV1.h"
#import "FoundationDeepLinkInboxKeychainV1.h"
#include <vector>

// Native-private read-only S2. Neither namespace absence nor a returned initial
// candidate authorizes initialization, ingestion, current Store or delivery.
namespace FDIK2 {
namespace detail {
struct Access;
struct Owner;
struct Snapshot;
struct Initial;
struct HeadProof;
} // namespace detail
enum class Phase { NoInstallationEvidence, InProgress, Bound, Completed };
enum class HeadStage { Unseeded, SeedIntent, SeedHead, ReadySingle, ReadyPair };
struct Head final {
  uint64_t version;
  NSString *__strong digest;
  NSString *__strong transaction;
};
class Discovery final {
  Phase phase_;
  NSString *__strong installation_;
  Discovery(Phase, NSString *);
  friend struct detail::Access;

public:
  Phase phase() const;
  NSString *inboxInstallation() const;
};
class InitialCandidate final {
  std::shared_ptr<const detail::Initial> value_;
  explicit InitialCandidate(std::shared_ptr<const detail::Initial>);
  friend struct detail::Access;

public:
  InitialCandidate(const InitialCandidate &) = delete;
  NSData *canonicalBytes() const;
  NSDictionary *ledger() const;
};
class HeadObservation final {
  std::shared_ptr<const detail::HeadProof> value_;
  explicit HeadObservation(std::shared_ptr<const detail::HeadProof>);
  friend struct detail::Access;

public:
  HeadObservation(const HeadObservation &) = delete;
  HeadStage stage() const;
  std::vector<Head> heads() const;
};
class KeyProvider final {
  std::shared_ptr<const detail::Owner> owner_;
  explicit KeyProvider(std::shared_ptr<const detail::Owner>);
  friend struct detail::Access;

public:
  static std::shared_ptr<KeyProvider> ForCurrentApp();
  Discovery observeExisting() const;
  std::shared_ptr<const InitialCandidate>
  openBoundInitial(NSData *binding) const;
  std::shared_ptr<const HeadObservation> observeHeadsExisting() const;
#ifdef FOUNDATION_INBOX_KEYS_TEST_PORTS
  static std::shared_ptr<KeyProvider>
  SyntheticForApp(NSString *app, FDIO2::Keychain::CopyPort port);
#endif
};
} // namespace FDIK2
