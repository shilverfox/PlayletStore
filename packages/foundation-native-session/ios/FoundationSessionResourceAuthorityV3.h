#pragma once
#if __has_include(<FoundationNativeStorage/ResourceSessionAuthorityV3.h>)
#import <FoundationNativeStorage/ResourceSessionAuthorityV3.h>
#else
#import "ResourceSessionAuthorityV3.h"
#endif
NS_ASSUME_NONNULL_BEGIN
/// Real native Session authority. Resource owners acquire their own lock first;
/// callbacks execute synchronously inside actual Boot -> Session authority.
@interface FoundationSessionResourceAuthorityV3 : NSObject <FoundationResourceSessionAuthorityV3>
@end
NS_ASSUME_NONNULL_END
