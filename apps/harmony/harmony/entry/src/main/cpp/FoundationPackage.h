#pragma once
#include "RNOH/Package.h"
#include "RNOH/ArkTSTurboModule.h"
#include "FoundationReleaseRender.h"
#include "FoundationReleaseHealthComponents.h"
namespace rnoh {
class FoundationModule : public ArkTSTurboModule {
public:
  FoundationModule(const ArkTSTurboModule::Context ctx, const std::string name)
      : ArkTSTurboModule(ctx, name) {
    if (name == "FoundationReleaseRuntime")
      methodMap_ = {ARK_ASYNC_METHOD_METADATA(acceptPolicy, 1),
                    ARK_ASYNC_METHOD_METADATA(prepareFailure, 1),
                    ARK_ASYNC_METHOD_METADATA(readFailure, 1),
                    ARK_ASYNC_METHOD_METADATA(ackFailure, 1),
                    ARK_ASYNC_METHOD_METADATA(prepareHealth, 1),
                    ARK_ASYNC_METHOD_METADATA(readHealth, 1),
                    ARK_ASYNC_METHOD_METADATA(ackHealth, 1),
                    ARK_ASYNC_METHOD_METADATA(finishAttempt, 1),
                    ARK_ASYNC_METHOD_METADATA(readCancellation, 1),
                    ARK_ASYNC_METHOD_METADATA(ackCancellation, 1),
                    ARK_ASYNC_METHOD_METADATA(claimRealm, 0),
                    ARK_ASYNC_METHOD_METADATA(bindAndExecute, 1),
                    ARK_ASYNC_METHOD_METADATA(resolveResource, 1),
                    ARK_ASYNC_METHOD_METADATA(revoke, 1),
                    ARK_ASYNC_METHOD_METADATA(retire, 1),
                    ARK_ASYNC_METHOD_METADATA(status, 0)};
    if (name == "FoundationBundleRuntime")
      methodMap_ = {ARK_ASYNC_METHOD_METADATA(getResourceCapabilities, 0),
                    ARK_ASYNC_METHOD_METADATA(resolveResource, 1),
                    ARK_ASYNC_METHOD_METADATA(openModules, 0),
                    ARK_ASYNC_METHOD_METADATA(confirmHealthy, 1),
                    ARK_ASYNC_METHOD_METADATA(prepare, 1),
                    ARK_ASYNC_METHOD_METADATA(getStatus, 0),
                    ARK_ASYNC_METHOD_METADATA(exit, 1)};
    if (name == "FoundationDebug")
      methodMap_ = {ARK_ASYNC_METHOD_METADATA(getCapabilities, 0),
                    ARK_ASYNC_METHOD_METADATA(scan, 1),
                    ARK_ASYNC_METHOD_METADATA(cancel, 1),
                    ARK_ASYNC_METHOD_METADATA(cancelScope, 1),
                    ARK_ASYNC_METHOD_METADATA(reload, 1),
                    ARK_ASYNC_METHOD_METADATA(getIdentityCapabilities, 1),
                    ARK_ASYNC_METHOD_METADATA(prepareIdentity, 1),
                    ARK_ASYNC_METHOD_METADATA(registerIdentitySession, 1),
                    ARK_ASYNC_METHOD_METADATA(registerIdentityStage, 1),
                    ARK_ASYNC_METHOD_METADATA(registerIdentityRepair, 1),
                    ARK_ASYNC_METHOD_METADATA(registerIdentityHandoff, 1),
                    ARK_ASYNC_METHOD_METADATA(consumeIdentityHandoff, 1),
                    ARK_ASYNC_METHOD_METADATA(clearIdentityHandoff, 1),
                    ARK_ASYNC_METHOD_METADATA(markIdentityExecuting, 1),
                    ARK_ASYNC_METHOD_METADATA(beginIdentityCleanup, 1),
                    ARK_ASYNC_METHOD_METADATA(completeIdentityCleanup, 1)};
  }
};
class FoundationDelegate : public TurboModuleFactoryDelegate {
public:
  SharedTurboModule createTurboModule(Context ctx, const std::string &name) const override {
    if (name == "FoundationReleaseRuntime" || name == "FoundationBundleRuntime" ||
        name == "FoundationDebug")
      return std::make_shared<FoundationModule>(ctx, name);
    return nullptr;
  }
};
class FoundationPackage : public Package {
public:
  FoundationPackage(Package::Context ctx) : Package(ctx) {}
  std::vector<facebook::react::ComponentDescriptorProvider>
  createComponentDescriptorProviders() override {
    return {facebook::react::concreteComponentDescriptorProvider<
                foundation::release::health::ReleaseImageDescriptorWithManager>(),
            facebook::react::concreteComponentDescriptorProvider<
                foundation::release::health::ReleaseTextDescriptor>()};
  }
  ComponentJSIBinderByString createComponentJSIBinderByName() override {
    return {{"FoundationReleaseImage", std::make_shared<ImageComponentJSIBinder>()},
            {"FoundationReleaseText", std::make_shared<ViewComponentJSIBinder>()}};
  }
  ComponentInstance::Shared
  createComponentInstance(const ComponentInstance::Context &ctx) override {
    if (ctx.componentName == "FoundationReleaseImage")
      return std::make_shared<foundation::release::health::ReleaseImage>(ctx);
    if (ctx.componentName == "FoundationReleaseText")
      return std::make_shared<foundation::release::health::ReleaseText>(ctx);
    return nullptr;
  }
  std::vector<ArkTSMessageHandler::Shared> createArkTSMessageHandlers() override {
    return {foundation::release::createRnohRenderHandler()};
  }
  std::unique_ptr<TurboModuleFactoryDelegate> createTurboModuleFactoryDelegate() override {
    return std::make_unique<FoundationDelegate>();
  }
};
} // namespace rnoh
