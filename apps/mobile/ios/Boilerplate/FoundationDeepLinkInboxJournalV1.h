#pragma once
#import "FoundationDeepLinkInboxHeadV1.h"
// Native-private complete Journal operation; no Store/Ingress/Session/bridge.
namespace FDIJ3 {
enum class ErrorCode { Blocked, RecoveryRequired, Unknown, InvalidRequest, Capacity };
class Error final : public std::exception {
  ErrorCode code_;
public:
  explicit Error(ErrorCode c) noexcept : code_(c) {}
  ErrorCode code() const noexcept { return code_; }
  const char *what() const noexcept override {
    switch(code_) {
      case ErrorCode::Blocked:return "E_INBOX_HEAD_BLOCKED";
      case ErrorCode::RecoveryRequired:return "E_INBOX_RECOVERY_REQUIRED";
      case ErrorCode::Unknown:return "E_INBOX_JOURNAL_UNKNOWN";
      case ErrorCode::InvalidRequest:return "E_INVALID_REQUEST";
      case ErrorCode::Capacity:return "E_INBOX_CAPACITY";
    }
    return "E_INBOX_HEAD_BLOCKED";
  }
};
enum class Status { Committed, Stable, DiscardedUnprepared };
class JournalObservation final {
  const FDIC1::Scope scope_;
  const Status status_;
  NSData *__strong canonical_;
  NSString *__strong hash_;
  JournalObservation(const FDIC1::Scope &s, Status status, NSData *c, NSString *h)
      :scope_(s),status_(status),canonical_([NSData dataWithBytes:c.bytes length:c.length]),hash_([h copy]) {}
  friend struct FDIH3::detail::Access;
public:
  JournalObservation(const JournalObservation &) = delete;
  JournalObservation &operator=(const JournalObservation &) = delete;
  Status status() const;
  NSData *canonicalBytes() const;
  NSDictionary *ledger() const;
  uint64_t version() const;
  NSString *frameHash() const;
  NSString *description() const;
};
class Journal final {
  std::shared_ptr<FDIH3::HeadWriter> writer_;
  explicit Journal(std::shared_ptr<FDIH3::HeadWriter>);
public:
  static std::shared_ptr<Journal> ForCurrentApp();
  std::shared_ptr<const JournalObservation> commitSuccessor(NSDictionary *) const;
  std::shared_ptr<const JournalObservation> recoverExisting() const;
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
  static std::shared_ptr<Journal> Synthetic(NSString *, NSString *, FDIO2::Keychain::CopyPort, FDIO2::Keychain::AddPort, FDIO2::Keychain::RandomPort, FDIO2::Keychain::DeletePort, std::shared_ptr<FDIF1::TestConfig> = {});
#endif
};
}
