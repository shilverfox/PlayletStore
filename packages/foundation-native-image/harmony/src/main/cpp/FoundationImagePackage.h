#pragma once
#include "RNOH/Package.h"
#include "RNOH/ArkTSTurboModule.h"

namespace foundation::image {
class ImageModule final : public rnoh::ArkTSTurboModule {
 public:
  explicit ImageModule(const rnoh::ArkTSTurboModule::Context ctx)
      : ArkTSTurboModule(ctx, "FoundationImage") {
    methodMap_ = {ARK_METHOD_METADATA(getConstants, 0),
                  ARK_ASYNC_METHOD_METADATA(prepareIdentity, 1),
                  ARK_ASYNC_METHOD_METADATA(selectIdentity, 1),
                  ARK_ASYNC_METHOD_METADATA(cleanupIdentity, 1),
                  ARK_ASYNC_METHOD_METADATA(resolve, 1),
                  ARK_ASYNC_METHOD_METADATA(cancel, 1),
                  ARK_ASYNC_METHOD_METADATA(cancelScope, 1),
                  ARK_ASYNC_METHOD_METADATA(clearPrivate, 1),
                  ARK_ASYNC_METHOD_METADATA(clearPublic, 0)};
  }
  facebook::jsi::Value get(facebook::jsi::Runtime& rt, const facebook::jsi::PropNameID& name) override {
    if(name.utf8(rt)=="capabilities") {
      auto constants=call(rt,"getConstants",nullptr,0);
      return constants.asObject(rt).getProperty(rt,"capabilities");
    }
    return ArkTSTurboModule::get(rt,name);
  }
};
class ImageDelegate final : public rnoh::TurboModuleFactoryDelegate {
 public:
  SharedTurboModule createTurboModule(Context ctx, const std::string& name) const override {
    if (name == "FoundationImage") return std::make_shared<ImageModule>(ctx);
    return nullptr;
  }
};
class ImagePackage final : public rnoh::Package {
 public:
  explicit ImagePackage(rnoh::Package::Context ctx) : Package(ctx) {}
  std::unique_ptr<rnoh::TurboModuleFactoryDelegate> createTurboModuleFactoryDelegate() override {
    return std::make_unique<ImageDelegate>();
  }
};
}  // namespace foundation::image
