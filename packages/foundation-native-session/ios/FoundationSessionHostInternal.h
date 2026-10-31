#pragma once
#import "FoundationSessionHostConfiguration.h"
// Library-private accessors. No Store or persistence material crosses the port.
FOUNDATION_EXPORT FoundationSessionHostConfiguration *
FoundationSessionRequiredHostConfiguration(void);
FOUNDATION_EXPORT id FoundationSessionWithModuleStorageLock(id (^work)(void));
FOUNDATION_EXPORT void FoundationSessionValidateModuleInventory(id registry);

FOUNDATION_EXPORT NSArray<id<FoundationResourceDomainOwnerV3>> *
FoundationSessionRequiredDomainOwnersV3(void);
FOUNDATION_EXPORT id<FoundationResourceDomainOwnerV3>
FoundationSessionRequiredDomainOwnerV3(NSString *domain);

FOUNDATION_EXPORT void FoundationSessionAssertAnonymousSourceV3(NSDictionary *value);
