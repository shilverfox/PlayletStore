#include "FoundationReleaseHealth.h"
#include <glog/logging.h>
#include "FoundationReleaseRender.h"
#include <napi/native_api.h>
#include <folly/json.h>
#include <CryptoArchitectureKit/crypto_digest.h>
#include <algorithm>
#include <cerrno>
#include <fcntl.h>
#include <map>
#include <stdexcept>
#include <sys/random.h>
#include <sys/stat.h>
#include <thread>
#include <time.h>
#include <unistd.h>
namespace foundation::release::health {
namespace {
[[noreturn]] void fail(const char *message) {
  throw std::runtime_error(message);
}
struct Plan {
  folly::dynamic identity;
  std::thread::id main;
  std::weak_ptr<void> owner;
  std::function<bool()> checkpoint;
  std::function<Snapshot()> predicate;
  bool drawn = false, active = true;
  uint64_t stableSince = 0, readySince = 0, until = 0, window = 1000;
  std::string fingerprint;
  std::map<std::string, std::shared_ptr<Resource>> resources;
};
struct Ticket {
  std::string plan, fingerprint;
  uint64_t until;
  std::string checkedPath, checkedRaw;
  std::thread::id main;
};
std::map<std::string, std::shared_ptr<Plan>> plans;
std::map<std::string, Ticket> tickets;
std::map<std::string, std::weak_ptr<Resource>> byToken;
void collectExpiredTickets() {
  const auto now = startupMillis();
  for (auto i = tickets.begin(); i != tickets.end();)
    if (now >= i->second.until)
      i = tickets.erase(i);
    else
      ++i;
}
std::string text(const folly::dynamic &value, const char *key, size_t max = 512) {
  if (!value.isObject() || !value.count(key) || !value[key].isString())
    fail("E_NATIVE_HEALTH_SCHEMA");
  auto s = value[key].asString();
  if (s.empty() || s.size() > max || s.find('\0') != s.npos)
    fail("E_NATIVE_HEALTH_SCHEMA");
  return s;
}
std::string random() {
  unsigned char data[32];
  size_t offset = 0;
  while (offset < sizeof(data)) {
    auto n = getrandom(data + offset, sizeof(data) - offset, 0);
    if (n < 0 && errno == EINTR)
      continue;
    if (n <= 0)
      fail("E_NATIVE_HEALTH_ENTROPY");
    offset += n;
  }
  std::string r;
  for (auto v : data) {
    r += "0123456789abcdef"[v >> 4];
    r += "0123456789abcdef"[v & 15];
  }
  return r;
}
std::shared_ptr<Plan> get(const std::string &id) {
  auto i = plans.find(id);
  if (i == plans.end() || !i->second->active)
    fail("E_NATIVE_HEALTH_PLAN");
  auto p = i->second;
  if (p->main != std::this_thread::get_id())
    fail("E_NATIVE_HEALTH_MAIN");
  return p;
}
std::string digest(std::vector<uint8_t> &data) {
  OH_CryptoDigest *ctx = nullptr;
  if (OH_CryptoDigest_Create("SHA256", &ctx) != CRYPTO_SUCCESS || !ctx)
    fail("E_NATIVE_HEALTH_DIGEST");
  Crypto_DataBlob in{data.data(), data.size()}, out{nullptr, 0};
  try {
    if (OH_CryptoDigest_Update(ctx, &in) != CRYPTO_SUCCESS ||
        OH_CryptoDigest_Final(ctx, &out) != CRYPTO_SUCCESS || out.len != 32)
      fail("E_NATIVE_HEALTH_DIGEST");
    std::string r;
    for (size_t i = 0; i < out.len; i++) {
      r += "0123456789abcdef"[out.data[i] >> 4];
      r += "0123456789abcdef"[out.data[i] & 15];
    }
    OH_Crypto_FreeDataBlob(&out);
    OH_DigestCrypto_Destroy(ctx);
    return r;
  } catch (...) {
    if (out.data)
      OH_Crypto_FreeDataBlob(&out);
    OH_DigestCrypto_Destroy(ctx);
    throw;
  }
}
std::vector<uint8_t> read(const std::string &path, size_t size) {
  int fd = open(path.c_str(), O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
  if (fd < 0)
    fail("E_NATIVE_HEALTH_RESOURCE");
  std::vector<uint8_t> bytes(size);
  try {
    struct stat a{}, b{};
    if (fstat(fd, &a) || !S_ISREG(a.st_mode) || a.st_uid != getuid() ||
        a.st_size != static_cast<off_t>(size))
      fail("E_NATIVE_HEALTH_RESOURCE");
    size_t at = 0;
    while (at < size) {
      auto n = ::read(fd, bytes.data() + at, size - at);
      if (n < 0 && errno == EINTR)
        continue;
      if (n <= 0)
        fail("E_NATIVE_HEALTH_RESOURCE");
      at += n;
    }
    if (fstat(fd, &b) || lstat(path.c_str(), &b) || a.st_dev != b.st_dev || a.st_ino != b.st_ino ||
        a.st_size != b.st_size)
      fail("E_NATIVE_HEALTH_RESOURCE");
    close(fd);
    return bytes;
  } catch (...) {
    close(fd);
    throw;
  }
}
void pin(Resource &r) {
  // Content-addressed source: native/cache identity includes every immutable
  // signed byte. Unlike /proc/self/fd/N, it cannot alias a reused fd/PID/cache
  // entry after a different owner or process replaces the resource.
  static const char alphabet[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  r.uri = "data:image/png;base64,";
  r.uri.reserve(24 + (r.bytes.size() + 2) / 3 * 4);
  for (size_t i = 0; i < r.bytes.size(); i += 3) {
    const auto a = r.bytes[i];
    const int b = i + 1 < r.bytes.size() ? r.bytes[i + 1] : -1,
              c = i + 2 < r.bytes.size() ? r.bytes[i + 2] : -1;
    r.uri += alphabet[a >> 2];
    r.uri += alphabet[((a & 3) << 4) | (b < 0 ? 0 : b >> 4)];
    r.uri += b < 0 ? '=' : alphabet[((b & 15) << 2) | (c < 0 ? 0 : c >> 6)];
    r.uri += c < 0 ? '=' : alphabet[c & 63];
  }
}
bool sample(const std::string &id) {
  auto p = get(id);
  auto now = startupMillis();
  if (p->owner.expired() || !p->checkpoint || !p->predicate || !p->drawn || now >= p->until ||
      !p->checkpoint()) {
    p->stableSince = 0;
    return false;
  }
  auto value = p->predicate();
#if defined(FOUNDATION_NATIVE_HEALTH_QUALIFICATION_DIAGNOSTICS)
  static unsigned observations = 0;
  if (observations++ < 80)
    LOG(INFO) << "Native health sample ready=" << (!value.fingerprint.empty())
              << " draw=" << value.drawnAt << " now=" << now << " readySince=" << p->readySince
              << " stableSince=" << p->stableSince;
#endif
  now = startupMillis();
  if (!p->active || p->owner.expired() || !p->checkpoint() || now >= p->until) {
    p->stableSince = 0;
    return false;
  }
  if (value.fingerprint.empty()) {
    p->fingerprint.clear();
    p->stableSince = 0;
    p->readySince = 0;
    return false;
  }
  if (value.fingerprint != p->fingerprint) {
    p->fingerprint = value.fingerprint;
    p->stableSince = 0;
    p->readySince = now;
    return false;
  }
  if (!p->stableSince) {
    if (value.drawnAt < p->readySince)
      return false;
    p->stableSince = value.drawnAt;
  }
  if (now < p->stableSince)
    fail("E_NATIVE_HEALTH_CLOCK");
  return now - p->stableSince >= p->window;
}
std::string stringArg(napi_env env, napi_value value, size_t limit = 65536) {
  size_t n = 0;
  if (napi_get_value_string_utf8(env, value, nullptr, 0, &n) != napi_ok || n > limit)
    fail("E_NATIVE_HEALTH_ARGUMENT");
  std::string s(n, '\0');
  if (napi_get_value_string_utf8(env, value, s.data(), n + 1, &n) != napi_ok)
    fail("E_NATIVE_HEALTH_ARGUMENT");
  return s;
}
std::vector<napi_value> args(napi_env env, napi_callback_info info, size_t expected) {
  size_t count = expected + 1;
  std::vector<napi_value> v(count);
  if (napi_get_cb_info(env, info, &count, v.data(), nullptr, nullptr) != napi_ok ||
      count != expected)
    fail("E_NATIVE_HEALTH_ARGUMENT");
  v.resize(count);
  return v;
}
napi_value str(napi_env env, const std::string &s) {
  napi_value r;
  if (napi_create_string_utf8(env, s.data(), s.size(), &r) != napi_ok)
    fail("E_NATIVE_HEALTH_NAPI");
  return r;
}
#define HEALTH_NAPI_BEGIN try {
#define HEALTH_NAPI_END                                                                            \
  }                                                                                                \
  catch (const std::exception &e) {                                                                \
    napi_throw_error(env, nullptr, e.what());                                                      \
    return nullptr;                                                                                \
  }
napi_value install(napi_env env, napi_callback_info info) {
  HEALTH_NAPI_BEGIN auto a = args(env, info, 1);
  auto value = folly::parseJson(stringArg(env, a[0]));
  auto id = text(value, "planId", 128);
  if (plans.count(id))
    fail("E_NATIVE_HEALTH_PLAN_REUSE");
  if (plans.size() >= 16)
    fail("E_NATIVE_HEALTH_CAPACITY");
  auto p = std::make_shared<Plan>();
  p->identity = value;
  p->main = std::this_thread::get_id();
  p->window = value["stableWindowMs"].asInt();
  auto until = value["validUntilMillis"].asInt();
  if (until < 0 || static_cast<uint64_t>(until) > startupMillis() + 60000)
    fail("E_NATIVE_HEALTH_WINDOW");
  p->until = until;
  if (p->window < 1 || p->window > 10000 || p->until <= startupMillis())
    fail("E_NATIVE_HEALTH_WINDOW");
  if (!value["modules"].isArray() || value["modules"].size() != 2)
    fail("E_NATIVE_HEALTH_MODULES");
  for (auto &m : value["modules"]) {
    text(m, "moduleId", 128);
    text(m, "artifactId", 128);
    text(m, "moduleVersion", 128);
    text(m, "imagePath");
    text(m, "fontPath");
    text(m, "imageSha256", 64);
    text(m, "fontSha256", 64);
  }
  text(value, "contentDigest", 64);
  text(value, "bootId", 128);
  text(value, "realmId", 128);
  text(value, "scopeKey", 64);
  text(value, "ticketId", 128);
  text(value, "releaseId", 128);
  plans[id] = p;
  return str(env, id);
  HEALTH_NAPI_END
}
napi_value addResource(napi_env env, napi_callback_info info) {
  HEALTH_NAPI_BEGIN auto a = args(env, info, 1);
  auto v = folly::parseJson(stringArg(env, a[0]));
  auto id = text(v, "planId", 128);
  auto p = get(id);
  auto module = text(v, "moduleId", 128), kind = text(v, "kind", 8), path = text(v, "path"),
       artifact = text(v, "artifactId", 128);
  if (kind != "font" && kind != "image")
    fail("E_NATIVE_HEALTH_RESOURCE");
  bool matched = false;
  std::string version;
  for (auto &m : p->identity["modules"])
    if (text(m, "moduleId") == module && text(m, "artifactId") == artifact &&
        text(m, kind == "font" ? "fontPath" : "imagePath") == text(v, "relativePath")) {
      if (text(m, kind == "font" ? "fontSha256" : "imageSha256", 64) != text(v, "sha256", 64) ||
          m[kind == "font" ? "fontSize" : "imageSize"].asInt() != v["size"].asInt())
        fail("E_NATIVE_HEALTH_BYTES");
      matched = true;
      version = text(m, "moduleVersion");
    }
  if (!matched)
    fail("E_NATIVE_HEALTH_RESOURCE");
  auto key = module + ":" + kind;
  if (p->resources.count(key))
    return str(env, p->resources[key]->token);
  auto size = v["size"].asInt();
  if (size < 1 || size > (kind == "font" ? 16777216 : 8388608))
    fail("E_NATIVE_HEALTH_RESOURCE");
  size_t retained = 0;
  for (auto &item : byToken) {
    auto existing = item.second.lock();
    if (existing)
      retained += existing->bytes.size();
  }
  if (retained + static_cast<size_t>(size) > 67108864)
    fail("E_NATIVE_HEALTH_CAPACITY");
  auto r = std::make_shared<Resource>();
  r->plan = id;
  r->module = module;
  r->kind = kind;
  r->artifact = artifact;
  r->sha = text(v, "sha256", 64);
  r->bytes = read(path, size);
  if (kind == "image") {
    const uint8_t png[] = {137, 80, 78, 71, 13, 10, 26, 10};
    if (r->bytes.size() < 24 || !std::equal(png, png + 8, r->bytes.begin()) ||
        std::string(r->bytes.begin() + 12, r->bytes.begin() + 16) != "IHDR")
      fail("E_NATIVE_HEALTH_IMAGE_FORMAT");
    auto dimension = [&r](size_t at) {
      uint32_t v = 0;
      for (size_t i = at; i < at + 4; i++)
        v = (v << 8) | r->bytes[i];
      return v;
    };
    const uint64_t width = dimension(16), height = dimension(20);
    if (!width || !height || width > 16384 || height > 16384 || width * height > 8000000)
      fail("E_NATIVE_HEALTH_IMAGE_BUDGET");
  }
  if (digest(r->bytes) != r->sha)
    fail("E_NATIVE_HEALTH_BYTES");
  r->token = random();
  r->text = module + " · " + version;
  r->family = "FoundationHealth_" + r->sha;
  if (kind == "image")
    pin(*r);
  p->resources[key] = r;
  byToken[r->token] = r;
  return str(env, r->token);
  HEALTH_NAPI_END
}
napi_value uri(napi_env env, napi_callback_info info) {
  HEALTH_NAPI_BEGIN auto a = args(env, info, 1);
  auto r = resource(stringArg(env, a[0], 128));
  if (!r || r->kind != "image")
    fail("E_NATIVE_HEALTH_RESOURCE");
  return str(env, r->uri);
  HEALTH_NAPI_END
}
napi_value prepare(napi_env env, napi_callback_info info) {
  HEALTH_NAPI_BEGIN auto a = args(env, info, 1);
  auto id = stringArg(env, a[0], 128);
  if (!sample(id))
    return str(env, "");
  auto p = get(id);
  collectExpiredTickets();
  if (tickets.size() >= 32)
    fail("E_NATIVE_HEALTH_CAPACITY");
  auto token = random();
  tickets.emplace(token, Ticket{id, p->fingerprint, std::min(p->until, startupMillis() + 5000), "",
                                "", std::this_thread::get_id()});
  return str(env, token);
  HEALTH_NAPI_END
}
napi_value prepareAck(napi_env env, napi_callback_info info) {
  HEALTH_NAPI_BEGIN auto a = args(env, info, 1);
  auto value = folly::parseJson(stringArg(env, a[0], 1100000));
  auto path = text(value, "path", 4096), raw = text(value, "raw", 1048576);
  collectExpiredTickets();
  if (tickets.size() >= 32)
    fail("E_NATIVE_HEALTH_CAPACITY");
  auto bytes = read(path, raw.size());
  if (std::string(bytes.begin(), bytes.end()) != raw)
    fail("E_NATIVE_HEALTH_SHARED_CHANGED");
  auto token = random();
  tickets.emplace(token,
                  Ticket{"", "", startupMillis() + 5000, path, raw, std::this_thread::get_id()});
  return str(env, token);
  HEALTH_NAPI_END
}
napi_value consume(napi_env env, napi_callback_info info) {
  HEALTH_NAPI_BEGIN auto a = args(env, info, 2);
  auto token = stringArg(env, a[0], 128);
  auto i = tickets.find(token);
  if (i == tickets.end())
    fail("E_NATIVE_HEALTH_TOKEN");
  auto ticket = i->second;
  tickets.erase(i);
  if (ticket.main != std::this_thread::get_id() || startupMillis() >= ticket.until)
    fail("E_NATIVE_HEALTH_REVOKED");
  if (ticket.checkedPath.empty()) {
    auto p = get(ticket.plan);
    if (!sample(ticket.plan) || p->fingerprint != ticket.fingerprint)
      fail("E_NATIVE_HEALTH_REVOKED");
  } else {
    auto bytes = read(ticket.checkedPath, ticket.checkedRaw.size());
    if (std::string(bytes.begin(), bytes.end()) != ticket.checkedRaw)
      fail("E_NATIVE_HEALTH_SHARED_CHANGED");
  }
  napi_valuetype type;
  napi_typeof(env, a[1], &type);
  if (type != napi_function)
    fail("E_NATIVE_HEALTH_PUBLISH");
  napi_value global, result;
  napi_get_global(env, &global);
  if (napi_call_function(env, global, a[1], 0, nullptr, &result) != napi_ok)
    return nullptr;
  return result;
  HEALTH_NAPI_END
}
napi_value retire(napi_env env, napi_callback_info info) {
  HEALTH_NAPI_BEGIN auto a = args(env, info, 1);
  revoke(stringArg(env, a[0], 128));
  napi_value r;
  napi_get_undefined(env, &r);
  return r;
  HEALTH_NAPI_END
}
napi_value init(napi_env env, napi_value exports) {
  napi_property_descriptor props[] = {
      {"install", nullptr, install, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"addResource", nullptr, addResource, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"imageUri", nullptr, uri, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"prepareAck", nullptr, prepareAck, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"prepare", nullptr, prepare, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"consume", nullptr, consume, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"revoke", nullptr, retire, nullptr, nullptr, nullptr, napi_default, nullptr}};
  napi_define_properties(env, exports, sizeof(props) / sizeof(props[0]), props);
  return exports;
}
} // namespace
uint64_t startupMillis() {
  timespec t{};
  if (clock_gettime(CLOCK_BOOTTIME, &t) || t.tv_sec < 0)
    fail("E_NATIVE_HEALTH_CLOCK");
  return static_cast<uint64_t>(t.tv_sec) * 1000 + t.tv_nsec / 1000000;
}
void bindOwner(const PlanIdentity &identity, std::weak_ptr<void> owner,
               std::function<bool()> checkpoint, std::function<Snapshot()> predicate) {
  auto p = get(identity.id);
  auto &v = p->identity;
  if (text(v, "contentDigest") != identity.digest || text(v, "bootId") != identity.boot ||
      text(v, "realmId") != identity.realm || text(v, "scopeKey") != identity.scope ||
      text(v, "ticketId") != identity.ticket || text(v, "releaseId") != identity.release ||
      text(v, "moduleA") != identity.moduleA || text(v, "moduleB") != identity.moduleB ||
      v["selectionGeneration"].asInt() != static_cast<int64_t>(identity.generation) ||
      v["selectionRevision"].asInt() != static_cast<int64_t>(identity.revision) ||
      v["planEpoch"].asInt() != static_cast<int64_t>(identity.epoch))
    fail("E_NATIVE_HEALTH_PLAN");
  if (p->checkpoint)
    fail("E_NATIVE_HEALTH_OWNER_REUSE");
  p->owner = owner;
  p->checkpoint = std::move(checkpoint);
  p->predicate = std::move(predicate);
}
void renew(const std::string &id, uint64_t until) {
  auto p = get(id);
  const auto now = startupMillis();
  if (now >= p->until || until <= now || until - now > 30000)
    fail("E_NATIVE_HEALTH_LEASE");
  p->until = until;
}
void markDrawn(const std::string &id) {
  auto p = get(id);
  p->drawn = true;
  p->stableSince = 0;
}
void revoke(const std::string &id) {
  auto i = plans.find(id);
  if (i == plans.end())
    return;
  if (i->second->main != std::this_thread::get_id())
    fail("E_NATIVE_HEALTH_MAIN");
  i->second->active = false;
  i->second->checkpoint = {};
  i->second->predicate = {};
  for (auto t = tickets.begin(); t != tickets.end();)
    if (t->second.plan == id)
      t = tickets.erase(t);
    else
      ++t;
  for (auto &r : i->second->resources)
    byToken.erase(r.second->token);
  plans.erase(i);
}
std::shared_ptr<Resource> resource(const std::string &token) {
  auto i = byToken.find(token);
  if (i == byToken.end())
    return nullptr;
  auto r = i->second.lock();
  if (!r)
    return nullptr;
  get(r->plan);
  return r;
}
static napi_module module = {.nm_version = 1,
                             .nm_flags = 0,
                             .nm_filename = nullptr,
                             .nm_register_func = init,
                             .nm_modname = "foundation_release_health",
                             .nm_priv = nullptr,
                             .reserved = {nullptr}};
extern "C" __attribute__((constructor)) void RegisterFoundationHealth() {
  napi_module_register(&module);
}
} // namespace foundation::release::health
