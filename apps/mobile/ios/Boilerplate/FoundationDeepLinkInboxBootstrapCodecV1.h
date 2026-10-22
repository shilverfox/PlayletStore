#pragma once
#import "FoundationDeepLinkInboxCryptoV1.h"
#include <memory>

// Native-private, unverified byte framing. No creation, OS authority or grant.
namespace FDIB2 {
constexpr NSUInteger MaxBindingBytes = 16384;
NSData *Descriptor(const FDIC1::Scope &scope);
NSString *Hash(NSData *bytes);
NSData *Preflight(NSData *bytes);
class Binding;
using Decoded = std::shared_ptr<const Binding>;
Decoded Decode(NSData *bytes, const FDIC1::Scope &scope);
NSData *Encode(const FDIC1::Scope &scope, NSData *activeFrame, NSData *tag32);
class Binding final {
  NSData *__strong raw_, *__strong frame_, *__strong tag_, *__strong body_;
  const FDIC1::Scope scope_;
  Binding(NSData *, NSData *, NSData *, NSData *, const FDIC1::Scope &);
  friend Decoded Decode(NSData *, const FDIC1::Scope &);

public:
  Binding(const Binding &) = delete;
  Binding &operator=(const Binding &) = delete;
  NSData *bytes() const;
  NSData *activeFrame() const;
  NSData *tag32() const;
  NSData *possessionInput() const;
  NSString *rawHash() const;
  FDIC1::Scope scope() const;
};
} // namespace FDIB2
