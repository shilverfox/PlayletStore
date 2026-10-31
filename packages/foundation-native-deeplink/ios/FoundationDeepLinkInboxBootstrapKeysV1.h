#pragma once
#import "FoundationDeepLinkInboxBootstrapFilesV1.h"
#import "FoundationDeepLinkInboxKeyProviderV1.h"
namespace FDIBK2 {
class BindingProof;
struct Snapshot {
  NSString *__strong installation = nil, *__strong intent = nil,
                     *__strong bound = nil, *__strong complete = nil,
                     *__strong headIntent = nil, *__strong headReady = nil;
  bool aes = false, auth = false;
  NSUInteger count = 0;
  std::vector<FDIK2::Head> heads;
};
class Keys final : public std::enable_shared_from_this<Keys> {
  struct State;
  std::shared_ptr<State> state_;
  Keys(NSString *, std::shared_ptr<FDIO2::Keychain>,
       std::shared_ptr<FDIK2::KeyProvider>, std::shared_ptr<FDIBF2::Lease>);
  friend struct FDIBS2::detail::Access;
  friend struct FDIBS2::detail::HeadAccess;
  friend class BindingProof;
  NSData *checkBinding(NSData *, bool requireBound) const;
  void append(NSString *account);

public:
  Snapshot observe() const;
  FDIC1::Scope scope() const;
  void createIntent(const FDIC1::Scope &);
  void provisionInitialKeys();
  std::shared_ptr<const BindingProof> createInitialBinding();
  std::shared_ptr<const BindingProof> authenticateInitial(NSData *) const;
  std::shared_ptr<const BindingProof> authenticateBound(NSData *) const;
  void appendBound(const std::shared_ptr<const FDIBF2::DurableBinding> &);
  void appendComplete(const std::shared_ptr<const FDIBF2::DurableInitial> &);
  void seedInitialHead(const std::shared_ptr<const FDIBF2::DurableInitial> &);
};
class BindingProof final {
  std::shared_ptr<const Keys> owner_;
  NSData *__strong raw_, *__strong frame_;
  bool bound_;
  const FDIC1::Scope scope_;
  BindingProof(std::shared_ptr<const Keys>, NSData *, bool);
  friend class Keys;

public:
  NSData *checkedBytes() const;
  // Captured data only; checkedBytes is the mandatory live authority check.
  FDIC1::Scope scope() const;
  NSData *activeFrame() const;
  void requireBound() const;
};
} // namespace FDIBK2
