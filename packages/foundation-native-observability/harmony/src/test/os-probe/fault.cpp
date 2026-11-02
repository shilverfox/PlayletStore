#include <napi/native_api.h>
#include <cstdint>
#include <unistd.h>

// Known dedicated fault function. The real OS, never a fake watcher call,
// must generate the APP_CRASH event and its native image BuildId/relative PC.
extern "C" __attribute__((noinline, visibility("default"))) void C32KnownNativeCrash() {
  volatile uintptr_t invalid = 0;
  *reinterpret_cast<volatile int*>(invalid) = 32;
}
static napi_value Crash(napi_env env, napi_callback_info info) {
  C32KnownNativeCrash();
  return nullptr;
}
static napi_value Identity(napi_env env, napi_callback_info info) {
  napi_value result, uid, gid;
  napi_create_object(env, &result);
  napi_create_uint32(env, getuid(), &uid);
  napi_create_uint32(env, getgid(), &gid);
  napi_set_named_property(env, result, "uid", uid);
  napi_set_named_property(env, result, "gid", gid);
  return result;
}
static napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor desc[] = {
      {"crash", nullptr, Crash, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"identity", nullptr, Identity, nullptr, nullptr, nullptr, napi_default, nullptr}};
  napi_define_properties(env, exports, 2, desc);
  return exports;
}
static napi_module module = {1, 0, nullptr, Init, "c32fault", nullptr, {0}};
extern "C" __attribute__((constructor)) void RegisterC32Fault() { napi_module_register(&module); }
