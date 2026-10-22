#pragma once
#include "RNOH/Package.h"
#include "RNOH/ArkTSTurboModule.h"
#include "FoundationReleaseRender.h"
namespace rnoh {
class FoundationModule : public ArkTSTurboModule {
 public:
  FoundationModule(const ArkTSTurboModule::Context ctx, const std::string name) : ArkTSTurboModule(ctx, name) {
    if (name == "FoundationReleaseRuntime") methodMap_ = {ARK_ASYNC_METHOD_METADATA(finishAttempt,1),ARK_ASYNC_METHOD_METADATA(readCancellation,1),ARK_ASYNC_METHOD_METADATA(ackCancellation,1),ARK_ASYNC_METHOD_METADATA(claimRealm,0),ARK_ASYNC_METHOD_METADATA(bindAndExecute,1),ARK_ASYNC_METHOD_METADATA(resolveResource,1),ARK_ASYNC_METHOD_METADATA(revoke,1),ARK_ASYNC_METHOD_METADATA(retire,1),ARK_ASYNC_METHOD_METADATA(status,0)};
    if (name == "FoundationAppStore") methodMap_ = {ARK_ASYNC_METHOD_METADATA(openAppStore,1)};
    if (name == "FoundationPermissions") methodMap_ = {ARK_ASYNC_METHOD_METADATA(getStatus,1),ARK_ASYNC_METHOD_METADATA(request,1),ARK_ASYNC_METHOD_METADATA(cancel,1),ARK_ASYNC_METHOD_METADATA(openSettings,1)};
    if (name == "FoundationConnectivity") methodMap_ = {ARK_ASYNC_METHOD_METADATA(getSnapshot,1),ARK_METHOD_METADATA(addListener,1),ARK_METHOD_METADATA(removeListeners,1)};
    if (name == "FoundationAppInfo") methodMap_ = {ARK_ASYNC_METHOD_METADATA(getInfo,1)};
    if (name == "FoundationLifecycle") methodMap_ = {ARK_ASYNC_METHOD_METADATA(getSnapshot,1),ARK_METHOD_METADATA(addListener,1),ARK_METHOD_METADATA(removeListeners,1)};
    if (name == "FoundationBundleRuntime") methodMap_ = {ARK_ASYNC_METHOD_METADATA(getResourceCapabilities,0), ARK_ASYNC_METHOD_METADATA(resolveResource,1), ARK_ASYNC_METHOD_METADATA(openModules,0), ARK_ASYNC_METHOD_METADATA(confirmHealthy,1), ARK_ASYNC_METHOD_METADATA(prepare,1), ARK_ASYNC_METHOD_METADATA(getStatus,0), ARK_ASYNC_METHOD_METADATA(exit,1)};
    if (name == "FoundationImage") methodMap_ = {ARK_ASYNC_METHOD_METADATA(resolve,1), ARK_ASYNC_METHOD_METADATA(cancel,1), ARK_ASYNC_METHOD_METADATA(cancelScope,1), ARK_ASYNC_METHOD_METADATA(clearPrivate,1), ARK_ASYNC_METHOD_METADATA(clearPublic,0)};
    if (name == "FoundationDebug") methodMap_ = {ARK_ASYNC_METHOD_METADATA(getCapabilities,0), ARK_ASYNC_METHOD_METADATA(scan,1), ARK_ASYNC_METHOD_METADATA(cancel,1), ARK_ASYNC_METHOD_METADATA(cancelScope,1), ARK_ASYNC_METHOD_METADATA(reload,1)};
    if (name == "FoundationNetwork") methodMap_ = {ARK_ASYNC_METHOD_METADATA(upload,1),ARK_ASYNC_METHOD_METADATA(request,1), ARK_ASYNC_METHOD_METADATA(download,1), ARK_ASYNC_METHOD_METADATA(cancel,1), ARK_ASYNC_METHOD_METADATA(cancelScope,1)};
    if (name == "FoundationBoot") methodMap_ = {ARK_ASYNC_METHOD_METADATA(getState,0),ARK_ASYNC_METHOD_METADATA(markHostReady,1),ARK_ASYNC_METHOD_METADATA(beginRelease,4),ARK_ASYNC_METHOD_METADATA(markRelease,5),ARK_ASYNC_METHOD_METADATA(beginReleaseScoped,5),ARK_ASYNC_METHOD_METADATA(cancelRelease,4),ARK_ASYNC_METHOD_METADATA(getPolicyCancellation,2),ARK_ASYNC_METHOD_METADATA(ackPolicyCancellation,6),ARK_ASYNC_METHOD_METADATA(prepareReleaseHealth,5),ARK_ASYNC_METHOD_METADATA(getReleaseHealth,2),ARK_ASYNC_METHOD_METADATA(ackReleaseHealth,6)};
    if (name == "FoundationFiles") methodMap_ = {ARK_ASYNC_METHOD_METADATA(clearDebugNamespace,1), ARK_ASYNC_METHOD_METADATA(listChildren,1), ARK_ASYNC_METHOD_METADATA(acquireModuleLock,2), ARK_ASYNC_METHOD_METADATA(releaseModuleLock,1), ARK_ASYNC_METHOD_METADATA(writeBase64,2), ARK_ASYNC_METHOD_METADATA(readBase64,1), ARK_ASYNC_METHOD_METADATA(remove,1), ARK_ASYNC_METHOD_METADATA(commit,2), ARK_ASYNC_METHOD_METADATA(list,1), ARK_ASYNC_METHOD_METADATA(freeBytes,0), ARK_ASYNC_METHOD_METADATA(mkdir,1), ARK_ASYNC_METHOD_METADATA(removeTree,1), ARK_ASYNC_METHOD_METADATA(moveDirectory,2), ARK_ASYNC_METHOD_METADATA(readText,1), ARK_ASYNC_METHOD_METADATA(writeTextAtomic,2), ARK_ASYNC_METHOD_METADATA(fileUrl,1), ARK_ASYNC_METHOD_METADATA(inspectFile,1)};
    if (name == "FoundationSecurity") methodMap_ = {ARK_ASYNC_METHOD_METADATA(seal,2), ARK_ASYNC_METHOD_METADATA(verifySeal,3),ARK_ASYNC_METHOD_METADATA(read,2), ARK_ASYNC_METHOD_METADATA(write,3), ARK_ASYNC_METHOD_METADATA(delete,2), ARK_ASYNC_METHOD_METADATA(verify,1), ARK_ASYNC_METHOD_METADATA(inspectFile,1), ARK_ASYNC_METHOD_METADATA(sha256,1)};
  }
};
class FoundationDelegate : public TurboModuleFactoryDelegate {
 public:
  SharedTurboModule createTurboModule(Context ctx, const std::string& name) const override {
    if (name == "FoundationReleaseRuntime" || name == "FoundationAppStore" || name == "FoundationPermissions" || name == "FoundationConnectivity" || name == "FoundationAppInfo" || name == "FoundationLifecycle" || name == "FoundationBoot" || name == "FoundationBundleRuntime" || name == "FoundationImage" || name == "FoundationDebug" || name == "FoundationNetwork" || name == "FoundationFiles" || name == "FoundationSecurity") return std::make_shared<FoundationModule>(ctx,name);
    return nullptr;
  }
};
class FoundationPackage : public Package {
 public:
  FoundationPackage(Package::Context ctx) : Package(ctx) {}
  std::vector<ArkTSMessageHandler::Shared> createArkTSMessageHandlers() override { return {foundation::release::createRnohRenderHandler()}; }
  std::unique_ptr<TurboModuleFactoryDelegate> createTurboModuleFactoryDelegate() override { return std::make_unique<FoundationDelegate>(); }
};
}
