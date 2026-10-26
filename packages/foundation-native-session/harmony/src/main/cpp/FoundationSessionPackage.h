#pragma once
#include "RNOH/Package.h"
#include "RNOH/ArkTSTurboModule.h"
namespace foundation::session {
class SessionModule final:public rnoh::ArkTSTurboModule {
public:explicit SessionModule(const rnoh::ArkTSTurboModule::Context ctx):ArkTSTurboModule(ctx,"FoundationSession") {methodMap_={ARK_ASYNC_METHOD_METADATA(getCapabilities,1),ARK_ASYNC_METHOD_METADATA(attach,1),ARK_ASYNC_METHOD_METADATA(execute,1),ARK_ASYNC_METHOD_METADATA(inspect,1)};}
};
class SessionDelegate final:public rnoh::TurboModuleFactoryDelegate {
public:SharedTurboModule createTurboModule(Context ctx,const std::string&name)const override {if(name=="FoundationSession")return std::make_shared<SessionModule>(ctx);return nullptr;}
};
class SessionPackage final:public rnoh::Package {
public:explicit SessionPackage(rnoh::Package::Context ctx):Package(ctx){}
std::unique_ptr<rnoh::TurboModuleFactoryDelegate> createTurboModuleFactoryDelegate()override{return std::make_unique<SessionDelegate>();}
};
}
