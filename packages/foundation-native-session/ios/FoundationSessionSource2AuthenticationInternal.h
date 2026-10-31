#pragma once
#import "FoundationSessionSource2Authentication.h"
NS_ASSUME_NONNULL_BEGIN
@interface FoundationSessionSource2Capture : NSObject
@property(nonatomic, copy, readonly) NSString *applicationId;
@property(nonatomic, copy, readonly) NSString *sourceCipherHash;
@property(nonatomic, copy, readonly) NSString *mode;
@property(nonatomic, copy, readonly) NSString *authenticationDigest;
@property(nonatomic, copy, readonly) NSString *fullFenceDigest;
+ (instancetype)captureApplicationId:(NSString *)applicationId
                              cipher:(NSData *)cipher
                              source:(NSDictionary *)source;
@end
@interface FoundationSessionSource2Binding : NSObject
- (NSDictionary *)markerForCandidate:(NSDictionary *)candidate sourceHash:(NSString *)sourceHash;
@end
@interface FoundationSessionSource2Claim : NSObject
- (FoundationSessionSource2Binding *)normalized:(FoundationSessionSource2Capture *)current;
@end
@interface FoundationSessionSource2Approval : NSObject
/// Caller holds ModuleStorage -> Boot -> Session and passes an actual raw decode.
- (FoundationSessionSource2Claim *)claimCurrent:(FoundationSessionSource2Capture *)current;
@end
typedef void (^FoundationSessionSource2AuthenticationResult)(
    FoundationSessionSource2Approval *_Nullable approval, NSString *_Nullable code);
/// Invocation and waiting must occur outside ModuleStorage/Boot/Session locks.
FOUNDATION_EXPORT dispatch_block_t
FoundationSessionSource2Authorize(id<FoundationSessionAuthenticationProvider> _Nullable provider,
                                  FoundationSessionSource2Capture *capture,
                                  FoundationSessionSource2AuthenticationResult completion);
FOUNDATION_EXPORT NSString *FoundationSessionSource2Mode(NSDictionary *payload);
FOUNDATION_EXPORT void FoundationSessionSource2ValidateCandidate(NSDictionary *_Nullable marker,
                                                                 NSDictionary *candidate,
                                                                 NSString *sourceHash);
FOUNDATION_EXPORT FoundationSessionSource2Binding *
FoundationSessionSource2AnonymousCandidate(NSDictionary *candidate, NSString *sourceHash);
FOUNDATION_EXPORT void FoundationSessionSource2ValidateStable(NSDictionary *_Nullable marker,
                                                              NSDictionary *payload,
                                                              NSString *sourceHash, BOOL initial);
NS_ASSUME_NONNULL_END
