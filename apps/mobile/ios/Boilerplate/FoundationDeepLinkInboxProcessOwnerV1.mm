#import "FoundationDeepLinkInboxProcessOwnerV1.h"
#import "FoundationDeepLinkInboxFilesV1.h"
#include <condition_variable>
#include <map>
#include <mutex>
#include <thread>
namespace FDIP2 {
namespace {
struct Entry {
  std::thread::id thread;
  uint64_t token;
};
std::mutex mutex;
std::condition_variable changed;
std::map<Key, Entry> registry;
uint64_t ordinal = 0;
} // namespace
struct Claim::State {
  Key key;
  uint64_t token;
  bool released = false, registered = false;
  State(Key k, uint64_t t) : key(k), token(t) {}
};
Claim::Claim(std::unique_ptr<State> s) : state_(std::move(s)) {}
Claim::~Claim() { release(); }
std::shared_ptr<Claim> Acquire(Key key, Deadline deadline) {
  auto thread = std::this_thread::get_id();
  std::unique_lock<std::mutex> guard(mutex);
  while (registry.count(key)) {
    if (registry.at(key).thread == thread)
      throw FDIF1::Error(FDIF1::ErrorCode::Busy);
    if (changed.wait_until(guard, deadline) == std::cv_status::timeout)
      throw FDIF1::Error(FDIF1::ErrorCode::Busy);
  }
  if (ordinal == UINT64_MAX)
    throw FDIF1::Error(FDIF1::ErrorCode::Blocked);
  auto token = ++ordinal;
  auto claim = std::shared_ptr<Claim>(
      new Claim(std::make_unique<Claim::State>(key, token)));
  registry.emplace(key, Entry{thread, token});
  claim->state_->registered = true;
  return claim;
}
bool Claim::release() noexcept {
  if (!state_->registered)
    return true;
  bool notify = false;
  {
    std::lock_guard<std::mutex> guard(mutex);
    if (state_->released)
      return true;
    auto i = registry.find(state_->key);
    if (i == registry.end() || i->second.token != state_->token)
      return false;
    registry.erase(i);
    state_->released = true;
    notify = true;
  }
  if (notify)
    changed.notify_all();
  return true;
}
void RequireNoInboxOwnerOnThisThread() {
  std::lock_guard<std::mutex> guard(mutex);
  auto me = std::this_thread::get_id();
  for (const auto &item : registry)
    if (item.second.thread == me)
      throw FDIF1::Error(FDIF1::ErrorCode::Busy);
}
} // namespace FDIP2
