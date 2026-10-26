#pragma once
#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN
// Trusted synchronous native IO only. This port never receives a Session store,
// credential, key, arbitrary path or JS-selected configuration.
@protocol FoundationSessionModuleStoragePort <NSObject>
- (nullable id)withExclusiveLock:(id _Nullable (^)(void))work;
- (void)validateDebugInventory:(nullable id)registry;
@end

@interface FoundationSessionHostConfiguration : NSObject
@property(nonatomic, strong, readonly) id<FoundationSessionModuleStoragePort> moduleStorage;
// Captures only the existing signed Info.plist Candidate fields at native init.
@property(nonatomic, copy, readonly) NSDictionary *candidateBuildConfiguration;
- (instancetype)initWithModuleStorage:(id<FoundationSessionModuleStoragePort>)moduleStorage NS_DESIGNATED_INITIALIZER;
- (instancetype)init NS_UNAVAILABLE;
@end

// Configure once before Boot's first preflight. No bridge method or JS setter.
// Reusing the same object is idempotent; replacement is always rejected.
FOUNDATION_EXPORT BOOL FoundationSessionConfigureHost(FoundationSessionHostConfiguration *configuration);
NS_ASSUME_NONNULL_END
