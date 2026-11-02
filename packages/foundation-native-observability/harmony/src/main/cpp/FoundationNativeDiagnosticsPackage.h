#pragma once
#include "RNOH/Package.h"
#include "RNOH/ArkTSTurboModule.h"

namespace foundation::diagnostics {
class DiagnosticsModule final : public rnoh::ArkTSTurboModule {
 public:
  explicit DiagnosticsModule(const rnoh::ArkTSTurboModule::Context ctx)
      : ArkTSTurboModule(ctx, "FoundationNativeDiagnostics") {
    methodMap_ = {
        ARK_ASYNC_METHOD_METADATA(getStatus, 0),
        ARK_ASYNC_METHOD_METADATA(readPending, 1),
        ARK_ASYNC_METHOD_METADATA(acknowledge, 1),
        ARK_ASYNC_METHOD_METADATA(clear, 0),
    };
  }
};
class DiagnosticsDelegate final : public rnoh::TurboModuleFactoryDelegate {
 public:
  SharedTurboModule createTurboModule(Context ctx, const std::string& name) const override {
    if (name == "FoundationNativeDiagnostics") return std::make_shared<DiagnosticsModule>(ctx);
    return nullptr;
  }
};
class DiagnosticsPackage final : public rnoh::Package {
 public:
  explicit DiagnosticsPackage(rnoh::Package::Context ctx) : Package(ctx) {}
  std::unique_ptr<rnoh::TurboModuleFactoryDelegate> createTurboModuleFactoryDelegate() override {
    return std::make_unique<DiagnosticsDelegate>();
  }
};
}  // namespace foundation::diagnostics
