#pragma once
#include "RNOH/Package.h"
#include "RNOH/ArkTSTurboModule.h"

namespace foundation::connectivity {
class ConnectivityModule final : public rnoh::ArkTSTurboModule {
 public:
  explicit ConnectivityModule(const rnoh::ArkTSTurboModule::Context ctx)
      : ArkTSTurboModule(ctx, "FoundationConnectivity") {
    methodMap_ = {ARK_ASYNC_METHOD_METADATA(getSnapshot, 1),
                  ARK_METHOD_METADATA(addListener, 1),
                  ARK_METHOD_METADATA(removeListeners, 1)};
  }
};
class ConnectivityDelegate final : public rnoh::TurboModuleFactoryDelegate {
 public:
  SharedTurboModule createTurboModule(Context ctx, const std::string& name) const override {
    if (name == "FoundationConnectivity") return std::make_shared<ConnectivityModule>(ctx);
    return nullptr;
  }
};
class ConnectivityPackage final : public rnoh::Package {
 public:
  explicit ConnectivityPackage(rnoh::Package::Context ctx) : Package(ctx) {}
  std::unique_ptr<rnoh::TurboModuleFactoryDelegate> createTurboModuleFactoryDelegate() override {
    return std::make_unique<ConnectivityDelegate>();
  }
};
}  // namespace foundation::connectivity
