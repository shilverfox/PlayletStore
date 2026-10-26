#pragma once
#include "RNOH/Package.h"
#include "RNOH/ArkTSTurboModule.h"
namespace foundation::appstore {
class AppStoreModule final : public rnoh::ArkTSTurboModule {
 public:
  explicit AppStoreModule(const rnoh::ArkTSTurboModule::Context ctx) : ArkTSTurboModule(ctx, "FoundationAppStore") {
    methodMap_ = {ARK_ASYNC_METHOD_METADATA(openAppStore,1)};
  }
};
class AppStoreDelegate final : public rnoh::TurboModuleFactoryDelegate {
 public:
  SharedTurboModule createTurboModule(Context ctx, const std::string& name) const override {
    if (name == "FoundationAppStore") return std::make_shared<AppStoreModule>(ctx);
    return nullptr;
  }
};
class AppStorePackage final : public rnoh::Package {
 public:
  explicit AppStorePackage(rnoh::Package::Context ctx) : Package(ctx) {}
  std::unique_ptr<rnoh::TurboModuleFactoryDelegate> createTurboModuleFactoryDelegate() override { return std::make_unique<AppStoreDelegate>(); }
};
} // namespace foundation::appstore
