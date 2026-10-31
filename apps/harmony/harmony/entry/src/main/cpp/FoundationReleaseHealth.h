#pragma once
#include <cstdint>
#include <functional>
#include <memory>
#include <string>
#include <vector>
namespace foundation::release {
struct PlanIdentity;
}
namespace foundation::release::health {
struct Resource {
  std::string token, plan, module, artifact, kind, sha, uri, text, family;
  std::vector<uint8_t> bytes;
  ~Resource() = default;
};
struct Snapshot {
  std::string fingerprint;
  uint64_t drawnAt = 0;
};
// The callbacks are installed by the concrete RNOH handler, never by NAPI or JS.
// They must query current MAIN/native tree/owner state without pumping events.
void bindOwner(const PlanIdentity &identity, std::weak_ptr<void> owner,
               std::function<bool()> checkpoint, std::function<Snapshot()> predicate);
void markDrawn(const std::string &plan);
void renew(const std::string &plan, uint64_t until);
void revoke(const std::string &plan);
std::shared_ptr<Resource> resource(const std::string &token);
uint64_t startupMillis();
} // namespace foundation::release::health
