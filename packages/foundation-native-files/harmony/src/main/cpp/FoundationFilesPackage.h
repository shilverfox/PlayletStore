#pragma once
#include "RNOH/Package.h"
#include "RNOH/ArkTSTurboModule.h"
namespace foundation::files {
class FilesModule final : public rnoh::ArkTSTurboModule {
 public:
  explicit FilesModule(const rnoh::ArkTSTurboModule::Context ctx) : ArkTSTurboModule(ctx, "FoundationFiles") {
    methodMap_ = {ARK_ASYNC_METHOD_METADATA(clearDebugNamespace,1),
      ARK_ASYNC_METHOD_METADATA(listChildren,1),
      ARK_ASYNC_METHOD_METADATA(acquireModuleLock,2),
      ARK_ASYNC_METHOD_METADATA(releaseModuleLock,1),
      ARK_ASYNC_METHOD_METADATA(writeBase64,2),
      ARK_ASYNC_METHOD_METADATA(readBase64,1),
      ARK_ASYNC_METHOD_METADATA(remove,1),
      ARK_ASYNC_METHOD_METADATA(commit,2),
      ARK_ASYNC_METHOD_METADATA(list,1),
      ARK_ASYNC_METHOD_METADATA(freeBytes,0),
      ARK_ASYNC_METHOD_METADATA(mkdir,1),
      ARK_ASYNC_METHOD_METADATA(removeTree,1),
      ARK_ASYNC_METHOD_METADATA(moveDirectory,2),
      ARK_ASYNC_METHOD_METADATA(readText,1),
      ARK_ASYNC_METHOD_METADATA(writeTextAtomic,2),
      ARK_ASYNC_METHOD_METADATA(fileUrl,1),
      ARK_ASYNC_METHOD_METADATA(inspectFile,1)};
  }
};
class FilesDelegate final : public rnoh::TurboModuleFactoryDelegate {
 public:
  SharedTurboModule createTurboModule(Context ctx, const std::string& name) const override {
    if (name == "FoundationFiles") return std::make_shared<FilesModule>(ctx);
    return nullptr;
  }
};
class FilesPackage final : public rnoh::Package {
 public:
  explicit FilesPackage(rnoh::Package::Context ctx) : Package(ctx) {}
  std::unique_ptr<rnoh::TurboModuleFactoryDelegate> createTurboModuleFactoryDelegate() override { return std::make_unique<FilesDelegate>(); }
};
} // namespace foundation::files
