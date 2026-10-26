#pragma once
#include "RNOH/Package.h"
#include "RNOH/ArkTSTurboModule.h"

namespace foundation::boot {
class BootModule final : public rnoh::ArkTSTurboModule {
public:
  explicit BootModule(const rnoh::ArkTSTurboModule::Context ctx)
      : ArkTSTurboModule(ctx, "FoundationBoot") {
    methodMap_ = {ARK_ASYNC_METHOD_METADATA(getState, 0),
                  ARK_ASYNC_METHOD_METADATA(markHostReady, 1),
                  ARK_ASYNC_METHOD_METADATA(beginRelease, 4),
                  ARK_ASYNC_METHOD_METADATA(markRelease, 5),
                  ARK_ASYNC_METHOD_METADATA(beginReleaseScoped, 5),
                  ARK_ASYNC_METHOD_METADATA(cancelRelease, 4),
                  ARK_ASYNC_METHOD_METADATA(getPolicyCancellation, 2),
                  ARK_ASYNC_METHOD_METADATA(ackPolicyCancellation, 6),
                  ARK_ASYNC_METHOD_METADATA(prepareReleaseHealth, 5),
                  ARK_ASYNC_METHOD_METADATA(getReleaseHealth, 2),
                  ARK_ASYNC_METHOD_METADATA(ackReleaseHealth, 6)};
  }
};
class BootDelegate final : public rnoh::TurboModuleFactoryDelegate {
public:
  SharedTurboModule createTurboModule(Context ctx, const std::string &name) const override {
    if (name == "FoundationBoot")
      return std::make_shared<BootModule>(ctx);
    return nullptr;
  }
};
class BootPackage final : public rnoh::Package {
public:
  explicit BootPackage(rnoh::Package::Context ctx) : Package(ctx) {
  }
  std::unique_ptr<rnoh::TurboModuleFactoryDelegate> createTurboModuleFactoryDelegate() override {
    return std::make_unique<BootDelegate>();
  }
};
} // namespace foundation::boot
