#pragma once
#import "FoundationDeepLinkInboxPreparedCodecV1.h"
// Native-private authenticated primitive. Explicit existing key bytes do not
// establish Keychain provenance, live file identity, protected commit or grant.
// No key lookup/export, caller nonce/AAD, Files/head/Journal/Store/Session API.
namespace FDIPE3 {
constexpr NSUInteger HeaderBytes = 10;
constexpr NSUInteger MinFrameBytes = FDIPC3::MinPlainBytes + 38;
constexpr NSUInteger MaxFrameBytes = FDIPC3::MaxPlainBytes + 38;
class PreparedCandidate;
using Candidate = std::shared_ptr<const PreparedCandidate>;
NSData *SealPrepared(NSData *beforeFrame, NSData *candidateFrame,
                     const FDIC1::Scope &expectedScope, NSString *transactionId,
                     NSData *existing32ByteKey);
Candidate OpenPrepared(NSData *preparedFrame, const FDIC1::Scope &expectedScope,
                       NSData *existing32ByteKey);
class PreparedCandidate final {
  const FDIC1::Scope scope_;
  NSString *__strong transaction_, *__strong hash_;
  const uint64_t beforeVersion_, afterVersion_;
  NSData *__strong before_, *__strong candidate_, *__strong beforePlain_,
      *__strong candidatePlain_;
  PreparedCandidate(const FDIC1::Scope &, NSString *, uint64_t, uint64_t,
                    NSData *, NSData *, NSData *, NSData *, NSString *);
  friend Candidate OpenPrepared(NSData *, const FDIC1::Scope &, NSData *);

public:
  PreparedCandidate(const PreparedCandidate &) = delete;
  PreparedCandidate &operator=(const PreparedCandidate &) = delete;
  FDIC1::Scope scope() const;
  NSString *transactionId() const;
  uint64_t beforeVersion() const;
  uint64_t afterVersion() const;
  NSData *beforeFrame() const;
  NSData *candidateFrame() const;
  NSData *beforeCanonicalBytes() const;
  NSData *candidateCanonicalBytes() const;
  NSDictionary *beforeLedger() const;
  NSDictionary *candidateLedger() const;
  NSString *frameHash() const;
  NSString *description() const;
};
} // namespace FDIPE3
