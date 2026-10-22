#pragma once
#import "FoundationDeepLinkInboxBootstrapV1.h"
#import "FoundationDeepLinkInboxPreparedCryptoV1.h"
// Ordinary native-private layer. No Journal, Store, ingress, Session or bridge.
namespace FDISJ2 {class Journal;class JournalObservation;}
namespace FDIJ3 { class Journal; class JournalObservation; }
namespace FDIH3 {
namespace detail { struct Owner; struct State; struct Access; }
enum class ErrorCode { Blocked, RecoveryRequired, Unknown, Capacity };
class Error final : public std::exception {
  ErrorCode code_;
public:
  explicit Error(ErrorCode code) noexcept : code_(code) {}
  ErrorCode code() const noexcept { return code_; }
  const char *what() const noexcept override;
};
class ExistingCurrentObservation final {
  const FDIC1::Scope scope_;
  NSData *__strong canonical_;
  ExistingCurrentObservation(const FDIC1::Scope &, NSData *);
  friend struct detail::Access;
public:
  ExistingCurrentObservation(const ExistingCurrentObservation &) = delete;
  ExistingCurrentObservation &operator=(const ExistingCurrentObservation &) = delete;
  NSData *canonicalBytes() const;
  NSDictionary *ledger() const;
  NSString *description() const;
};
class WriterContext final {
  std::shared_ptr<detail::State> state_;
  explicit WriterContext(std::shared_ptr<detail::State>);
  friend struct detail::Access;
public:
  WriterContext(const WriterContext &) = delete;
  WriterContext &operator=(const WriterContext &) = delete;
  // Both derive their complete authenticated tuple from actual formal FDIP.
  // The context has no public file publication, raw key or caller tuple API.
  void advancePrepared();
  void collectPredecessor();
};
class HeadWriter final {
  static std::shared_ptr<HeadWriter> ForJournal();
  std::shared_ptr<const FDIJ3::JournalObservation> commitJournal(NSDictionary *) const;
  std::shared_ptr<const FDIJ3::JournalObservation> recoverJournal() const;
  friend class FDIJ3::Journal;
  friend class FDISJ2::Journal;
  std::shared_ptr<const FDISJ2::JournalObservation> commitStore(NSDictionary *)const;
  std::shared_ptr<const FDISJ2::JournalObservation> recoverStore()const;
  std::shared_ptr<const FDISJ2::JournalObservation> migrateStore()const;
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
  static std::shared_ptr<HeadWriter> SyntheticJournal(NSString *, NSString *, FDIO2::Keychain::CopyPort, FDIO2::Keychain::AddPort, FDIO2::Keychain::RandomPort, FDIO2::Keychain::DeletePort, std::shared_ptr<FDIF1::TestConfig>);
#endif
  std::shared_ptr<const detail::Owner> owner_;
  explicit HeadWriter(std::shared_ptr<const detail::Owner>);
  friend struct detail::Access;
public:
  static std::shared_ptr<HeadWriter> ForCurrentApp();
  void withExistingWritable(const std::function<void(std::shared_ptr<WriterContext>)> &) const;
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
  static std::shared_ptr<HeadWriter> Synthetic(
      NSString *home, NSString *app, FDIO2::Keychain::CopyPort,
      FDIO2::Keychain::AddPort, FDIO2::Keychain::RandomPort,
      FDIO2::Keychain::DeletePort,
      std::shared_ptr<FDIF1::TestConfig> = {});
#endif
};
class ExistingLoader final {
  std::shared_ptr<const detail::Owner> owner_;
  explicit ExistingLoader(std::shared_ptr<const detail::Owner>);
  friend struct detail::Access;
public:
  static std::shared_ptr<ExistingLoader> ForCurrentApp();
  std::shared_ptr<const ExistingCurrentObservation> loadExisting() const;
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
  static std::shared_ptr<ExistingLoader> Synthetic(
      NSString *home, NSString *app, FDIO2::Keychain::CopyPort,
      FDIO2::Keychain::AddPort, FDIO2::Keychain::RandomPort,
      FDIO2::Keychain::DeletePort,
      std::shared_ptr<FDIF1::TestConfig> = {});
#endif
};
}
