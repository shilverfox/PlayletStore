#pragma once
#include <cstdint>
#include <exception>
#include <functional>
#include <memory>
#include <limits>
#include <string>
#include <vector>
#include <utility>

namespace foundation::release {
// Native-only port. B1 must wrap actual RNInstance/ComponentInstance/ArkUI objects
// with stable, weak lifetime identity. Never construct these from JS IDs/tokens.
struct NativeObject {
  virtual ~NativeObject() = default;
};
using Object = std::shared_ptr<NativeObject>;
// Native first-party Plan binding, not a signature or JS-authored permit. The
// concrete handler instance mints/retains this immutable incarnation only after
// its private challenge receives the actual ArkTS Plan/record/HostLease echo.
struct PlanIdentity final {
  const std::string id, digest, scope, boot, realm, ticket, release, moduleA, moduleB;
  const uint64_t epoch, generation, revision;
  PlanIdentity(std::string i, std::string d, std::string s, std::string b, std::string r,
               std::string t, std::string rel, std::string a, std::string bb, uint64_t e,
               uint64_t g, uint64_t v)
      : id(std::move(i)), digest(std::move(d)), scope(std::move(s)), boot(std::move(b)),
        realm(std::move(r)), ticket(std::move(t)), release(std::move(rel)), moduleA(std::move(a)),
        moduleB(std::move(bb)), epoch(e), generation(g), revision(v) {}
  bool matches(const PlanIdentity &other) const {
    return id == other.id && digest == other.digest && scope == other.scope && boot == other.boot &&
           realm == other.realm && ticket == other.ticket && release == other.release &&
           moduleA == other.moduleA && moduleB == other.moduleB && epoch == other.epoch &&
           generation == other.generation && revision == other.revision;
  }
};
struct Authority {
  std::weak_ptr<NativeObject> instance, surface;
  std::string ticket;
  uint64_t lifecycle = 0, policy = 0;
  bool foreground = false, allowed = false;
  uint64_t validUntilMillis = std::numeric_limits<uint64_t>::max();
  std::shared_ptr<const PlanIdentity> plan{};
};
struct NodeState {
  Object parent, instance, surface;
  std::vector<Object> children;
  // Native layout size in physical pixels (not caller-provided style values).
  uint32_t width = 0, height = 0;
  bool attached = false;
  bool renderContentPresent = true;
};
struct Subscription {
  virtual ~Subscription() = default;
};
class NativeRenderPort {
public:
  virtual ~NativeRenderPort() = default;
  // MAIN atomicity contract for B1: these three leaf reads must be synchronous,
  // non-reentrant, must not pump events/run JS or invoke callbacks, and must read
  // current native values (never cached admission/time). Graph queries below may
  // revoke/reenter; core resamples these leaves AFTER all graph queries. Any
  // graph/ownership mutation during a graph query must synchronously revoke the
  // session or advance its native owner/authority epoch before that query returns.
  // B1 must not claim authority if it cannot supply this MAIN serialization.
  virtual bool isMainThread() const = 0;
  virtual uint64_t monotonicMillis() = 0;
  virtual Authority authority() = 0;
  // Fixed compiled slots, not remotely configurable native IDs.
  virtual Object compiledSlot(unsigned slot /* 0 or 1 */) = 0;
  virtual NodeState inspect(const Object &) = 0;
  // Only an actual native layout/draw callback may invoke the registered closure.
  // Registrations return unique ownership handles; unregister must not retry a
  // released handle. Core invalidates membership before attempting all cleanup.
  // Allocate the unique handle before installation. A throw must mean no native
  // registration exists; after installation return its handle even if cancellation
  // reentered. Failed unregister is reported, never claimed physically complete.
  virtual std::shared_ptr<Subscription> watchLayout(const Object &, std::function<void()>) = 0;
  virtual std::shared_ptr<Subscription> watchDraw(const Object &, std::function<void()>) = 0;
  virtual void unregister(const std::shared_ptr<Subscription> &) = 0;
  virtual void requestDraw(const Object &) = 0;
};
enum class RenderPhase { Reserved, Armed, EvidenceReady, Cancelled, Failed };
struct DrawEvidence {
  std::string ticket;
  uint64_t lifecycle, policy, observedAt;
  std::shared_ptr<const PlanIdentity> plan;
};
struct RenderResult {
  RenderPhase phase = RenderPhase::Reserved;
  std::string firstCode;
  std::exception_ptr firstError;
  unsigned cleanupAttempts = 0;
  unsigned cleanupFailures = 0;
  bool unsafeCleanupSkipped = false;
};
// No Boot/health/permission effect. Evidence means two specific native root draw
// callbacks, not GPU presentation, descendant/business readiness, or pixel proof.
// All methods/destruction and native callbacks belong on MAIN. B1 must arrange
// periodic checkpoint() calls to enforce a deadline even without native events.
// Off-MAIN destruction records failure and skips unsafe native UI cleanup; this
// is NOT physical completion. B1 must own/destroy the registry on MAIN.
// RenderResult/exception_ptr are native-only diagnostics, never serialized to JS.
// Every consumer must recheck current authority before any later commit; the
// evidence sink cannot authorize Boot and may be revoked immediately afterward.
// Delivery has no Port query after its final native authority/clock/local-owner
// sample. This closes observed in-query staleness, NOT revocation after delivery;
// the consumer's final native precommit check is still mandatory.
// The production execution gate remains FALSE until actual B1/C device gates.
class FoundationReleaseRender final {
public:
  using EvidenceSink = std::function<void(const DrawEvidence &)>;
  static std::unique_ptr<FoundationReleaseRender>
  reserve(std::shared_ptr<NativeRenderPort>, EvidenceSink, uint64_t timeoutMillis = 30000);
  ~FoundationReleaseRender() noexcept;
  FoundationReleaseRender(const FoundationReleaseRender &) = delete;
  FoundationReleaseRender &operator=(const FoundationReleaseRender &) = delete;
  void arm();
  bool checkpoint();
  // Called by native B2c precommit after its final exact-owner checks. This
  // completes only initial draw acquisition; current leases/graph still apply.
  void completeHandshake();
  void cancel(); // invalidates first; all unregisters attempted; first error rethrown
  std::shared_ptr<const RenderResult> result() const;

private:
  struct State;
  explicit FoundationReleaseRender(std::shared_ptr<State>);
  std::shared_ptr<State> state_;
};
// SDK userData is opaque; tokens are never dereferenced and never reused, even
// across router instances. Native ABI must preserve uintptr_t<->void* exactly.
// Actual SDK adapter probes this boundary; unsupported ABI fails closed.
class NativeCallbackRouter final {
public:
  using Token = uintptr_t;
  struct Registration;
  explicit NativeCallbackRouter(size_t maxActive = 4096);
  ~NativeCallbackRouter();
  std::shared_ptr<Registration> open(std::function<void()> callback);
  void close(const std::shared_ptr<Registration> &);
  bool invoke(void *opaqueUserData) noexcept;
  size_t activeCount() const;
  static Token checkedNext(Token current); // pure overflow guard, never resets global allocator
  static void *userData(const std::shared_ptr<Registration> &);
  static Token token(const std::shared_ptr<Registration> &);
  static unsigned inFlight(const std::shared_ptr<Registration> &);
  static std::exception_ptr firstError(const std::shared_ptr<Registration> &);

private:
  struct Impl;
  std::shared_ptr<Impl> impl_;
};
} // namespace foundation::release

#if defined(FOUNDATION_RELEASE_RNOH_ADAPTER)
namespace rnoh {
class ArkTSMessageHandler;
}
namespace foundation::release {
std::shared_ptr<rnoh::ArkTSMessageHandler> createRnohRenderHandler();
}
#endif
