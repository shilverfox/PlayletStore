#pragma once
#import "FoundationSessionAuthentication.h"
NS_ASSUME_NONNULL_BEGIN
/// Read-only source verification. No transition ticket, refresh intent or candidate grant.
@interface FoundationSessionSource2AuthenticationRequest : NSObject
@property(nonatomic, copy, readonly) NSString *applicationId;
@property(nonatomic, copy, readonly) NSString *installation;
@property(nonatomic, copy, readonly) NSString *environment;
@property(nonatomic, copy, readonly) NSString *bootId;
@property(nonatomic, copy, readonly) NSString *realmId;
@property(nonatomic, readonly) uint64_t generation;
@property(nonatomic, readonly) uint64_t revision;
@property(nonatomic, copy, readonly) NSString *sourceCipherSha256;
@property(nonatomic, copy, readonly) NSString *accountId;
@property(nonatomic, copy, readonly) NSString *accessToken;
@property(nonatomic, copy, readonly, nullable) NSString *refreshToken;
@property(nonatomic, readonly) uint64_t expiresAt;
- (instancetype)init NS_UNAVAILABLE;
+ (instancetype)new NS_UNAVAILABLE;
@end
@protocol FoundationSessionSource2AuthenticationProvider <FoundationSessionAuthenticationProvider>
/// Verify the captured existing credentials with a real trusted authority. This
/// operation must not refresh/reissue tokens, log secrets, or accept JS claims.
/// Return the same verified credentials; nil rejects. Late/duplicate replies do not grant access.
- (void)validateExistingSource:(FoundationSessionSource2AuthenticationRequest *)request
                    completion:(FoundationSessionAuthenticationCompletion)completion;
@end
NS_ASSUME_NONNULL_END
