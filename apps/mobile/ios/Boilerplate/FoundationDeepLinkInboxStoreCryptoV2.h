#pragma once
#import "FoundationDeepLinkInboxCodecV1.h"
#include <memory>

// Native-private S1 primitive only. Existing 32B material is not proof of
// Keychain origin, installation authority, current identity, or delivery grant.
namespace FDISE2 {
static constexpr NSUInteger HeaderBytes = 10, MaxFrameBytes = 524326;
class CryptoCandidate;
using Candidate = std::shared_ptr<const CryptoCandidate>;
NSData *SealActive(NSDictionary *ledger, const FDIC1::Scope &scope,
                   NSData *existing32ByteKey);
Candidate OpenActive(NSData *frame, const FDIC1::Scope &scope,
                     NSData *existing32ByteKey);

class CryptoCandidate final {
  NSData *__strong plain_;
  const FDIC1::Scope scope_;
  NSString *__strong hash_;
  CryptoCandidate(NSData *plain, const FDIC1::Scope &scope, NSString *hash);
  friend Candidate OpenActive(NSData *, const FDIC1::Scope &, NSData *);

public:
  CryptoCandidate(const CryptoCandidate &) = delete;
  CryptoCandidate &operator=(const CryptoCandidate &) = delete;
  NSDictionary *ledger() const;
  NSData *canonicalBytes() const;
  NSString *frameHash() const;
  NSString *description() const;
};
} // namespace FDISE2
