#pragma once
#include "RNOH/Package.h"
#include "RNOH/ArkTSTurboModule.h"
namespace foundation::lifecycle {
class LifecycleModule final : public rnoh::ArkTSTurboModule {
 public:
  explicit LifecycleModule(const rnoh::ArkTSTurboModule::Context ctx) : ArkTSTurboModule(ctx, "FoundationLifecycle") {
    methodMap_ = {ARK_ASYNC_METHOD_METADATA(getSnapshot,1),ARK_METHOD_METADATA(addListener,1),ARK_METHOD_METADATA(removeListeners,1)};
  }
};
class LifecycleDelegate final : public rnoh::TurboModuleFactoryDelegate {
 public:
  SharedTurboModule createTurboModule(Context ctx, const std::string& name) const override {
    if (name == "FoundationLifecycle") return std::make_shared<LifecycleModule>(ctx);
    return nullptr;
  }
};
class LifecyclePackage final : public rnoh::Package {
 public:
  explicit LifecyclePackage(rnoh::Package::Context ctx) : Package(ctx) {}
  std::unique_ptr<rnoh::TurboModuleFactoryDelegate> createTurboModuleFactoryDelegate() override { return std::make_unique<LifecycleDelegate>(); }
};
} // namespace foundation::lifecycle
