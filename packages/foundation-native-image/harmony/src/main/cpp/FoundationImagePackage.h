#pragma once
#include "RNOH/Package.h"
#include "RNOH/ArkTSTurboModule.h"
#include "RNOHCorePackage/ComponentBinders/ViewComponentJSIBinder.h"
#include <react/renderer/components/view/ConcreteViewShadowNode.h>
#include <react/renderer/core/ConcreteComponentDescriptor.h>

namespace foundation::image {
inline constexpr char ImageViewName[] = "FoundationImageView";
using ImageViewShadowNode = facebook::react::ConcreteViewShadowNode<ImageViewName>;
using ImageViewDescriptor = facebook::react::ConcreteComponentDescriptor<ImageViewShadowNode>;
class ImageViewBinder final : public rnoh::ViewComponentJSIBinder {
  facebook::jsi::Object createNativeProps(facebook::jsi::Runtime &rt) override {
    auto props = ViewComponentJSIBinder::createNativeProps(rt);
    props.setProperty(rt, "binding", "Object");
    props.setProperty(rt, "resizeMode", "string");
    return props;
  }
};
class ImageModule final : public rnoh::ArkTSTurboModule {
public:
  explicit ImageModule(const rnoh::ArkTSTurboModule::Context ctx)
      : ArkTSTurboModule(ctx, "FoundationImage") {
    methodMap_ = {
        ARK_METHOD_METADATA(getConstants, 0),         ARK_ASYNC_METHOD_METADATA(prepareIdentity, 1),
        ARK_ASYNC_METHOD_METADATA(selectIdentity, 1), ARK_ASYNC_METHOD_METADATA(cleanupIdentity, 1),
        ARK_ASYNC_METHOD_METADATA(resolve, 1),        ARK_ASYNC_METHOD_METADATA(load, 1),
        ARK_ASYNC_METHOD_METADATA(query, 1),          ARK_ASYNC_METHOD_METADATA(release, 1),
        ARK_ASYNC_METHOD_METADATA(setAccount, 1),     ARK_ASYNC_METHOD_METADATA(clear, 1),
        ARK_ASYNC_METHOD_METADATA(cancel, 1),         ARK_ASYNC_METHOD_METADATA(cancelScope, 1),
        ARK_ASYNC_METHOD_METADATA(clearPrivate, 1),   ARK_ASYNC_METHOD_METADATA(clearPublic, 0)};
  }
  facebook::jsi::Value get(facebook::jsi::Runtime &rt,
                           const facebook::jsi::PropNameID &name) override {
    if (name.utf8(rt) == "capabilities" || name.utf8(rt) == "protocolVersion") {
      auto constants = call(rt, "getConstants", nullptr, 0);
      return constants.asObject(rt).getProperty(rt, name);
    }
    return ArkTSTurboModule::get(rt, name);
  }
};
class ImageDelegate final : public rnoh::TurboModuleFactoryDelegate {
public:
  SharedTurboModule createTurboModule(Context ctx, const std::string &name) const override {
    if (name == "FoundationImage")
      return std::make_shared<ImageModule>(ctx);
    return nullptr;
  }
};
class ImagePackage final : public rnoh::Package {
public:
  explicit ImagePackage(rnoh::Package::Context ctx) : Package(ctx) {
  }
  std::vector<facebook::react::ComponentDescriptorProvider>
  createComponentDescriptorProviders() override {
    return {facebook::react::concreteComponentDescriptorProvider<ImageViewDescriptor>()};
  }
  rnoh::ComponentJSIBinderByString createComponentJSIBinderByName() override {
    return {{ImageViewName, std::make_shared<ImageViewBinder>()}};
  }
  std::unique_ptr<rnoh::TurboModuleFactoryDelegate> createTurboModuleFactoryDelegate() override {
    return std::make_unique<ImageDelegate>();
  }
};
} // namespace foundation::image
