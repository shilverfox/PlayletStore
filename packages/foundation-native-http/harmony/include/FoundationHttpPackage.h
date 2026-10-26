#pragma once
#include "RNOH/Package.h"
#include "RNOH/ArkTSTurboModule.h"
namespace foundation::http {
class HttpModule final : public rnoh::ArkTSTurboModule {
 public:
  explicit HttpModule(const rnoh::ArkTSTurboModule::Context ctx) : ArkTSTurboModule(ctx, "FoundationNetwork") {
    methodMap_ = {ARK_ASYNC_METHOD_METADATA(request,1), ARK_ASYNC_METHOD_METADATA(download,1), ARK_ASYNC_METHOD_METADATA(upload,1),
      ARK_ASYNC_METHOD_METADATA(cancel,1), ARK_ASYNC_METHOD_METADATA(cancelScope,1),
      ARK_ASYNC_METHOD_METADATA(getCapabilities,1), ARK_ASYNC_METHOD_METADATA(requestFenced,1), ARK_ASYNC_METHOD_METADATA(retireIdentity,1)};
  }
};
class HttpDelegate final : public rnoh::TurboModuleFactoryDelegate {
 public:
  SharedTurboModule createTurboModule(Context ctx, const std::string& name) const override {
    if (name == "FoundationNetwork") return std::make_shared<HttpModule>(ctx);
    return nullptr;
  }
};
class HttpPackage final : public rnoh::Package {
 public:
  explicit HttpPackage(rnoh::Package::Context ctx) : Package(ctx) {}
  std::unique_ptr<rnoh::TurboModuleFactoryDelegate> createTurboModuleFactoryDelegate() override { return std::make_unique<HttpDelegate>(); }
};
} // namespace foundation::http
