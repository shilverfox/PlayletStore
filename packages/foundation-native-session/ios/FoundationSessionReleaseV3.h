#pragma once
#import <Foundation/Foundation.h>
#import "FoundationSessionResourceAuthorityV3.h"
#import "FoundationInstalledModulePolicyV3.h"
#import <FoundationNativeHttp/FoundationNetworkLifecycleOwnerV3.h>
NS_ASSUME_NONNULL_BEGIN
typedef id _Nullable (^FoundationReleaseScriptEvaluatorV3)(id caller, NSData *bytes,
                                                           NSString *sourceURL);
FOUNDATION_EXPORT void FoundationSessionConfigureReleaseV3(
    FoundationSessionResourceAuthorityV3 *authority, FoundationNetworkLifecycleOwnerV3 *network,
    FoundationInstalledModulePolicyV3 *policy, FoundationReleaseScriptEvaluatorV3 evaluator);
NS_ASSUME_NONNULL_END
