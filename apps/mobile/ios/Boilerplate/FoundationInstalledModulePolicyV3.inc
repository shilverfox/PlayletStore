#import "FoundationInstalledModulePolicyV3.h"
#import <FoundationNativeSession/FoundationInstalledModulePolicyV3.h>
static FoundationInstalledModulePolicyV3 *FoundationHostInstalledPolicyV3(void) {
#if defined(FOUNDATION_PRODUCTION)
  return [FoundationInstalledModulePolicyV3 policyWithInternalHost:NO production:YES];
#else
  return [FoundationInstalledModulePolicyV3
      policyWithInternalHost:[NSBundle.mainBundle.infoDictionary[@"FoundationInternalHost"]
                                 isEqual:@"YES"]
                  production:NO];
#endif
}
void FoundationHostAuthorizeInstalledModuleV3(NSString *module) {
  [FoundationHostInstalledPolicyV3() authorizeInstalledModule:module];
}
id<FoundationNetworkControlAuthorizationPolicy> FoundationHostControlAuthorizationPolicyV3(void) {
  return FoundationHostInstalledPolicyV3();
}
NSDictionary *FoundationHostAssertArtifactFileV3(NSString *namespacePath, NSString *module,
                                                 NSString *artifactId, NSString *relative,
                                                 uint64_t actualSize, NSString *actualSHA) {
  return [FoundationHostInstalledPolicyV3() assertArtifactFileInNamespace:namespacePath
                                                                 moduleId:module
                                                               artifactId:artifactId
                                                             relativePath:relative
                                                               actualSize:actualSize
                                                             actualSha256:actualSHA];
}
