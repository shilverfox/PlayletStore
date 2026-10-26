__SECURITY_CPP_IMPORT____LIFECYCLE_CPP_IMPORT__#include "RNOH/PackageProvider.h"
#include "FoundationConnectivityPackage.h"
std::vector<std::shared_ptr<rnoh::Package>> rnoh::PackageProvider::getPackages(rnoh::Package::Context ctx) {
  return {std::make_shared<foundation::connectivity::ConnectivityPackage>(ctx)__LIFECYCLE_CPP_PACKAGE____SECURITY_CPP_PACKAGES__};
}
