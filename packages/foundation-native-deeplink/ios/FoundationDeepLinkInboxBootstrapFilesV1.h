#pragma once
#import "FoundationDeepLinkInboxBootstrapCodecV1.h"
#import "FoundationDeepLinkInboxFilesV1.h"
#include <array>
#include <functional>
#include <memory>
namespace FDIH3 { namespace detail { struct Access; } }
namespace FDIBK2 {
class Keys;
class BindingProof;
} // namespace FDIBK2
namespace FDIBS2 {
namespace detail {
struct Access;
struct HeadAccess;
} // namespace detail
} // namespace FDIBS2
namespace FDIBF2 {
namespace detail {
struct Context;
struct State;
} // namespace detail
enum class Leaf {
  BootLock,
  Binding,
  BindingTemp,
  InboxLock,
  Marker,
  Active,
  ActiveTemp,
  Prepare,
  PrepareTemp
};
struct Inventory {
  std::array<uint64_t, 9> sizes{};
  std::array<bool, 9> present{};
  uint64_t sidecar = 0, inbox = 0;
  bool hasInbox = false;
};
class DurableBinding;
class DurableInitial;
class Lease final : public std::enable_shared_from_this<Lease> {
  std::shared_ptr<detail::State> state_;
  explicit Lease(std::shared_ptr<detail::State>);
  friend struct detail::State;
  friend class DurableBinding;
  friend class DurableInitial;

public:
  ~Lease();
  Lease(const Lease &) = delete;
  Lease &operator=(const Lease &) = delete;
  void checkpoint() const;
  NSString *app() const;
  Inventory inventory() const;
  NSData *read(Leaf) const;
  void preflightInitial(NSUInteger bindingBytes, NSUInteger frameBytes) const;
  void preflightOSEffect() const;
  void
  preflightBound(const std::shared_ptr<const FDIBK2::BindingProof> &) const;
  std::shared_ptr<const DurableBinding>
  publishBinding(const std::shared_ptr<const FDIBK2::BindingProof> &);
  void withBoundInbox(const std::shared_ptr<const FDIBK2::BindingProof> &,
                      const std::function<void()> &);
  void withExistingInbox(const std::function<void()> &);
  void installInitial(const std::shared_ptr<const FDIBK2::BindingProof> &);
  std::shared_ptr<const DurableInitial>
  durableInitial(const std::shared_ptr<const FDIBK2::BindingProof> &) const;
};
class DurableBinding final {
  struct Value;
  std::shared_ptr<const Value> value_;
  explicit DurableBinding(std::shared_ptr<const Value>);
  friend class Lease;

public:
  NSData *checkedBytes() const;
};
class DurableInitial final {
  struct Value;
  std::shared_ptr<const Value> value_;
  explicit DurableInitial(std::shared_ptr<const Value>);
  friend class Lease;

public:
  NSData *checkedBytes() const;
  void checkedFor(const FDIC1::Scope &, NSData *frame) const;
};
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
struct TestConfig {
  std::function<void(NSString *)> phase;
  uint64_t available = UINT64_MAX;
  size_t shortWrite = 0;
  unsigned waitMilliseconds = 3000;
};
#endif
class Files final {
  std::shared_ptr<const detail::Context> context_;
  explicit Files(std::shared_ptr<const detail::Context>);
  static std::shared_ptr<Files> ForCurrentApp();
  static std::shared_ptr<Files> ForCurrentAppJournalExisting();
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
  static std::shared_ptr<Files> SyntheticJournalExisting(NSString *, NSString *);
#endif
  void
  lockedFreshOrUnbound(const std::function<void(std::shared_ptr<Lease>)> &);
  void lockedExisting(const std::function<void(std::shared_ptr<Lease>)> &);
  friend struct FDIBS2::detail::Access;
  friend struct FDIBS2::detail::HeadAccess;
  friend struct FDIH3::detail::Access;

public:
#ifdef FOUNDATION_INBOX_BOOTSTRAP_TEST_PORTS
  static std::shared_ptr<Files>
  Synthetic(NSString *home, NSString *app,
            std::shared_ptr<TestConfig> config = {});
#endif
};
} // namespace FDIBF2
