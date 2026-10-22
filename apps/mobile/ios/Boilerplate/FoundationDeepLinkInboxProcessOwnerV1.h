#pragma once
#include <chrono>
#include <memory>
#include <sys/types.h>
#include <utility>
namespace FDIP2 {
using Key = std::pair<dev_t, ino_t>;
using Deadline = std::chrono::steady_clock::time_point;
class Claim;
std::shared_ptr<Claim> Acquire(Key key, Deadline deadline);
// Used only before bootstrap coordination, never by existing Files reentry.
void RequireNoInboxOwnerOnThisThread();
class Claim final {
  struct State;
  std::unique_ptr<State> state_;
  explicit Claim(std::unique_ptr<State>);
  friend std::shared_ptr<Claim> Acquire(Key, Deadline);

public:
  ~Claim();
  Claim(const Claim &) = delete;
  Claim &operator=(const Claim &) = delete;
  bool release() noexcept;
};
} // namespace FDIP2
