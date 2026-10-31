#include "FoundationReleaseRender.h"
#include <array>
#include <algorithm>
#include <atomic>
#include <limits>
#include <stdexcept>
#include <utility>
#include <mutex>
#include <unordered_map>

namespace foundation::release {
namespace {
bool same(const Object &a, const Object &b) {
  return a && b && a.get() == b.get() && !a.owner_before(b) && !b.owner_before(a);
}
[[noreturn]] void reject(const char *code) { throw std::runtime_error(code); }
} // namespace
struct FoundationReleaseRender::State : std::enable_shared_from_this<State> {
  struct Watch {
    std::shared_ptr<Subscription> handle;
    bool active = false;
  };
  std::shared_ptr<NativeRenderPort> port;
  EvidenceSink sink;
  std::shared_ptr<RenderResult> output = std::make_shared<RenderResult>();
  Authority captured;
  std::array<std::weak_ptr<NativeObject>, 2> slots, roots;
  std::array<bool, 2> drew{{false, false}};
  std::vector<std::shared_ptr<Watch>> watches;
  uint64_t started = 0, lastTime = 0, timeout = 0;
  bool active = true, delivered = false, handshakeComplete = false;
  std::atomic<bool> offMainCallback{false};
  bool validationInProgress = false, queryReentered = false;

  void main() {
    if (!port->isMainThread())
      reject("E_RENDER_MAIN_THREAD");
  }
  void record(const char *code, std::exception_ptr error) noexcept {
    if (!output->firstError) {
      output->firstCode = code;
      output->firstError = error;
    }
  }
  void stop(RenderPhase phase, const char *code = nullptr, std::exception_ptr error = {}) noexcept {
    if (error)
      record(code, error);
    active = false;
    output->phase = output->firstError ? RenderPhase::Failed : phase;
    // Invalidate the entire membership before native cleanup (which can reenter).
    for (auto &watch : watches)
      watch->active = false;
    if (!port->isMainThread()) {
      try {
        reject("E_RENDER_MAIN_THREAD_CLEANUP_REQUIRED");
      } catch (...) {
        record("E_RENDER_MAIN_THREAD_CLEANUP_REQUIRED", std::current_exception());
      }
      output->phase = RenderPhase::Failed;
      output->unsafeCleanupSkipped = true;
      return; // No off-MAIN native UI calls; adapter must destroy on MAIN.
    }
    auto owned = std::move(watches);
    watches.clear();
    for (auto &watch : owned) {
      if (!watch->handle)
        continue;
      ++output->cleanupAttempts;
      try {
        port->unregister(watch->handle);
      } catch (...) {
        ++output->cleanupFailures;
        record("E_RENDER_UNREGISTER", std::current_exception());
      }
    }
    if (output->firstError)
      output->phase = RenderPhase::Failed;
  }
  void validNode(const Object &node, bool sized) {
    if (!node)
      reject("E_RENDER_OBJECT_GONE");
    auto value = port->inspect(node);
    if (!value.attached || !same(value.instance, captured.instance.lock()) ||
        !same(value.surface, captured.surface.lock()))
      reject("E_RENDER_NODE_SCOPE");
    if (sized && !value.renderContentPresent)
      reject("E_RENDER_CONTENT_ABSENT");
    if (sized && (!value.width || !value.height || value.width > 16384 || value.height > 16384 ||
                  uint64_t(value.width) * value.height > 33554432))
      reject("E_RENDER_LAYOUT");
    auto current = node;
    std::vector<Object> seen;
    for (unsigned depth = 0; depth < 64; ++depth) {
      if (same(current, captured.surface.lock()))
        return;
      for (const auto &old : seen)
        if (same(old, current))
          reject("E_RENDER_PARENT_CYCLE");
      seen.push_back(current);
      auto ancestor = port->inspect(current);
      if (!ancestor.attached || !same(ancestor.instance, captured.instance.lock()) ||
          !same(ancestor.surface, captured.surface.lock()))
        reject("E_RENDER_NODE_SCOPE");
      current = ancestor.parent;
      if (!current)
        reject("E_RENDER_PARENT");
    }
    reject("E_RENDER_PARENT_DEPTH");
  }
  void localAdmission() {
    if (!active)
      reject("E_RENDER_CLOSED");
    if (offMainCallback.load())
      reject("E_RENDER_CALLBACK_THREAD");
    if (queryReentered)
      reject("E_RENDER_QUERY_REENTRY");
    if (captured.instance.expired() || captured.surface.expired())
      reject("E_RENDER_OBJECT_GONE");
    for (unsigned i = 0; i < 2; ++i) {
      if (slots[i].expired() || (rootChosen[i] && roots[i].expired()))
        reject("E_RENDER_OBJECT_GONE");
    }
  }
  void sampleAdmission() {
    // Native leaf reads: MAIN, no event pumping/JS/callbacks. All potentially
    // reentrant tree queries MUST precede the final invocation of this method.
    main();
    localAdmission();
    const auto current = port->authority();
    if (!same(current.instance.lock(), captured.instance.lock()) ||
        !same(current.surface.lock(), captured.surface.lock()) ||
        current.ticket != captured.ticket || current.lifecycle != captured.lifecycle ||
        current.policy != captured.policy || current.plan.get() != captured.plan.get() ||
        current.plan.owner_before(captured.plan) || captured.plan.owner_before(current.plan) ||
        !current.allowed || !current.foreground)
      reject("E_RENDER_AUTHORITY");
    // Clock is sampled AFTER authority and all tree queries, not their start.
    const auto now = port->monotonicMillis();
    if (now < lastTime || (!handshakeComplete && now - started >= timeout) ||
        now >= current.validUntilMillis)
      reject("E_RENDER_DEADLINE");
    lastTime = now;
    localAdmission();
  }
  void validate() {
    main();
    if (validationInProgress)
      reject("E_RENDER_QUERY_REENTRY");
    validationInProgress = true;
    struct EndValidation {
      bool &flag;
      ~EndValidation() { flag = false; }
    } end{validationInProgress};
    sampleAdmission();
    for (unsigned i = 0; i < 2; ++i) {
      auto slot = slots[i].lock();
      if (!same(slot, port->compiledSlot(i)))
        reject("E_RENDER_SLOT_REPLACED");
      validNode(slot, false);
      if (auto root = roots[i].lock()) {
        validNode(root, true);
        const auto children = port->inspect(slot).children;
        if (children.size() != 1 || !same(children[0], root) ||
            !same(port->inspect(root).parent, slot))
          reject("E_RENDER_CHILD_REPLACED");
      } else if (rootChosen[i])
        reject("E_RENDER_OBJECT_GONE");
    }
    // Last operation before returning to the delivery path: no tree/port
    // query occurs between this fresh sample and sink invocation. This cannot
    // authorize a later commit; consumers still need a final native precommit.
    sampleAdmission();
  }
  std::array<bool, 2> rootChosen{{false, false}};
  void event(unsigned index, bool draw, const std::weak_ptr<Watch> &membership) noexcept {
    if (!port->isMainThread()) {
      offMainCallback.store(true);
      return;
    }
    const auto watch = membership.lock();
    if (!active || !watch || !watch->active)
      return;
    if (validationInProgress) {
      queryReentered = true;
      return;
    }
    try {
      validate();
      if (draw) {
        if (!rootChosen[index] || !roots[index].lock())
          reject("E_RENDER_OBJECT_GONE");
        drew[index] = true;
        if (drew[0] && drew[1] && !delivered) {
          validate();
          delivered = true;
          output->phase = RenderPhase::EvidenceReady;
          sink({captured.ticket, captured.lifecycle, captured.policy, lastTime, captured.plan});
          if (active)
            validate();
        }
      } else if (output->phase != RenderPhase::Reserved)
        selectRoot(index);
    } catch (...) {
      stop(RenderPhase::Failed, "E_RENDER_CALLBACK", std::current_exception());
    }
  }
  void watch(unsigned i, bool draw, const Object &node) {
    auto member = std::make_shared<Watch>();
    watches.push_back(member);
    std::weak_ptr<State> weak = shared_from_this();
    std::weak_ptr<Watch> weakMember = member;
    auto callback = [weak, weakMember, i, draw]() {
      if (auto state = weak.lock())
        state->event(i, draw, weakMember);
    };
    // Callbacks during registration are deliberately ignored until ownership commits.
    auto handle = draw ? port->watchDraw(node, callback) : port->watchLayout(node, callback);
    if (!handle)
      reject("E_RENDER_REGISTRATION");
    member->handle = std::move(handle);
    // A reentrant native callback may cancel while the registration is in flight.
    if (!active) {
      ++output->cleanupAttempts;
      try {
        port->unregister(member->handle);
      } catch (...) {
        ++output->cleanupFailures;
        record("E_RENDER_UNREGISTER", std::current_exception());
      }
      member->handle.reset();
      reject("E_RENDER_CLOSED");
    }
    member->active = true;
  }
  void selectRoot(unsigned i) {
    if (rootChosen[i])
      return;
    const auto slot = slots[i].lock();
    const auto children = port->inspect(slot).children;
    if (children.empty())
      return;
    if (children.size() != 1)
      reject("E_RENDER_CHILD_COUNT");
    validNode(children[0], true);
    if (!same(port->inspect(children[0]).parent, slot))
      reject("E_RENDER_PARENT");
    roots[i] = children[0];
    rootChosen[i] = true;
    watch(i, true, children[0]);
    validate();
    port->requestDraw(children[0]); // request alone never creates evidence
  }
};
FoundationReleaseRender::FoundationReleaseRender(std::shared_ptr<State> state)
    : state_(std::move(state)) {}
std::unique_ptr<FoundationReleaseRender>
FoundationReleaseRender::reserve(std::shared_ptr<NativeRenderPort> port, EvidenceSink sink,
                                 uint64_t timeout) {
  if (!port || !sink || timeout == 0 || timeout > 60000)
    reject("E_RENDER_ARGUMENT");
  auto state = std::make_shared<State>();
  state->port = std::move(port);
  state->sink = std::move(sink);
  state->main();
  state->captured = state->port->authority();
  if (state->captured.ticket.empty() || state->captured.ticket.size() > 256 ||
      !state->captured.lifecycle || !state->captured.policy)
    reject("E_RENDER_AUTHORITY");
  state->started = state->lastTime = state->port->monotonicMillis();
  state->timeout = timeout;
  for (unsigned i = 0; i < 2; ++i)
    state->slots[i] = state->port->compiledSlot(i);
  auto result = std::unique_ptr<FoundationReleaseRender>(new FoundationReleaseRender(state));
  try {
    state->validate();
    if (same(state->slots[0].lock(), state->slots[1].lock()))
      reject("E_RENDER_SLOT_DUPLICATE");
    for (unsigned i = 0; i < 2; ++i) {
      if (!state->port->inspect(state->slots[i].lock()).children.empty())
        reject("E_RENDER_SLOT_NOT_EMPTY");
      state->watch(i, false, state->slots[i].lock());
    }
    state->validate();
  } catch (...) {
    auto error = std::current_exception();
    state->stop(RenderPhase::Failed, "E_RENDER_RESERVE", error);
    std::rethrow_exception(error);
  }
  return result;
}
FoundationReleaseRender::~FoundationReleaseRender() noexcept {
  state_->stop(RenderPhase::Cancelled);
}
void FoundationReleaseRender::arm() {
  const auto state = state_; // callback may synchronously destroy the public wrapper
  state->main();
  try {
    state->validate();
    if (state->output->phase != RenderPhase::Reserved)
      reject("E_RENDER_ALREADY_ARMED");
    state->output->phase = RenderPhase::Armed;
    for (unsigned i = 0; i < 2 && state->active; ++i)
      state->selectRoot(i);
    if (state->output->firstError)
      std::rethrow_exception(state->output->firstError);
  } catch (...) {
    auto error = std::current_exception();
    state->stop(RenderPhase::Failed, "E_RENDER_ARM", error);
    std::rethrow_exception(error);
  }
}
bool FoundationReleaseRender::checkpoint() {
  const auto state = state_;
  state->main();
  if (!state->active)
    return false;
  try {
    state->validate();
    return true;
  } catch (...) {
    state->stop(RenderPhase::Failed, "E_RENDER_CHECKPOINT", std::current_exception());
    return false;
  }
}
void FoundationReleaseRender::completeHandshake() {
  const auto state = state_;
  state->main();
  try {
    state->validate();
    if (!state->delivered || state->output->phase != RenderPhase::EvidenceReady)
      reject("E_RENDER_HANDSHAKE_INCOMPLETE");
    state->handshakeComplete = true;
  } catch (...) {
    state->stop(RenderPhase::Failed, "E_RENDER_HANDSHAKE", std::current_exception());
    throw;
  }
}
void FoundationReleaseRender::cancel() {
  const auto state = state_;
  state->main();
  state->stop(RenderPhase::Cancelled);
  if (state->output->firstError)
    std::rethrow_exception(state->output->firstError);
}
std::shared_ptr<const RenderResult> FoundationReleaseRender::result() const {
  return state_->output;
}
} // namespace foundation::release

namespace foundation::release {
struct NativeCallbackRouter::Registration {
  Token id = 0;
  mutable std::mutex mutex;
  bool active = true;
  unsigned flight = 0;
  std::function<void()> callback;
  std::exception_ptr failure;
};
struct NativeCallbackRouter::Impl {
  mutable std::mutex mutex;
  std::unordered_map<Token, std::shared_ptr<Registration>> registrations;
  size_t limit;
  explicit Impl(size_t value) : limit(value) {}
};
namespace {
std::mutex callbackTokenMutex;
uintptr_t nextCallbackToken = 1;
uintptr_t freshCallbackToken() {
  std::lock_guard<std::mutex> lock(callbackTokenMutex);
  const auto value = nextCallbackToken;
  nextCallbackToken = NativeCallbackRouter::checkedNext(value);
  return value;
}
} // namespace
NativeCallbackRouter::Token NativeCallbackRouter::checkedNext(Token current) {
  if (!current || current >= Token(std::numeric_limits<intptr_t>::max()))
    reject("E_RENDER_TOKEN_EXHAUSTED");
  return current + 1;
}
NativeCallbackRouter::NativeCallbackRouter(size_t limit) : impl_(std::make_shared<Impl>(limit)) {
  static_assert(sizeof(uintptr_t) == sizeof(void *) && sizeof(uintptr_t) >= 8,
                "native render requires 64-bit opaque userData ABI");
  if (!limit || limit > 65536)
    reject("E_RENDER_ROUTER_LIMIT");
}
NativeCallbackRouter::~NativeCallbackRouter() {
  std::lock_guard<std::mutex> lock(impl_->mutex);
  for (auto &entry : impl_->registrations) {
    std::lock_guard<std::mutex> routeLock(entry.second->mutex);
    entry.second->active = false;
  }
  impl_->registrations.clear();
}
std::shared_ptr<NativeCallbackRouter::Registration>
NativeCallbackRouter::open(std::function<void()> callback) {
  if (!callback)
    reject("E_RENDER_ROUTER_CALLBACK");
  auto value = std::make_shared<Registration>();
  value->id = freshCallbackToken();
  value->callback = std::move(callback);
  std::lock_guard<std::mutex> lock(impl_->mutex);
  if (impl_->registrations.size() >= impl_->limit)
    reject("E_RENDER_ROUTER_CAPACITY");
  impl_->registrations.emplace(value->id, value);
  return value;
}
void NativeCallbackRouter::close(const std::shared_ptr<Registration> &value) {
  if (!value)
    return;
  std::lock_guard<std::mutex> lock(impl_->mutex);
  auto found = impl_->registrations.find(value->id);
  if (found != impl_->registrations.end() && found->second == value)
    impl_->registrations.erase(found);
  std::lock_guard<std::mutex> routeLock(value->mutex);
  value->active = false;
}
bool NativeCallbackRouter::invoke(void *opaque) noexcept {
  std::shared_ptr<Registration> value;
  try {
    {
      std::lock_guard<std::mutex> lock(impl_->mutex);
      const auto found = impl_->registrations.find(reinterpret_cast<Token>(opaque));
      if (found == impl_->registrations.end())
        return false;
      value = found->second;
      std::lock_guard<std::mutex> routeLock(value->mutex);
      if (!value->active)
        return false;
      ++value->flight;
    }
    // Shared route survives close/destruction while the actual callback runs.
    try {
      value->callback();
    } catch (...) {
      std::lock_guard<std::mutex> routeLock(value->mutex);
      if (!value->failure)
        value->failure = std::current_exception();
    }
    {
      std::lock_guard<std::mutex> routeLock(value->mutex);
      --value->flight;
    }
    return true;
  } catch (...) {
    return false;
  } // never cross a C callback ABI with exceptions
}
size_t NativeCallbackRouter::activeCount() const {
  std::lock_guard<std::mutex> lock(impl_->mutex);
  return impl_->registrations.size();
}
void *NativeCallbackRouter::userData(const std::shared_ptr<Registration> &value) {
  return reinterpret_cast<void *>(token(value));
}
NativeCallbackRouter::Token
NativeCallbackRouter::token(const std::shared_ptr<Registration> &value) {
  if (!value)
    reject("E_RENDER_ROUTER_HANDLE");
  return value->id;
}
unsigned NativeCallbackRouter::inFlight(const std::shared_ptr<Registration> &value) {
  if (!value)
    return 0;
  std::lock_guard<std::mutex> lock(value->mutex);
  return value->flight;
}
std::exception_ptr NativeCallbackRouter::firstError(const std::shared_ptr<Registration> &value) {
  if (!value)
    return {};
  std::lock_guard<std::mutex> lock(value->mutex);
  return value->failure;
}
} // namespace foundation::release

#if defined(FOUNDATION_RELEASE_RNOH_ADAPTER)
#if defined(FOUNDATION_RELEASE_RNOH_HOST_PORTS) && defined(__OHOS__)
#error Host ports must never enter an OHOS/HAP build
#endif
#if !defined(FOUNDATION_RELEASE_RNOH_HOST_PORTS)
#include "RNOH/ArkTSMessageHandler.h"
#include "RNOH/RNInstanceCAPI.h"
#include "RNOH/arkui/NativeNodeApi.h"
#include <arkui/native_node.h>
#include <arkui/native_type.h>
#include <dlfcn.h>
#include <sys/random.h>
#endif // actual SDK includes; host tests define only bottom ports before this TU
#include <time.h>
#include <cerrno>
#include <cmath>
#include <map>
#include <optional>
#include <thread>

#if !defined(FOUNDATION_RELEASE_RNOH_HOST_PORTS)
#include "FoundationReleaseHealth.h"
#include "FoundationReleaseHealthComponents.h"
#endif
namespace foundation::release {
namespace {
// These are native build inputs, never a message/TM/remote configuration flag.
constexpr bool kFormalRenderAuthorityReady =
    true; // qualified implementation; trusted native Host policy still gates every formal attempt
constexpr bool kNativeObservationFixture =
    false; // only a separately approved owned probe changes this
constexpr const char *kNativeMessage = "FOUNDATION_RELEASE_RENDER_NATIVE_V1";
constexpr const char *kNativeEvent = "FOUNDATION_RELEASE_RENDER_NATIVE_REPLY_V1";
constexpr const char *kSlots[2] = {"foundation-release-slot-module-a",
                                   "foundation-release-slot-module-b"};
constexpr uint64_t kMaxSafe = 9007199254740991ULL;
NativeCallbackRouter &callbackRouter() {
  static NativeCallbackRouter router;
  return router;
}
void sdkCallback(void *opaque) noexcept { callbackRouter().invoke(opaque); }
uint64_t startupMillis() {
#if defined(FOUNDATION_RELEASE_RNOH_HOST_PORTS)
  return foundationRenderHostMillis(); // explicit host clock port, never production fallback
#else
  timespec value{};
  if (clock_gettime(CLOCK_BOOTTIME, &value) != 0 || value.tv_sec < 0 || value.tv_nsec < 0 ||
      value.tv_nsec >= 1000000000 || uint64_t(value.tv_sec) > (kMaxSafe - 999) / 1000)
    reject("E_RENDER_CLOCK");
  return uint64_t(value.tv_sec) * 1000 + uint64_t(value.tv_nsec) / 1000000;
#endif
}
std::string challengeBytes() {
#if defined(FOUNDATION_RELEASE_RNOH_HOST_PORTS)
  return std::string(64, 'c'); // deterministic synthetic host-only entropy port
#else
  unsigned char bytes[32];
  size_t offset = 0;
  unsigned attempts = 0;
  while (offset < sizeof(bytes) && ++attempts <= 8) {
    const auto count = getrandom(bytes + offset, sizeof(bytes) - offset, GRND_NONBLOCK);
    if (count < 0 && errno == EINTR)
      continue;
    if (count <= 0)
      reject("E_RENDER_ENTROPY");
    offset += size_t(count);
  }
  if (offset != sizeof(bytes))
    reject("E_RENDER_ENTROPY");
  const char *hex = "0123456789abcdef";
  std::string result;
  result.reserve(64);
  for (auto byte : bytes) {
    result += hex[byte >> 4];
    result += hex[byte & 15];
  }
  return result;
#endif
}
template <class T> bool equalOwner(const std::shared_ptr<T> &a, const std::shared_ptr<T> &b) {
  return a && b && a.get() == b.get() && !a.owner_before(b) && !b.owner_before(a);
}
struct Symbols {
  decltype(&OH_ArkUI_RegisterLayoutCallbackOnNodeHandle) layout;
  decltype(&OH_ArkUI_RegisterDrawCallbackOnNodeHandle) draw;
  decltype(&OH_ArkUI_UnregisterLayoutCallbackOnNodeHandle) unlayout;
  decltype(&OH_ArkUI_UnregisterDrawCallbackOnNodeHandle) undraw;
  decltype(&OH_ArkUI_NodeUtils_GetLayoutSize) size;
  decltype(&OH_ArkUI_NodeUtils_GetParentInPageTree) parent;
  decltype(&OH_ArkUI_NodeUtils_GetWindowInfo) window;
  decltype(&OH_ArkUI_HostWindowInfo_Destroy) freeWindow;
  void *library;
  template <class Function> Function symbol(const char *name) {
    auto value = dlsym(library, name);
    if (!value)
      reject("E_RENDER_SDK_UNSUPPORTED");
    return reinterpret_cast<Function>(value);
  }
  Symbols() {
#if defined(FOUNDATION_RELEASE_RNOH_HOST_PORTS)
    library = nullptr;
    layout = &OH_ArkUI_RegisterLayoutCallbackOnNodeHandle;
    draw = &OH_ArkUI_RegisterDrawCallbackOnNodeHandle;
    unlayout = &OH_ArkUI_UnregisterLayoutCallbackOnNodeHandle;
    undraw = &OH_ArkUI_UnregisterDrawCallbackOnNodeHandle;
    size = &OH_ArkUI_NodeUtils_GetLayoutSize;
    parent = &OH_ArkUI_NodeUtils_GetParentInPageTree;
    window = &OH_ArkUI_NodeUtils_GetWindowInfo;
    freeWindow = &OH_ArkUI_HostWindowInfo_Destroy;
#else
    library = dlopen("libace_ndk.z.so", RTLD_NOW | RTLD_LOCAL);
    if (!library)
      reject("E_RENDER_SDK_UNSUPPORTED");
    layout = symbol<decltype(layout)>("OH_ArkUI_RegisterLayoutCallbackOnNodeHandle");
    draw = symbol<decltype(draw)>("OH_ArkUI_RegisterDrawCallbackOnNodeHandle");
    unlayout = symbol<decltype(unlayout)>("OH_ArkUI_UnregisterLayoutCallbackOnNodeHandle");
    undraw = symbol<decltype(undraw)>("OH_ArkUI_UnregisterDrawCallbackOnNodeHandle");
    size = symbol<decltype(size)>("OH_ArkUI_NodeUtils_GetLayoutSize");
    parent = symbol<decltype(parent)>("OH_ArkUI_NodeUtils_GetParentInPageTree");
    window = symbol<decltype(window)>("OH_ArkUI_NodeUtils_GetWindowInfo");
    freeWindow = symbol<decltype(freeWindow)>("OH_ArkUI_HostWindowInfo_Destroy");
#endif
  }
};
Symbols &symbols() {
  static Symbols value;
  return value;
} // one library ref/process, no per-lease cookie
struct Binding final : NativeObject {
  std::weak_ptr<rnoh::RNInstanceCAPI> instance;
  std::weak_ptr<rnoh::ComponentInstance> component;
  std::weak_ptr<rnoh::Surface> surface;
  ArkUI_NodeHandle handle = nullptr;
};
struct SdkSubscription final : Subscription {
  std::shared_ptr<NativeCallbackRouter::Registration> route;
  std::weak_ptr<Binding> binding;
  // Wrapper lifetime is not native object lifetime. Retain actual incarnation
  // identity independently until successful unregister or actual object death.
  std::weak_ptr<rnoh::ComponentInstance> component;
  ArkUI_NodeHandle handle = nullptr;
  bool draw = false, removed = false;
};
// Strong entries retain an unregister-unknown tombstone only until its actual
// weak ComponentInstance expires; callbacks never dereference this subscription.
std::map<std::pair<uintptr_t, bool>, std::shared_ptr<SdkSubscription>> sdkOwners;
class RnohPort final : public NativeRenderPort, public std::enable_shared_from_this<RnohPort> {
public:
  std::weak_ptr<rnoh::RNInstanceCAPI> instance;
  std::shared_ptr<Binding> instanceObject, surfaceObject;
  std::map<std::weak_ptr<rnoh::ComponentInstance>, std::shared_ptr<Binding>,
           std::owner_less<std::weak_ptr<rnoh::ComponentInstance>>>
      nodes;
  std::vector<std::shared_ptr<NativeCallbackRouter::Registration>> routes;
  std::function<void()> wrongThread;
  std::map<ArkUI_NodeHandle, uint64_t> observedDraws;
  std::map<ArkUI_NodeHandle, std::weak_ptr<Binding>> drawBindings;
  Authority grant;
  std::thread::id mainThread = std::this_thread::get_id();
  bool revoked = false, cleanupUnknown = false;
  std::atomic<bool> offMainObserved{false};
  RnohPort(const std::shared_ptr<rnoh::RNInstanceCAPI> &actual, uint64_t surfaceTag)
      : instance(actual) {
    if (!actual || !actual->getTaskExecutor()->isOnTaskThread(rnoh::TaskThread::MAIN))
      reject("E_RENDER_MAIN_THREAD");
    instanceObject = std::make_shared<Binding>();
    instanceObject->instance = actual;
    auto surface = actual->getSurfaceByRootTag(surfaceTag);
    auto root = actual->findComponentInstanceByTag(surfaceTag);
    if (!surface || !surface->lock() || !root)
      reject("E_RENDER_SURFACE");
    surfaceObject = std::make_shared<Binding>();
    surfaceObject->instance = actual;
    surfaceObject->surface = surface->lock();
    surfaceObject->component = root;
    surfaceObject->handle = root->getLocalRootArkUINode().getArkUINodeHandle();
    nodes.emplace(root, surfaceObject);
    grant.instance = instanceObject;
    grant.surface = surfaceObject;
  }
  ~RnohPort() override {
    for (const auto &route : routes)
      callbackRouter().close(route);
  }
  bool isMainThread() const override { return std::this_thread::get_id() == mainThread; }
  void main() const {
    if (!isMainThread())
      reject("E_RENDER_MAIN_THREAD");
  }
  uint64_t monotonicMillis() override {
    main();
    return startupMillis();
  }
  Authority authority() override {
    main();
    auto value = grant;
    for (const auto &route : routes)
      if (NativeCallbackRouter::firstError(route))
        value.allowed = false;
    value.allowed = value.allowed && !revoked && !offMainObserved.load() && !instance.expired() &&
                    !surfaceObject->surface.expired() && !surfaceObject->component.expired();
    return value; // local native state only: no ArkTS/JS getter or event pump
  }
  std::shared_ptr<Binding> wrap(const std::shared_ptr<rnoh::ComponentInstance> &actual) {
    if (!actual)
      reject("E_RENDER_OBJECT_GONE");
    const auto found = nodes.find(actual);
    if (found != nodes.end())
      return found->second;
    for (auto it = nodes.begin(); it != nodes.end();) {
      if (it->first.expired())
        it = nodes.erase(it);
      else
        ++it;
    }
    if (nodes.size() >= 512)
      reject("E_RENDER_NODE_CAPACITY");
    auto value = std::make_shared<Binding>();
    value->instance = instance;
    value->component = actual;
    value->surface = surfaceObject->surface;
    value->handle = actual->getLocalRootArkUINode().getArkUINodeHandle();
    nodes.emplace(actual, value);
    return value;
  }
  Object compiledSlot(unsigned index) override {
    main();
    if (index > 1)
      reject("E_RENDER_SLOT");
    auto actual = instance.lock();
    if (!actual)
      reject("E_RENDER_OBJECT_GONE");
    auto tag = actual->findComponentInstanceTagById(kSlots[index]);
    if (!tag)
      reject("E_RENDER_SLOTS_PENDING");
    auto component = actual->findComponentInstanceByTag(*tag);
    if (!component || component->getId() != kSlots[index])
      reject("E_RENDER_SLOTS_PENDING");
    return wrap(component);
  }
  NodeState inspect(const Object &object) override {
    main();
    auto value = std::dynamic_pointer_cast<Binding>(object);
    if (!value || !equalOwner(value->instance.lock(), instance.lock()))
      reject("E_RENDER_NODE_SCOPE");
    auto component = value->component.lock();
    auto actual = instance.lock();
    if (!component || !actual ||
        !equalOwner(actual->findComponentInstanceByTag(component->getTag()), component) ||
        component->getLocalRootArkUINode().getArkUINodeHandle() != value->handle)
      reject("E_RENDER_OBJECT_GONE");
    auto root = surfaceObject->component.lock();
    if (!root)
      reject("E_RENDER_OBJECT_GONE");
    auto current = component;
    bool reachesRoot = false;
    for (unsigned i = 0; current && i < 64; ++i) {
      if (equalOwner(current, root)) {
        reachesRoot = true;
        break;
      }
      current = current->getParent().lock();
    }
    if (!reachesRoot)
      reject("E_RENDER_NODE_SCOPE");
    auto surface = actual->getSurfaceByRootTag(root->getTag());
    if (!surface || !equalOwner(surface->lock(), surfaceObject->surface.lock()))
      reject("E_RENDER_SURFACE");
    auto &api = symbols();
    ArkUI_HostWindowInfo *window = nullptr;
    const auto windowCode = api.window(value->handle, &window);
    if (window)
      api.freeWindow(window);
    if (windowCode != 0)
      reject("E_RENDER_NODE_DETACHED");
    auto handle = value->handle;
    bool nativeAncestor = false;
    for (unsigned i = 0; handle && i < 64; ++i) {
      if (handle == surfaceObject->handle) {
        nativeAncestor = true;
        break;
      }
      handle = api.parent(handle);
    }
    if (!nativeAncestor)
      reject("E_RENDER_NATIVE_PARENT");
    ArkUI_IntSize layout{};
    if (api.size(value->handle, &layout) != 0 || layout.width < 0 || layout.height < 0)
      reject("E_RENDER_LAYOUT");
    NodeState result;
    result.instance = instanceObject;
    result.surface = surfaceObject;
    result.attached = true;
    result.width = uint32_t(layout.width);
    result.height = uint32_t(layout.height);
    if (!equalOwner(component, root)) {
      auto parent = component->getParent().lock();
      if (!parent)
        reject("E_RENDER_PARENT");
      result.parent = wrap(parent);
    }
    if (component->getChildren().size() > 128)
      reject("E_RENDER_CHILD_COUNT");
    for (const auto &child : component->getChildren())
      result.children.push_back(wrap(child));
    if (component->getId() == "foundation-release-root-module-a" ||
        component->getId() == "foundation-release-root-module-b")
      result.renderContentPresent = !component->getChildren().empty();
    return result;
  }
  std::shared_ptr<Subscription> watch(const Object &object, bool draw,
                                      std::function<void()> callback) {
    main();
    auto binding = std::dynamic_pointer_cast<Binding>(object);
    if (!binding)
      reject("E_RENDER_OBJECT_GONE");
    for (auto it = sdkOwners.begin(); it != sdkOwners.end();) {
      if (it->second->component.expired()) {
        callbackRouter().close(it->second->route);
        it = sdkOwners.erase(it);
      } else
        ++it;
    }
    if (sdkOwners.size() >= 4096)
      reject("E_RENDER_REGISTRATION_CAPACITY");
    const auto key = std::make_pair(reinterpret_cast<uintptr_t>(binding->handle), draw);
    auto occupied = sdkOwners.find(key);
    if (occupied != sdkOwners.end()) {
      if (!occupied->second->component.expired())
        reject("E_RENDER_REGISTRATION_OWNED");
      sdkOwners.erase(occupied); // stale real incarnation, never reuses its token
    }
    auto &api = symbols();
    auto result = std::make_shared<SdkSubscription>();
    result->binding = binding;
    result->component = binding->component;
    result->handle = binding->handle;
    result->draw = draw;
    std::weak_ptr<RnohPort> weak = shared_from_this();
    if (draw) {
      observedDraws[binding->handle] = 0;
      drawBindings[binding->handle] = binding;
    }
    result->route = callbackRouter().open(
        [weak, draw, handle = binding->handle, callback = std::move(callback)] {
          auto port = weak.lock();
          if (!port)
            return;
          if (!port->isMainThread()) {
            // One MAIN revocation task per lease; hostile/misthreaded callback
            // floods cannot grow the queue or pass a fresh MAIN admission sample.
            if (!port->offMainObserved.exchange(true) && port->wrongThread)
              port->wrongThread();
            return;
          }
          if (port->revoked)
            return;
          if (draw)
            port->observedDraws[handle] = startupMillis();
          callback();
        });
    // All potentially allocating bookkeeping precedes SDK installation. A throw
    // before installation removes its opaque route and cannot strand a callback.
    try {
      sdkOwners.emplace(key, result);
      routes.push_back(result->route);
    } catch (...) {
      callbackRouter().close(result->route);
      sdkOwners.erase(key);
      throw;
    }
    const auto code =
        draw ? api.draw(result->handle, NativeCallbackRouter::userData(result->route), sdkCallback)
             : api.layout(result->handle, NativeCallbackRouter::userData(result->route),
                          sdkCallback);
    if (code != 0) {
      callbackRouter().close(result->route);
      sdkOwners.erase(key);
      routes.pop_back();
      reject("E_RENDER_REGISTER");
    }
    return result;
  }
  std::shared_ptr<Subscription> watchLayout(const Object &o, std::function<void()> cb) override {
    return watch(o, false, std::move(cb));
  }
  std::shared_ptr<Subscription> watchDraw(const Object &o, std::function<void()> cb) override {
    return watch(o, true, std::move(cb));
  }
  void unregister(const std::shared_ptr<Subscription> &subscription) override {
    main();
    auto value = std::dynamic_pointer_cast<SdkSubscription>(subscription);
    if (!value || value->removed)
      reject("E_RENDER_UNREGISTER_HANDLE");
    value->removed = true;
    callbackRouter().close(value->route); // delete opaque token before native API call
    const auto key = std::make_pair(reinterpret_cast<uintptr_t>(value->handle), value->draw);
    const auto found = sdkOwners.find(key);
    if (found == sdkOwners.end() || found->second != value) {
      cleanupUnknown = true;
      reject("E_RENDER_UNREGISTER_OWNER");
    }
    if (value->component.expired()) {
      sdkOwners.erase(found);
      return;
    }
    int32_t code = -1;
    try {
      code = value->draw ? symbols().undraw(value->handle) : symbols().unlayout(value->handle);
    } catch (...) {
      cleanupUnknown = true;
      throw;
    }
    if (code != 0) {
      cleanupUnknown = true;
      reject("E_RENDER_UNREGISTER");
    } // retain unknown SDK owner, never claim removed
    sdkOwners.erase(found);
  }
  void requestDraw(const Object &object) override {
    main();
    auto value = std::dynamic_pointer_cast<Binding>(object);
    auto component = value ? value->component.lock() : nullptr;
    if (!component)
      reject("E_RENDER_OBJECT_GONE");
    component->getLocalRootArkUINode().markDirty();
  }
  bool drained() const {
    for (const auto &route : routes)
      if (NativeCallbackRouter::inFlight(route))
        return false;
    return true;
  }
};
std::string stringField(const folly::dynamic &value, const char *key, size_t limit = 128) {
  if (!value.isObject() || !value.count(key) || !value[key].isString())
    reject("E_RENDER_MESSAGE");
  auto result = value[key].asString();
  if (result.empty() || result.size() > limit ||
      result.find_first_of("\r\n\t") != std::string::npos)
    reject("E_RENDER_MESSAGE");
  return result;
}
uint64_t numberField(const folly::dynamic &value, const char *key) {
  if (!value.isObject() || !value.count(key) || !value[key].isNumber())
    reject("E_RENDER_MESSAGE");
  auto number = value[key].asDouble();
  if (!std::isfinite(number) || number < 1 || number > double(kMaxSafe) ||
      std::floor(number) != number)
    reject("E_RENDER_MESSAGE");
  return uint64_t(number);
}
bool hex64(const std::string &v) {
  return v.size() == 64 && std::all_of(v.begin(), v.end(), [](char c) {
           return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f');
         });
}
bool identifier(const std::string &v) {
  return !v.empty() && v.size() <= 128 &&
         std::all_of(v.begin(), v.end(),
                     [](char c) {
                       return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
                              (c >= '0' && c <= '9') || c == '.' || c == '_' || c == '-';
                     }) &&
         ((v[0] >= 'a' && v[0] <= 'z') || (v[0] >= 'A' && v[0] <= 'Z') ||
          (v[0] >= '0' && v[0] <= '9'));
}
std::shared_ptr<const PlanIdentity> planField(const folly::dynamic &body) {
  if (!body.isObject() || !body.count("planBinding"))
    reject("E_RENDER_PLAN");
  const auto &p = body["planBinding"];
  if (!p.isObject() || p.size() != 13 || numberField(p, "schemaVersion") != 1)
    reject("E_RENDER_PLAN");
  auto id = stringField(p, "planId"), digest = stringField(p, "contentDigest", 64),
       scope = stringField(p, "scopeKey", 64), boot = stringField(p, "bootId"),
       realm = stringField(p, "realmId"), ticket = stringField(p, "ticketId"),
       release = stringField(p, "releaseId"), a = stringField(p, "moduleA"),
       b = stringField(p, "moduleB");
  if (!identifier(id) || !hex64(digest) || !hex64(scope) || !identifier(boot) ||
      !identifier(realm) || !identifier(ticket) || release.size() != 66 ||
      release.substr(0, 2) != "r-" || !hex64(release.substr(2)) || !identifier(a) ||
      !identifier(b) || a == b)
    reject("E_RENDER_PLAN");
  return std::make_shared<const PlanIdentity>(
      id, digest, scope, boot, realm, ticket, release, a, b, numberField(p, "planEpoch"),
      numberField(p, "selectionGeneration"), numberField(p, "selectionRevision"));
}
#if defined(FOUNDATION_RELEASE_RNOH_HOST_PORTS)
struct NativeHandlerHostAccess;
#endif
class RnohHandler final : public rnoh::ArkTSMessageHandler,
                          public std::enable_shared_from_this<RnohHandler> {
#if defined(FOUNDATION_RELEASE_RNOH_HOST_PORTS)
  friend struct NativeHandlerHostAccess; // fixture inputs only; real handler/port body is compiled
#endif
  std::weak_ptr<rnoh::RNInstanceCAPI> instance;
  std::shared_ptr<RnohPort> port;
  std::unique_ptr<FoundationReleaseRender> render;
  std::optional<rnoh::TaskExecutor::DelayedTask> timer;
  std::string secret, claim;
  std::shared_ptr<const PlanIdentity> plan;
  std::optional<DrawEvidence> pendingEvidence;
  std::string commitNonce;
  uint64_t commitIssuedAt = 0;
  bool formal = false, commitConsumed = false, instanceBound = false;
#if defined(FOUNDATION_RELEASE_RNOH_HOST_PORTS)
  bool hostFormalContract = false; // friend seam; absent from SDK/HAP builds
#endif
  uint64_t sequence = 0, ownerEpoch = 0, policyEpoch = 0, expiry = 0;
  bool revoked = false, closing = false, cancelPosted = false, waiting = false,
       drainReplied = false;
  uint64_t surfaceTag = 0, waitDeadline = 0, challengeSentAt = 0;
  bool physicalUnknown = false;
  std::atomic<unsigned> posted{0};
  std::string failure;
#if !defined(FOUNDATION_RELEASE_RNOH_HOST_PORTS)
  std::array<std::string, 2> healthFingerprints;
#endif
  void reply(const char *kind, const char *code = nullptr) {
    auto actual = instance.lock();
    if (!actual)
      return;
    folly::dynamic body = folly::dynamic::object("protocolVersion", 1)("kind", kind);
    if (!secret.empty())
      body["challenge"] = secret;
    if (!claim.empty())
      body["claimId"] = claim;
    if (code)
      body["code"] = code;
    if (std::string(kind) == "precommit")
      body["commitNonce"] = commitNonce;
    if (std::string(kind) == "challenge" && !challengeSentAt)
      challengeSentAt = startupMillis();
    body["elapsedMillis"] = std::string(kind) == "challenge" ? challengeSentAt : startupMillis();
    actual->postMessageToArkTS(kNativeEvent, body); // native per-instance channel only
  }
  void remember(const char *code) {
    if (failure.empty())
      failure = code;
  }
  void revoke() {
#if !defined(FOUNDATION_RELEASE_RNOH_HOST_PORTS)
    if (plan)
      health::revoke(plan->id);
#endif
    pendingEvidence.reset();
    commitNonce.clear();
    commitConsumed = true;
    revoked = true;
    if (port)
      port->revoked = true;
    if (render) {
      const auto result = render->result();
      try {
        render->cancel();
      } catch (...) {
        remember("E_RENDER_NATIVE_REFUSED");
      }
      if (result->cleanupFailures || result->unsafeCleanupSkipped)
        physicalUnknown = true;
      render.reset();
    }
    // reserve() can throw after its own cleanup. Preserve that physical failure
    // on the port even when no RenderResult escaped the constructor.
    if (port && port->cleanupUnknown)
      physicalUnknown = true;
  }
  void finishDrain() {
    if (port && port->cleanupUnknown)
      physicalUnknown = true;
    if (drainReplied || !closing || posted.load() || (port && !port->drained()))
      return;
    drainReplied = true;
    try {
      if (!failure.empty())
        reply("error", failure.c_str());
      reply(physicalUnknown ? "drain-unknown" : "drained",
            physicalUnknown ? "E_RENDER_PHYSICAL_UNKNOWN" : nullptr);
      if (!physicalUnknown)
        port.reset();
    } catch (...) {
      physicalUnknown = true;
      remember("E_RENDER_REPLY_FAILED");
    } // no raw error through TaskExecutor
  }
  void stopTimer() noexcept {
    if (cancelPosted)
      return;
    cancelPosted = true;
    auto actual = instance.lock();
    if (!actual) {
      physicalUnknown = true;
      return;
    }
    std::weak_ptr<RnohHandler> weak = shared_from_this();
    ++posted;
    try {
      actual->getTaskExecutor()->runTask(rnoh::TaskThread::MAIN, [weak] {
        auto self = weak.lock();
        if (!self)
          return;
        // An off-MAIN SDK callback may still be returning after it posted MAIN
        // revocation. Keep the existing 25ms timer until every flight/queued task
        // has closed; never ACK merely because logical cancellation completed.
        if (self->posted.load() > 1 || (self->port && !self->port->drained())) {
          --self->posted;
          self->cancelPosted = false;
          return;
        }
        auto actual = self->instance.lock();
        try {
          if (!actual) {
            self->physicalUnknown = true;
            self->remember("E_RENDER_OBJECT_GONE");
          } else if (self->timer) {
            actual->getTaskExecutor()->cancelDelayedTask(*self->timer);
            self->timer.reset();
          }
        } catch (...) {
          self->physicalUnknown = true;
          self->remember("E_RENDER_TIMER_CANCEL");
        }
        --self->posted;
        self->finishDrain();
      });
    } catch (...) {
      --posted;
      physicalUnknown = true;
      remember("E_RENDER_TIMER_QUEUE");
      // No ACK: the timer's physical state is unknown. ArkTS retains the owner.
    }
  }
  void evidence(const DrawEvidence &value) {
    if (!formal) {
      reply("drawn");
      return;
    }
    if (revoked || closing || pendingEvidence || commitConsumed || !plan ||
        value.plan.get() != plan.get())
      reject("E_RENDER_PRECOMMIT");
    // No ready/healthy effect. One fresh native nonce stays pending until this
    // concrete record's async Plan/policy/Boot recheck comes back on MAIN.
    pendingEvidence = value;
    commitNonce = challengeBytes();
    commitIssuedAt = startupMillis();
    if (commitIssuedAt >= expiry)
      reject("E_RENDER_PRECOMMIT_EXPIRED");
    reply("precommit");
  }
  void commit(const folly::dynamic &body, const std::shared_ptr<rnoh::RNInstanceCAPI> &actual) {
    if (!formal || !plan || !pendingEvidence || commitConsumed || !render || !port || revoked ||
        closing || commitNonce.empty() || stringField(body, "commitNonce", 64) != commitNonce)
      reject("E_RENDER_PRECOMMIT");
    const auto echoed = planField(body);
    if (!plan->matches(*echoed) || stringField(body, "claimId") != claim ||
        numberField(body, "ownerEpoch") != ownerEpoch ||
        numberField(body, "policyEpoch") != policyEpoch ||
        numberField(body, "surfaceTag") != surfaceTag ||
        stringField(body, "scopeKey", 64) != plan->scope || stringField(body, "mode") != "formal")
      reject("E_RENDER_PLAN");
    const auto sampled = numberField(body, "sampledAtMillis"),
               until = numberField(body, "validUntilMillis"), now = startupMillis();
    if (stringField(body, "clockDomain") != "ohos-startup-boottime-ms-v1" ||
        sampled < commitIssuedAt || sampled > now || now - commitIssuedAt >= 5000 || until <= now ||
        now >= expiry)
      reject("E_RENDER_PRECOMMIT_EXPIRED");
    expiry = std::min(expiry, until);
    port->grant.validUntilMillis = expiry;
    if (!render->checkpoint())
      reject("E_RENDER_PRECOMMIT"); // actual tree and core's fresh leaf sampling
    const auto finalNow = startupMillis();
    const auto bound = instance.lock();
    if (!equalOwner(actual, bound) || revoked || closing || !pendingEvidence || commitConsumed ||
        port->grant.plan.get() != plan.get() || finalNow < sampled || finalNow >= expiry ||
        finalNow - commitIssuedAt >= 5000)
      reject("E_RENDER_PRECOMMIT_EXPIRED");
    // Invalidate before synchronous native delivery; no late/replayed echo can
    // revive this one-shot consumption. This is render proof, never Boot health.
    pendingEvidence.reset();
    commitNonce.clear();
    render->completeHandshake();
    commitConsumed = true;
#if !defined(FOUNDATION_RELEASE_RNOH_HOST_PORTS)
    health::markDrawn(plan->id);
#endif
    reply("drawn");
  }
  void tryReserve() {
    if (!waiting || revoked || closing)
      return;
    auto actual = instance.lock();
    if (!actual)
      reject("E_RENDER_OBJECT_GONE");
    if (startupMillis() >= waitDeadline)
      reject("E_RENDER_SLOTS_DEADLINE");
    // A failed reserve can already own installed callbacks. Never overwrite its
    // port until all successful removals' actual router flights have returned.
    // Unknown cleanup is terminal, including construction-time failures.
    if (port) {
      if (port->cleanupUnknown) {
        physicalUnknown = true;
        remember("E_RENDER_RECOVERY_CLEANUP_UNKNOWN");
        revoke();
        closing = true;
        stopTimer();
        return;
      }
      if (!port->drained() || posted.load())
        return;
      port.reset();
    }
    try {
      port = std::make_shared<RnohPort>(actual, surfaceTag);
      port->grant.ticket = claim;
      port->grant.lifecycle = ownerEpoch;
      port->grant.policy = policyEpoch;
      port->grant.plan = plan;
      port->grant.validUntilMillis = expiry;
      port->grant.foreground = true;
      port->grant.allowed = true;
      std::weak_ptr<RnohHandler> weak = shared_from_this();
      std::weak_ptr<rnoh::TaskExecutor> weakExecutor = actual->getTaskExecutor();
      port->wrongThread = [weak, weakExecutor] {
        auto self = weak.lock();
        auto executor = weakExecutor.lock();
        if (!self || !executor)
          return;
        ++self->posted;
        executor->runTask(rnoh::TaskThread::MAIN, [weak] {
          auto owner = weak.lock();
          if (!owner)
            return;
          owner->remember("E_RENDER_CALLBACK_THREAD");
          owner->revoke();
          owner->closing = true;
          --owner->posted;
          owner->stopTimer();
        });
      };
      render = FoundationReleaseRender::reserve(
          port,
          [weak](const DrawEvidence &value) {
            if (auto owner = weak.lock())
              owner->evidence(value);
          },
          std::min<uint64_t>(30000, expiry - startupMillis()));
#if !defined(FOUNDATION_RELEASE_RNOH_HOST_PORTS)
      if (formal) {
        health::bindOwner(
            *plan, actual,
            [weak]() {
              auto self = weak.lock();
              return self && !self->revoked && !self->closing && self->render &&
                     self->render->checkpoint() && startupMillis() < self->expiry;
            },
            [weak]() {
              auto self = weak.lock();
              health::Snapshot result;
              if (!self || !self->plan || !self->port)
                return result;
              result.drawnAt = UINT64_MAX;
              for (unsigned i = 0; i < 2; i++) {
                auto slot = std::dynamic_pointer_cast<Binding>(self->port->compiledSlot(i));
                if (!slot)
                  return health::Snapshot();
                auto sample = health::inspectCard(
                    slot->component.lock(), self->plan->id,
                    i == 0 ? self->plan->moduleA : self->plan->moduleB, [self](const auto &child) {
                      auto state = self->port->inspect(self->port->wrap(child));
                      if (!state.attached || !state.width || !state.height)
                        reject("E_NATIVE_HEALTH_NODE");
                      return std::to_string(state.width) + "x" + std::to_string(state.height);
                    });
                if (sample.empty())
                  return health::Snapshot();
                uint64_t drawTime = 0;
                for (auto &entry : self->port->drawBindings) {
                  auto binding = entry.second.lock();
                  if (!binding)
                    continue;
                  auto node = binding->component.lock();
                  std::set<const void *> visited;
                  while (node && visited.insert(node.get()).second && visited.size() < 128) {
                    if (node == slot->component.lock()) {
                      drawTime = std::max(drawTime, self->port->observedDraws[entry.first]);
                      self->port->requestDraw(binding);
                      break;
                    }
                    node = node->getParent().lock();
                  }
                }
                self->healthFingerprints[i] = sample;
                result.fingerprint += sample;
                result.drawnAt = std::min(result.drawnAt, drawTime);
              }
              return result;
            });
      }
#endif
      waiting = false;
      reply("reserved");
    } catch (const std::runtime_error &error) {
      const std::string code = error.what();
      if (code != "E_RENDER_SLOTS_PENDING" && code != "E_RENDER_SURFACE" &&
          code != "E_RENDER_NODE_DETACHED")
        throw;
      if (render)
        throw; // never retry an already issued observation
      if (port && port->cleanupUnknown) {
        physicalUnknown = true;
        remember(code.c_str());
        revoke();
        closing = true;
        stopTimer();
        return; // retain exact failed port/routes
      }
      // Successful cleanup may still have a callback physically returning.
      // Keep its port until the next retry observes zero actual inFlight.
      if (!port || (port->drained() && !posted.load()))
        port.reset();
    }
  }
  void tick() {
    if (closing) {
      stopTimer();
      return;
    }
    if (waiting)
      tryReserve();
    if (revoked || (pendingEvidence && startupMillis() - commitIssuedAt >= 5000) ||
        startupMillis() >= expiry || (render && !render->checkpoint())) {
      remember("E_RENDER_REVOKED");
      revoke();
      closing = true;
      stopTimer();
    }
  }

public:
  void handleArkTSMessage(const Context &context) override {
    if (context.messageName != kNativeMessage)
      return;
    try {
      auto actual = std::dynamic_pointer_cast<rnoh::RNInstanceCAPI>(context.rnInstance.lock());
      if (!actual || !actual->getTaskExecutor()->isOnTaskThread(rnoh::TaskThread::MAIN))
        return;
      auto prior = instance.lock();
      if (instanceBound && (!prior || !equalOwner(prior, actual)))
        return;
      if (!prior) {
        instance = actual;
        instanceBound = true;
      }
      const auto &body = context.messagePayload;
      if (numberField(body, "protocolVersion") != 1)
        reject("E_RENDER_MESSAGE");
      auto command = stringField(body, "command");
      if (command == "challenge") {
        if (secret.empty() && !revoked)
          secret = challengeBytes();
        if (!revoked)
          reply("challenge");
        return; // zero authority; only own native return channel gets secret
      }
      if (secret.empty() || stringField(body, "challenge", 64) != secret)
        return;
      const auto next = numberField(body, "sequence");
      if (sequence == kMaxSafe || next != sequence + 1 || closing)
        reject("E_RENDER_MESSAGE_SEQUENCE");
      sequence = next;
      if (command == "revoke" || command == "drain") {
        revoke();
        closing = true;
        stopTimer();
        return;
      }
      if (revoked)
        reject("E_RENDER_REVOKED");
      if (command == "renew") {
        if (!formal || !plan || !commitConsumed || !render || !port ||
            !plan->matches(*planField(body)) || numberField(body, "ownerEpoch") != ownerEpoch ||
            numberField(body, "policyEpoch") != policyEpoch ||
            stringField(body, "scopeKey", 64) != plan->scope ||
            numberField(body, "surfaceTag") != surfaceTag || stringField(body, "mode") != "formal")
          reject("E_RENDER_LEASE");
        const auto sampled = numberField(body, "sampledAtMillis"),
                   until = numberField(body, "validUntilMillis"), now = startupMillis();
        if (stringField(body, "clockDomain") != "ohos-startup-boottime-ms-v1" || sampled > now ||
            now - sampled > 5000 || until <= now || until - now > 30000 || !render->checkpoint())
          reject("E_RENDER_LEASE");
#if !defined(FOUNDATION_RELEASE_RNOH_HOST_PORTS)
        health::renew(plan->id, until);
#endif
        expiry = until;
        port->grant.validUntilMillis = until;
        reply("renewed");
        return;
      }
      if (command == "reserve") {
        if (!claim.empty())
          reject("E_RENDER_CONSUMED");
        claim = stringField(body, "claimId");
        const auto mode = stringField(body, "mode");
        bool formalEnabled = kFormalRenderAuthorityReady;
#if defined(FOUNDATION_RELEASE_RNOH_HOST_PORTS)
        formalEnabled = formalEnabled || hostFormalContract; // host actual-handler contract only
#endif
        if (mode == "formal") {
          if (!formalEnabled)
            reject("E_NATIVE_SIGNED_PLAN_REQUIRED");
          plan = planField(body);
          formal = true;
        } else if (mode != "fixture" || !kNativeObservationFixture)
          reject("E_RENDER_FIXTURE_DISABLED");
        ownerEpoch = numberField(body, "ownerEpoch");
        policyEpoch = numberField(body, "policyEpoch");
        expiry = numberField(body, "validUntilMillis");
        const auto sample = numberField(body, "sampledAtMillis"), elapsedNow = startupMillis();
        if (sample < challengeSentAt || sample > elapsedNow || elapsedNow - challengeSentAt > 6000)
          reject("E_RENDER_CLOCK_DOMAIN");
        if (stringField(body, "clockDomain") != "ohos-startup-boottime-ms-v1" ||
            expiry <= startupMillis() || expiry - startupMillis() > 60000)
          reject("E_RENDER_CLOCK_DOMAIN");
        const auto scope = stringField(body, "scopeKey", 64);
        if ((formal && plan->scope != scope) || scope.size() != 64 ||
            !std::all_of(scope.begin(), scope.end(),
                         [](char c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'); }))
          reject("E_RENDER_SCOPE");
        surfaceTag = numberField(body, "surfaceTag");
        waiting = true;
        waitDeadline = std::min<uint64_t>(expiry, startupMillis() + 5000);
        std::weak_ptr<RnohHandler> weak = shared_from_this();
        timer = actual->getTaskExecutor()->runDelayedTask(
            rnoh::TaskThread::MAIN,
            [weak] {
              auto owner = weak.lock();
              if (!owner)
                return;
              try {
                owner->tick();
              } catch (...) {
                owner->remember("E_RENDER_NATIVE_REFUSED");
                owner->revoke();
                owner->closing = true;
                owner->stopTimer();
              }
            },
            25, 25);
        tryReserve();
        return;
      }
      if (command == "commit") {
        commit(body, actual);
        return;
      }
      if (command == "arm") {
        if (!render || stringField(body, "claimId") != claim ||
            numberField(body, "ownerEpoch") != ownerEpoch ||
            numberField(body, "policyEpoch") != policyEpoch)
          reject("E_RENDER_OWNER");
        if (formal && (!plan || !plan->matches(*planField(body))))
          reject("E_RENDER_PLAN");
        render->arm();
        reply("armed");
        return;
      }
      reject("E_RENDER_MESSAGE");
    } catch (...) {
      // Never serialize provider errors, dynamic payloads, challenge or paths.
      remember("E_RENDER_NATIVE_REFUSED");
      revoke();
      closing = true;
      if (!instance.expired())
        stopTimer();
    }
  }
};
} // namespace
std::shared_ptr<rnoh::ArkTSMessageHandler> createRnohRenderHandler() {
  return std::make_shared<RnohHandler>();
}
} // namespace foundation::release
#endif
