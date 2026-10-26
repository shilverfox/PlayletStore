#pragma once
#include "RNOH/Package.h"
#include "RNOH/ArkTSTurboModule.h"
namespace foundation::permissions {
class PermissionsModule final : public rnoh::ArkTSTurboModule {
 public:
  explicit PermissionsModule(const rnoh::ArkTSTurboModule::Context ctx) : ArkTSTurboModule(ctx, "FoundationPermissions") {
    methodMap_ = {ARK_ASYNC_METHOD_METADATA(getStatus,1),ARK_ASYNC_METHOD_METADATA(request,1),ARK_ASYNC_METHOD_METADATA(cancel,1),ARK_ASYNC_METHOD_METADATA(openSettings,1)};
  }
};
class PermissionsDelegate final : public rnoh::TurboModuleFactoryDelegate {
 public:
  SharedTurboModule createTurboModule(Context ctx, const std::string& name) const override {
    if (name == "FoundationPermissions") return std::make_shared<PermissionsModule>(ctx);
    return nullptr;
  }
};
class PermissionsPackage final : public rnoh::Package {
 public:
  explicit PermissionsPackage(rnoh::Package::Context ctx) : Package(ctx) {}
  std::unique_ptr<rnoh::TurboModuleFactoryDelegate> createTurboModuleFactoryDelegate() override { return std::make_unique<PermissionsDelegate>(); }
};
} // namespace foundation::permissions
