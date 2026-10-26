#pragma once
#include "RNOH/Package.h"
#include "RNOH/ArkTSTurboModule.h"
namespace foundation::appinfo {
class AppInfoModule final : public rnoh::ArkTSTurboModule {
 public:
  explicit AppInfoModule(const rnoh::ArkTSTurboModule::Context ctx) : ArkTSTurboModule(ctx, "FoundationAppInfo") {
    methodMap_ = {ARK_ASYNC_METHOD_METADATA(getInfo,1)};
  }
};
class AppInfoDelegate final : public rnoh::TurboModuleFactoryDelegate {
 public:
  SharedTurboModule createTurboModule(Context ctx, const std::string& name) const override {
    if (name == "FoundationAppInfo") return std::make_shared<AppInfoModule>(ctx);
    return nullptr;
  }
};
class AppInfoPackage final : public rnoh::Package {
 public:
  explicit AppInfoPackage(rnoh::Package::Context ctx) : Package(ctx) {}
  std::unique_ptr<rnoh::TurboModuleFactoryDelegate> createTurboModuleFactoryDelegate() override { return std::make_unique<AppInfoDelegate>(); }
};
} // namespace foundation::appinfo
