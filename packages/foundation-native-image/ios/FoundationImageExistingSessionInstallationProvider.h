#pragma once
#import "FoundationImageHostConfiguration.h"

NS_ASSUME_NONNULL_BEGIN
/// Reads the existing native Session installation secret. Never creates or
/// replaces identity material; an absent or unsafe installation is unavailable.
@interface FoundationImageExistingSessionInstallationProvider
    : NSObject <FoundationImageVerifiedInstallationProvider>
@end
NS_ASSUME_NONNULL_END
