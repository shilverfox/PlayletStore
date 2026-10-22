#pragma once
#import "FoundationDeepLinkInboxStoreCryptoV2.h"
#include <exception>
#include <memory>

// Native-private structural primitive only. A parsed body is not authenticated,
// current, durable, a Keychain proof, or a delivery/Session capability.
namespace FDISPC2 {
constexpr NSUInteger FixedBytes = 209, MinActiveBytes = 39;
constexpr NSUInteger MaxActiveBytes = FDISE2::MaxFrameBytes;
constexpr NSUInteger MinPlainBytes = FixedBytes + 1 + 2 * MinActiveBytes;
constexpr NSUInteger MaxPlainBytes = FixedBytes + 256 + 2 * MaxActiveBytes;
enum class ErrorCode { InvalidRequest, Authentication, Capacity };
class Error final : public std::exception {
  const ErrorCode code_;

public:
  explicit Error(ErrorCode code) noexcept : code_(code) {}
  ErrorCode code() const noexcept { return code_; }
  const char *what() const noexcept override;
};
class Reference final {
  NSData *__strong digest_;
public:
  const uint8_t mode; const uint64_t deepLinkRegistryVersion;
  Reference(uint8_t, uint64_t, NSData *);
  NSData *digestBytes() const;
};
class Structure;
using Parsed = std::shared_ptr<const Structure>;
NSData *Encode(const FDIC1::Scope &, NSString *transactionId,
               uint64_t beforeVersion, uint64_t afterVersion,
               NSData *beforeFrame, NSData *candidateFrame, const Reference &reference);
Parsed Decode(NSData *, const FDIC1::Scope &expectedScope);
class Structure final {
  const FDIC1::Scope scope_;
  NSString *__strong transaction_;
  const uint64_t beforeVersion_, afterVersion_;
  const Reference reference_;
  NSData *__strong before_, *__strong candidate_, *__strong beforeHash_,
      *__strong candidateHash_;
  Structure(const FDIC1::Scope &, NSString *, uint64_t, uint64_t, NSData *,
            NSData *, NSData *, NSData *, const Reference &);
  friend Parsed Decode(NSData *, const FDIC1::Scope &);

public:
  Structure(const Structure &) = delete;
  Structure &operator=(const Structure &) = delete;
  FDIC1::Scope scope() const;
  NSString *transactionId() const;
  uint64_t beforeVersion() const;
  uint64_t afterVersion() const;
  NSData *beforeFrame() const;
  NSData *candidateFrame() const;
  NSData *beforeHash() const;
  NSData *candidateHash() const;
  Reference reference() const;
  NSString *description() const;
};
namespace detail {
// Shape checks only; these do not confer authorization or authenticate a key.
void ValidateScope(const FDIC1::Scope &);
void ValidateTransaction(NSString *);
NSData *BoundedActive(NSData *, uint8_t version);
void ValidateReference(const Reference &);
} // namespace detail
} // namespace FDISPC2
