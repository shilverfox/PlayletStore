#pragma once
#import <Foundation/Foundation.h>
#import "FoundationSessionAuthentication.h"
#import "FoundationSessionResourceAuthorityV3.h"

NS_ASSUME_NONNULL_BEGIN
// Trusted synchronous native IO only. This port never receives a Session store,
// credential, key, arbitrary path or JS-selected configuration.
@protocol FoundationSessionModuleStoragePort <NSObject>
- (nullable id)withExclusiveLock:(id _Nullable (^)(void))work;
- (void)validateDebugInventory:(nullable id)registry;
@end

typedef NSArray<id<FoundationResourceDomainOwnerV3>> *_Nonnull (
    ^FoundationSessionDomainOwnersFactoryV3)(id<FoundationResourceSessionAuthorityV3> authority);

typedef void (^FoundationSessionInstalledModuleAuthorizerV3)(NSString *moduleId);

@interface FoundationSessionHostConfiguration : NSObject
@property(nonatomic, readonly) BOOL anonymousOnly;
@property(nonatomic, strong, readonly) id<FoundationSessionModuleStoragePort> moduleStorage;
@property(nonatomic, strong, readonly, nullable) id<FoundationSessionAuthenticationProvider>
    authenticationProvider;
@property(nonatomic, copy, readonly, nullable)
    FoundationSessionInstalledModuleAuthorizerV3 moduleAuthorizer;
@property(nonatomic, copy, readonly, nullable) FoundationSessionDomainOwnersFactoryV3 domainOwners;
// Captures only the existing signed Info.plist Candidate fields at native init.
@property(nonatomic, copy, readonly) NSDictionary *candidateBuildConfiguration;
- (instancetype)initWithModuleStorage:(id<FoundationSessionModuleStoragePort>)moduleStorage;
- (instancetype)initWithModuleStorage:(id<FoundationSessionModuleStoragePort>)moduleStorage
               authenticationProvider:
                   (nullable id<FoundationSessionAuthenticationProvider>)authenticationProvider;
- (instancetype)initWithModuleStorage:(id<FoundationSessionModuleStoragePort>)moduleStorage
               authenticationProvider:
                   (nullable id<FoundationSessionAuthenticationProvider>)authenticationProvider
                     moduleAuthorizer:
                         (nullable FoundationSessionInstalledModuleAuthorizerV3)moduleAuthorizer;
- (instancetype)initWithModuleStorage:(id<FoundationSessionModuleStoragePort>)moduleStorage
               authenticationProvider:
                   (nullable id<FoundationSessionAuthenticationProvider>)authenticationProvider
                     moduleAuthorizer:
                         (nullable FoundationSessionInstalledModuleAuthorizerV3)moduleAuthorizer
                         domainOwners:(nullable FoundationSessionDomainOwnersFactoryV3)domainOwners;
- (instancetype)initWithModuleStorage:(id<FoundationSessionModuleStoragePort>)moduleStorage
               authenticationProvider:
                   (nullable id<FoundationSessionAuthenticationProvider>)authenticationProvider
                     moduleAuthorizer:
                         (nullable FoundationSessionInstalledModuleAuthorizerV3)moduleAuthorizer
                         domainOwners:(nullable FoundationSessionDomainOwnersFactoryV3)domainOwners
                        anonymousOnly:(BOOL)anonymousOnly NS_DESIGNATED_INITIALIZER;
- (instancetype)init NS_UNAVAILABLE;
@end

// Configure once before Boot's first preflight. No bridge method or JS setter.
// Reusing the same object is idempotent; replacement is always rejected.
FOUNDATION_EXPORT NSArray<id<FoundationResourceDomainOwnerV3>> *
FoundationSessionInitializeResourceOwnersV3(void);
FOUNDATION_EXPORT BOOL
FoundationSessionConfigureHost(FoundationSessionHostConfiguration *configuration);
NS_ASSUME_NONNULL_END
