#pragma once
#import <Foundation/Foundation.h>
NS_ASSUME_NONNULL_BEGIN
/// Store the trusted native source predicate before Boot/React initialization.
/// This is never a React method and never invokes the predicate at configuration.
FOUNDATION_EXPORT void FoundationDebugModuleFilesConfigureV3(NSString *applicationId,
                                                             BOOL (^usesSchema3)(void));
NS_ASSUME_NONNULL_END
