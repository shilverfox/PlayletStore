#pragma once
#include "RNOH/Package.h"
#include "RNOH/ArkTSTurboModule.h"
namespace foundation::security {
class SecurityModule final : public rnoh::ArkTSTurboModule {
 public:
  explicit SecurityModule(const rnoh::ArkTSTurboModule::Context ctx) : ArkTSTurboModule(ctx, "FoundationSecurity") {
    methodMap_ = {ARK_ASYNC_METHOD_METADATA(seal,2),ARK_ASYNC_METHOD_METADATA(verifySeal,3),ARK_ASYNC_METHOD_METADATA(read,2),ARK_ASYNC_METHOD_METADATA(write,3),ARK_ASYNC_METHOD_METADATA(delete,2),ARK_ASYNC_METHOD_METADATA(verify,1),ARK_ASYNC_METHOD_METADATA(inspectFile,1),ARK_ASYNC_METHOD_METADATA(sha256,1)};
  }
};
class SecurityDelegate final : public rnoh::TurboModuleFactoryDelegate {
 public:
  SharedTurboModule createTurboModule(Context ctx, const std::string& name) const override {
    if (name == "FoundationSecurity") return std::make_shared<SecurityModule>(ctx);
    return nullptr;
  }
};
class SecurityPackage final : public rnoh::Package {
 public:
  explicit SecurityPackage(rnoh::Package::Context ctx) : Package(ctx) {}
  std::unique_ptr<rnoh::TurboModuleFactoryDelegate> createTurboModuleFactoryDelegate() override { return std::make_unique<SecurityDelegate>(); }
};
} // namespace foundation::security
