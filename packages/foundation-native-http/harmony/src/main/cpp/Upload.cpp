#include "UploadCA.h"
#include <atomic>
#include <cctype>
#include <cstring>
#include <curl/curl.h>
#include <map>
#include <memory>
#include <mutex>
#include <napi/native_api.h>
#include <stdexcept>
#include <string>
#include <sys/stat.h>
#include <unistd.h>
#include <vector>
namespace {
struct Work {
  napi_async_work work{};
  napi_deferred deferred{};
  std::string token, url, method, error;
  std::vector<std::string> headers;
  std::map<std::string, std::string> responseHeaders;
  std::vector<unsigned char> response;
  int fd = -1;
  size_t size = 0, limit = 0;
  long status = 0;
  std::atomic<bool> cancelled{false};
  std::atomic<long long> sent{0}, total{0};
};
std::mutex mutex;
std::map<std::string, std::shared_ptr<Work>> active;
std::string text(napi_env env, napi_value v) {
  size_t n = 0;
  if (napi_get_value_string_utf8(env, v, nullptr, 0, &n) != napi_ok ||
      n > 1048576)
    throw std::runtime_error("E_INVALID_REQUEST");
  std::vector<char> b(n + 1);
  napi_get_value_string_utf8(env, v, b.data(), b.size(), &n);
  return std::string(b.data(), n);
}
size_t readBody(char *p, size_t a, size_t b, void *arg) {
  auto *w = (Work *)arg;
  if (w->cancelled)
    return CURL_READFUNC_ABORT;
  ssize_t n = read(w->fd, p, a * b);
  return n < 0 ? CURL_READFUNC_ABORT : (size_t)n;
}
size_t receive(char *p, size_t a, size_t b, void *arg) {
  auto *w = (Work *)arg;
  size_t n = a * b;
  if (w->cancelled)
    return 0;
  if (n > w->limit - w->response.size()) {
    w->error = "E_RESPONSE_TOO_LARGE";
    return 0;
  }
  w->response.insert(w->response.end(), p, p + n);
  return n;
}
size_t header(char *p, size_t a, size_t b, void *arg) {
  auto *w = (Work *)arg;
  size_t n = a * b;
  if (n > 65536 || w->responseHeaders.size() > 256) {
    w->error = "E_RESPONSE_TOO_LARGE";
    return 0;
  }
  std::string s(p, n);
  auto sep = s.find(':');
  if (sep != std::string::npos) {
    std::string k = s.substr(0, sep);
    for (auto &c : k)
      c = tolower(c);
    std::string v = s.substr(sep + 1);
    while (!v.empty() && (v.back() == '\r' || v.back() == '\n'))
      v.pop_back();
    while (!v.empty() && v.front() == ' ')
      v.erase(0, 1);
    w->responseHeaders[k] = v;
  }
  return n;
}
int progress(void *arg, curl_off_t, curl_off_t, curl_off_t total,
             curl_off_t sent) {
  auto *w = (Work *)arg;
  w->total = total;
  w->sent = sent;
  return w->cancelled ? 1 : 0;
}
void execute(napi_env, void *arg) {
  auto *w = (Work *)arg;
  if (w->cancelled) {
    w->error = "E_CANCELLED";
    return;
  }
  CURL *c = curl_easy_init();
  if (!c) {
    w->error = "E_CONNECTION";
    return;
  }
  curl_slist *h = nullptr;
  for (auto &s : w->headers)
    h = curl_slist_append(h, s.c_str());
  h = curl_slist_append(h, "Expect:");
  curl_blob ca{(void *)FOUNDATION_CA, strlen(FOUNDATION_CA), CURL_BLOB_COPY};
#define SET(k, v)                                                              \
  do {                                                                         \
    if (curl_easy_setopt(c, k, v) != CURLE_OK)                                 \
      w->error = "E_CONNECTION";                                               \
  } while (0)
  SET(CURLOPT_URL, w->url.c_str());
  SET(CURLOPT_CUSTOMREQUEST, w->method.c_str());
  SET(CURLOPT_UPLOAD, 1L);
  SET(CURLOPT_INFILESIZE_LARGE, (curl_off_t)w->size);
  SET(CURLOPT_READFUNCTION, readBody);
  SET(CURLOPT_READDATA, w);
  SET(CURLOPT_HTTPHEADER, h);
  SET(CURLOPT_WRITEFUNCTION, receive);
  SET(CURLOPT_WRITEDATA, w);
  SET(CURLOPT_HEADERFUNCTION, header);
  SET(CURLOPT_HEADERDATA, w);
  SET(CURLOPT_NOPROGRESS, 0L);
  SET(CURLOPT_XFERINFOFUNCTION, progress);
  SET(CURLOPT_XFERINFODATA, w);
  SET(CURLOPT_FOLLOWLOCATION, 0L);
  SET(CURLOPT_MAXREDIRS, 0L);
  SET(CURLOPT_PROTOCOLS_STR, "http,https");
  SET(CURLOPT_PROXY, "");
  SET(CURLOPT_SSL_VERIFYPEER, 1L);
  SET(CURLOPT_SSL_VERIFYHOST, 2L);
  SET(CURLOPT_CAINFO_BLOB, &ca);
  SET(CURLOPT_CONNECTTIMEOUT_MS, 15000L);
  SET(CURLOPT_TIMEOUT_MS, 60000L);
  SET(CURLOPT_NOSIGNAL, 1L);
  CURLcode result = w->error.empty() ? curl_easy_perform(c) : CURLE_FAILED_INIT;
  curl_easy_getinfo(c, CURLINFO_RESPONSE_CODE, &w->status);
  if (w->cancelled)
    w->error = "E_CANCELLED";
  else if (result != CURLE_OK && w->error.empty())
    w->error = result == CURLE_OPERATION_TIMEDOUT ? "E_TIMEOUT"
               : (result == CURLE_PEER_FAILED_VERIFICATION ||
                  result == CURLE_SSL_CONNECT_ERROR ||
                  result == CURLE_SSL_CACERT_BADFILE)
                   ? "E_TLS"
                   : "E_CONNECTION";
  curl_slist_free_all(h);
  curl_easy_cleanup(c);
#undef SET
}
napi_value str(napi_env e, const std::string &s) {
  napi_value v;
  napi_create_string_utf8(e, s.c_str(), s.size(), &v);
  return v;
}
void complete(napi_env e, napi_status status, void *arg) {
  auto *w = (Work *)arg;
  std::shared_ptr<Work> keep;
  {
    std::lock_guard<std::mutex> g(mutex);
    keep = active[w->token];
    active.erase(w->token);
  }
  if (w->fd >= 0)
    close(w->fd);
  if (status != napi_ok && w->error.empty())
    w->error = "E_CONNECTION";
  if (!w->error.empty()) {
    napi_value err;
    napi_create_error(e, str(e, w->error), str(e, "Native upload failed"),
                      &err);
    napi_set_named_property(e, err, "code", str(e, w->error));
    napi_reject_deferred(e, w->deferred, err);
  } else {
    napi_value o, code, headers, bytes;
    void *data = nullptr;
    napi_create_object(e, &o);
    napi_create_int64(e, w->status, &code);
    napi_set_named_property(e, o, "status", code);
    napi_value sent;
    napi_create_int64(e, w->sent, &sent);
    napi_set_named_property(e, o, "sent", sent);
    napi_create_object(e, &headers);
    for (auto &kv : w->responseHeaders)
      napi_set_named_property(e, headers, kv.first.c_str(), str(e, kv.second));
    napi_set_named_property(e, o, "headers", headers);
    napi_create_arraybuffer(e, w->response.size(), &data, &bytes);
    if (!w->response.empty())
      memcpy(data, w->response.data(), w->response.size());
    napi_set_named_property(e, o, "bytes", bytes);
    napi_resolve_deferred(e, w->deferred, o);
  }
  napi_delete_async_work(e, w->work);
}
napi_value start(napi_env e, napi_callback_info info) {
  size_t n = 8;
  napi_value a[8];
  napi_get_cb_info(e, info, &n, a, nullptr, nullptr);
  auto w = std::make_shared<Work>();
  try {
    if (n != 8)
      throw std::runtime_error("E_INVALID_REQUEST");
    w->token = text(e, a[0]);
    w->url = text(e, a[1]);
    w->method = text(e, a[2]);
    bool loop = false;
    napi_get_value_bool(e, a[7], &loop);
    CURLU *u = curl_url();
    char *scheme = nullptr, *host = nullptr, *user = nullptr;
    bool valid =
        curl_url_set(u, CURLUPART_URL, w->url.c_str(), 0) == CURLUE_OK &&
        curl_url_get(u, CURLUPART_SCHEME, &scheme, 0) == CURLUE_OK &&
        curl_url_get(u, CURLUPART_HOST, &host, 0) == CURLUE_OK;
    bool credentials = curl_url_get(u, CURLUPART_USER, &user, 0) == CURLUE_OK;
    valid =
        valid && !credentials &&
        (std::string(scheme) == "https" ||
         (loop && std::string(scheme) == "http" &&
          (std::string(host) == "127.0.0.1" ||
           std::string(host) == "localhost" || std::string(host) == "[::1]")));
    curl_free(scheme);
    curl_free(host);
    curl_free(user);
    curl_url_cleanup(u);
    if (!valid || w->token.size() > 256 ||
        (w->method != "POST" && w->method != "PUT" && w->method != "PATCH"))
      throw std::runtime_error("E_INVALID_REQUEST");
    uint32_t len = 0;
    napi_get_array_length(e, a[3], &len);
    if (len > 128)
      throw std::runtime_error("E_INVALID_REQUEST");
    for (uint32_t i = 0; i < len; i++) {
      napi_value v;
      napi_get_element(e, a[3], i, &v);
      auto s = text(e, v);
      if (s.find_first_of("\r\n") != std::string::npos)
        throw std::runtime_error("E_INVALID_REQUEST");
      w->headers.push_back(s);
    }
    int32_t fd = -1;
    napi_get_value_int32(e, a[4], &fd);
    int64_t size = 0, limit = 0;
    napi_get_value_int64(e, a[5], &size);
    napi_get_value_int64(e, a[6], &limit);
    struct stat st {};
    if (size < 0 || size > 537001984 || limit < 1 || limit > 8388608 ||
        fstat(fd, &st) || !S_ISREG(st.st_mode) || st.st_size != size)
      throw std::runtime_error("E_FILE");
    w->fd = dup(fd);
    if (w->fd < 0 || lseek(w->fd, 0, SEEK_SET) < 0)
      throw std::runtime_error("E_FILE");
    w->size = size;
    w->limit = limit;
    {
      std::lock_guard<std::mutex> g(mutex);
      if (active.count(w->token) || active.size() >= 64)
        throw std::runtime_error("E_DUPLICATE");
      active[w->token] = w;
    }
    napi_value promise;
    napi_create_promise(e, &w->deferred, &promise);
    napi_create_async_work(e, nullptr, str(e, "FoundationUpload"), execute,
                           complete, w.get(), &w->work);
    if (napi_queue_async_work(e, w->work) != napi_ok)
      throw std::runtime_error("E_CONNECTION");
    return promise;
  } catch (const std::exception &err) {
    if (w->fd >= 0)
      close(w->fd);
    {
      std::lock_guard<std::mutex> g(mutex);
      auto it = active.find(w->token);
      if (it != active.end() && it->second == w)
        active.erase(it);
    }
    napi_throw_error(e, err.what(), "Upload setup rejected");
    return nullptr;
  }
}
napi_value poll(napi_env e, napi_callback_info info) {
  size_t n = 1;
  napi_value a[1];
  napi_get_cb_info(e, info, &n, a, nullptr, nullptr);
  napi_value o;
  napi_create_object(e, &o);
  try {
    auto token = text(e, a[0]);
    std::lock_guard<std::mutex> g(mutex);
    auto it = active.find(token);
    if (it != active.end()) {
      napi_value sent, total;
      napi_create_int64(e, it->second->sent, &sent);
      napi_create_int64(e, it->second->total, &total);
      napi_set_named_property(e, o, "sent", sent);
      napi_set_named_property(e, o, "total", total);
    }
  } catch (...) {
  }
  return o;
}
napi_value cancel(napi_env e, napi_callback_info info) {
  size_t n = 1;
  napi_value a[1];
  napi_get_cb_info(e, info, &n, a, nullptr, nullptr);
  bool found = false;
  try {
    auto token = text(e, a[0]);
    std::lock_guard<std::mutex> g(mutex);
    auto it = active.find(token);
    if (it != active.end()) {
      it->second->cancelled = true;
      found = true;
    }
  } catch (...) {
  }
  napi_value v;
  napi_get_boolean(e, found, &v);
  return v;
}
napi_value init(napi_env e, napi_value exports) {
  curl_global_init(CURL_GLOBAL_DEFAULT);
  napi_property_descriptor d[] = {
      {"start", nullptr, start, nullptr, nullptr, nullptr, napi_default,
       nullptr},
      {"poll", nullptr, poll, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"cancel", nullptr, cancel, nullptr, nullptr, nullptr, napi_default,
       nullptr}};
  napi_define_properties(e, exports, 3, d);
  return exports;
}
napi_module module = {1, 0, nullptr, init, "foundation_upload", nullptr, {0}};
__attribute__((constructor)) void registerModule() {
  napi_module_register(&module);
}
} // namespace
