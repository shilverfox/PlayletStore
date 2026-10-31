#pragma once
#import <Foundation/Foundation.h>
NS_ASSUME_NONNULL_BEGIN

@interface FoundationResourceIdentityV3 : NSObject <NSCopying>
@property(nonatomic, copy, readonly) NSString *installation;
@property(nonatomic, copy, readonly) NSString *appId;
@property(nonatomic, copy, readonly) NSString *environment;
@property(nonatomic, copy, readonly, nullable) NSString *accountId;
@property(nonatomic, readonly) uint64_t generation;
- (instancetype)initWithInstallation:(NSString *)installation
                               appId:(NSString *)appId
                         environment:(NSString *)environment
                           accountId:(nullable NSString *)accountId
                          generation:(uint64_t)generation NS_DESIGNATED_INITIALIZER;
- (instancetype)init NS_UNAVAILABLE;
+ (instancetype)new NS_UNAVAILABLE;
@end
@interface FoundationResourceFenceV3 : NSObject <NSCopying>
@property(nonatomic, copy, readonly) NSString *installation;
@property(nonatomic, copy, readonly) NSString *bootId;
@property(nonatomic, copy, readonly) NSString *realmId;
@property(nonatomic, copy, readonly) NSString *environment;
@property(nonatomic, readonly) uint64_t generation;
@property(nonatomic, readonly) uint64_t revision;
- (instancetype)initWithInstallation:(NSString *)installation
                              bootId:(NSString *)bootId
                             realmId:(NSString *)realmId
                         environment:(NSString *)environment
                          generation:(uint64_t)generation
                            revision:(uint64_t)revision NS_DESIGNATED_INITIALIZER;
- (instancetype)init NS_UNAVAILABLE;
+ (instancetype)new NS_UNAVAILABLE;
@end
@interface FoundationResourceEnrollmentV3 : NSObject
@property(nonatomic, copy, readonly) NSString *coverageId;
@property(nonatomic, copy, readonly) NSString *environment;
@property(nonatomic, readonly) uint64_t startGeneration;
- (instancetype)initWithCoverageId:(NSString *)coverageId
                       environment:(NSString *)environment
                   startGeneration:(uint64_t)startGeneration NS_DESIGNATED_INITIALIZER;
- (instancetype)init NS_UNAVAILABLE;
+ (instancetype)new NS_UNAVAILABLE;
@end
@interface FoundationStorageLeaseBindingV3 : NSObject
@property(nonatomic, readonly) NSInteger formatVersion;
@property(nonatomic, copy, readonly) NSString *purpose;
@property(nonatomic, readonly) FoundationResourceIdentityV3 *identity;
@property(nonatomic, copy, readonly) NSString *moduleId;
@property(nonatomic, copy, readonly) NSString *accountEpoch;
@property(nonatomic, copy, readonly) NSString *bootId;
@property(nonatomic, copy, readonly) NSString *realmId;
- (instancetype)init NS_UNAVAILABLE;
+ (instancetype)new NS_UNAVAILABLE;
@end

typedef NS_ENUM(NSInteger, FoundationResourceAuthorizationKindV3) {
  FoundationResourceAuthorizationEnrollmentV3,
  FoundationResourceAuthorizationCurrentV3,
  FoundationResourceAuthorizationCandidateV3,
  FoundationResourceAuthorizationCleanupV3,
  FoundationResourceAuthorizationObservationV3,
};
@interface FoundationResourceNativeConfirmationV3 : NSObject
@property(nonatomic, copy, readonly) NSString *coverageId;
@property(nonatomic, readonly) uint64_t headRevision;
@property(nonatomic, copy, readonly) NSString *basis;
- (instancetype)initWithCoverageId:(NSString *)coverageId
                      headRevision:(uint64_t)headRevision
                             basis:(NSString *)basis NS_DESIGNATED_INITIALIZER;
- (instancetype)init NS_UNAVAILABLE;
+ (instancetype)new NS_UNAVAILABLE;
@end
@protocol FoundationResourceSessionPublicationV3 <NSObject>
- (void)recordEnrollmentForDomain:(NSString *)domain durableHeadJSON:(NSString *)head;
- (void)recordAdmissionForDomain:(NSString *)domain durableHeadJSON:(NSString *)head;
- (void)recordCleanupConfirmationForDomain:(NSString *)domain
                           durableHeadJSON:(NSString *)head
                                     basis:(NSString *)basis;
- (nullable FoundationResourceNativeConfirmationV3 *)cachedCleanupConfirmationForDomain:
    (NSString *)domain;
/// Native-only fixed commands; Session validates exact scope/kind and writes WAL.
- (NSString *)readEmbeddedDomainHeadForDomain:(NSString *)domain;
- (NSString *)applyEmbeddedDomainCommandForDomain:(NSString *)domain
                                      commandJSON:(NSString *)command;
@end
@protocol FoundationResourceDomainOwnerV3 <NSObject>
@property(nonatomic, copy, readonly) NSString *domain;
- (nullable NSString *)inspectHeadForInstallation:(NSString *)installation;
- (void)enrollCurrentIdentity:(FoundationResourceIdentityV3 *)identity
                        fence:(FoundationResourceFenceV3 *)fence;
- (void)admitCandidateIdentity:(FoundationResourceIdentityV3 *)identity
                  currentFence:(FoundationResourceFenceV3 *)fence
              transitionTicket:(NSString *)ticket;
- (void)closeAndConfirmIdentity:(FoundationResourceIdentityV3 *)previous
                   currentFence:(FoundationResourceFenceV3 *)fence
                  cleanupTicket:(NSString *)ticket;
@end
@class FoundationResourceSessionScopeV3;
typedef id _Nullable (^FoundationResourceWorkV3)(FoundationResourceSessionScopeV3 *scope);
typedef void (^FoundationResourceModuleAuthorizerV3)(NSString *moduleId);
typedef void (^FoundationResourceEnrollmentRecorderV3)(NSString *domain, NSString *durableHeadJSON);
typedef NSString *_Nonnull (^FoundationStorageLeaseMinterV3)(
    FoundationStorageLeaseBindingV3 *binding);

/// NativeSession implements this port and acquires Boot -> Session while the
/// resource owner already holds its own OS lock. Callback: synchronous, once,
/// on the same thread. Native enrollment does not grant a current producer.
@protocol FoundationResourceSessionAuthorityV3 <NSObject>
- (nullable id)withObservationFence:(FoundationResourceFenceV3 *)fence
                               work:(FoundationResourceWorkV3)work;
- (nullable id)withEnrollmentIdentity:(FoundationResourceIdentityV3 *)identity
                                fence:(FoundationResourceFenceV3 *)fence
                                 work:(FoundationResourceWorkV3)work;
- (nullable id)withCurrentIdentity:(FoundationResourceIdentityV3 *)identity
                             fence:(FoundationResourceFenceV3 *)fence
                              work:(FoundationResourceWorkV3)work;
- (nullable id)withCandidateIdentity:(FoundationResourceIdentityV3 *)identity
                        currentFence:(FoundationResourceFenceV3 *)fence
                    transitionTicket:(NSString *)ticket
                                work:(FoundationResourceWorkV3)work;
- (nullable id)withCleanupIdentity:(FoundationResourceIdentityV3 *)previousIdentity
                      currentFence:(FoundationResourceFenceV3 *)fence
                     cleanupTicket:(NSString *)ticket
                              work:(FoundationResourceWorkV3)work;
@end

/// Short-lived native observation; no credentials, key or generic MAC API.
/// Session must check its real ledger, pending ticket and installed native module
/// manifest before runAuthorized. Resource owners independently bind the request
/// and reject duplicate/late callback entry before performing any IO.
@interface FoundationResourceSessionScopeV3 : NSObject
@property(nonatomic, readonly) FoundationResourceAuthorizationKindV3 kind;
@property(nonatomic, readonly) FoundationResourceIdentityV3 *identity;
@property(nonatomic, readonly) FoundationResourceFenceV3 *fence;
@property(nonatomic, copy, readonly, nullable) NSString *ticket;
@property(nonatomic, readonly) int64_t producerClosedThrough;
/// Throws when no complete native retained-reference snapshot was supplied.
@property(nonatomic, copy, readonly) NSArray<FoundationResourceIdentityV3 *> *retainedPins;
- (void)assertActive;
- (nullable FoundationResourceEnrollmentV3 *)enrollmentForDomain:(NSString *)domain;
- (void)requireCurrentProducerForDomain:(NSString *)domain moduleId:(NSString *)moduleId;
- (void)recordEnrollmentForDomain:(NSString *)domain durableHeadJSON:(NSString *)durableHeadJSON;
- (void)recordAdmissionForDomain:(NSString *)domain durableHeadJSON:(NSString *)head;
- (void)recordCleanupConfirmationForDomain:(NSString *)domain
                           durableHeadJSON:(NSString *)head
                                     basis:(NSString *)basis;
- (nullable FoundationResourceNativeConfirmationV3 *)cachedCleanupConfirmationForDomain:
    (NSString *)domain;
/// Native-only fixed commands; Session validates exact scope/kind and writes WAL.
- (NSString *)readEmbeddedDomainHeadForDomain:(NSString *)domain;
- (NSString *)applyEmbeddedDomainCommandForDomain:(NSString *)domain
                                      commandJSON:(NSString *)command;
- (NSString *)mintStorageLeaseForModule:(NSString *)moduleId accountEpoch:(NSString *)accountEpoch;
+ (nullable id)
    runAuthorizedWithKind:(FoundationResourceAuthorizationKindV3)kind
                 identity:(FoundationResourceIdentityV3 *)identity
                    fence:(FoundationResourceFenceV3 *)fence
                   ticket:(nullable NSString *)ticket
    producerClosedThrough:(int64_t)closed
              enrollments:(NSDictionary<NSString *, FoundationResourceEnrollmentV3 *> *)enrollments
         moduleAuthorizer:(FoundationResourceModuleAuthorizerV3)authorizeModule
              leaseMinter:(FoundationStorageLeaseMinterV3)leaseMinter
                     work:(FoundationResourceWorkV3)work;
+ (nullable id)
    runAuthorizedWithKind:(FoundationResourceAuthorizationKindV3)kind
                 identity:(FoundationResourceIdentityV3 *)identity
                    fence:(FoundationResourceFenceV3 *)fence
                   ticket:(nullable NSString *)ticket
    producerClosedThrough:(int64_t)closed
              enrollments:(NSDictionary<NSString *, FoundationResourceEnrollmentV3 *> *)enrollments
         moduleAuthorizer:(FoundationResourceModuleAuthorizerV3)authorizeModule
              leaseMinter:(FoundationStorageLeaseMinterV3)leaseMinter
       enrollmentRecorder:(nullable FoundationResourceEnrollmentRecorderV3)recorder
                     work:(FoundationResourceWorkV3)work;
+ (nullable id)
    runAuthorizedWithKind:(FoundationResourceAuthorizationKindV3)kind
                 identity:(FoundationResourceIdentityV3 *)identity
                    fence:(FoundationResourceFenceV3 *)fence
                   ticket:(nullable NSString *)ticket
    producerClosedThrough:(int64_t)closed
              enrollments:(NSDictionary<NSString *, FoundationResourceEnrollmentV3 *> *)enrollments
         moduleAuthorizer:(FoundationResourceModuleAuthorizerV3)authorizeModule
              leaseMinter:(FoundationStorageLeaseMinterV3)leaseMinter
              publication:(id<FoundationResourceSessionPublicationV3>)publication
                     work:(FoundationResourceWorkV3)work;
+ (nullable id)
    runAuthorizedWithKind:(FoundationResourceAuthorizationKindV3)kind
                 identity:(FoundationResourceIdentityV3 *)identity
                    fence:(FoundationResourceFenceV3 *)fence
                   ticket:(nullable NSString *)ticket
    producerClosedThrough:(int64_t)closed
              enrollments:(NSDictionary<NSString *, FoundationResourceEnrollmentV3 *> *)enrollments
         moduleAuthorizer:(FoundationResourceModuleAuthorizerV3)authorizeModule
              leaseMinter:(FoundationStorageLeaseMinterV3)leaseMinter
              publication:(id<FoundationResourceSessionPublicationV3>)publication
             retainedPins:(NSArray<FoundationResourceIdentityV3 *> *)retainedPins
                     work:(FoundationResourceWorkV3)work;
- (instancetype)init NS_UNAVAILABLE;
+ (instancetype)new NS_UNAVAILABLE;
@end
NS_ASSUME_NONNULL_END
