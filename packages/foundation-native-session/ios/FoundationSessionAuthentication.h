#pragma once
#import <Foundation/Foundation.h>
NS_ASSUME_NONNULL_BEGIN

/// An unverified, native-captured candidate for a real backend to verify.
/// Never a grant, never log or serialize back to JavaScript.
@interface FoundationSessionUnverifiedAuthenticationCandidate : NSObject
@property(nonatomic, copy, readonly) NSString *accountId;
@property(nonatomic, copy, readonly) NSString *accessToken;
@property(nonatomic, copy, readonly, nullable) NSString *refreshToken;
@property(nonatomic, readonly) uint64_t expiresAt;
- (instancetype)init NS_UNAVAILABLE;
+ (instancetype)new NS_UNAVAILABLE;
@end

/// Captured by native Session from its locked ledger. Provider IO runs outside
/// Boot/Session locks. Returning credentials does not commit this request.
@interface FoundationSessionAuthenticationRequest : NSObject
@property(nonatomic, copy, readonly) NSString *applicationId;
@property(nonatomic, copy, readonly) NSString *installation;
@property(nonatomic, copy, readonly) NSString *environment;
@property(nonatomic, copy, readonly) NSString *bootId;
@property(nonatomic, copy, readonly) NSString *realmId;
@property(nonatomic, readonly) uint64_t generation;
@property(nonatomic, readonly) uint64_t revision;
@property(nonatomic, copy, readonly) NSString *operationId;
@property(nonatomic, copy, readonly) NSString *transitionTicket;
@property(nonatomic, copy, readonly) NSString *intent;
@property(nonatomic, copy, readonly, nullable) NSString *accountIdHint;
@property(nonatomic, readonly, nullable)
    FoundationSessionUnverifiedAuthenticationCandidate *unverifiedCandidate;
- (instancetype)init NS_UNAVAILABLE;
+ (instancetype)new NS_UNAVAILABLE;
@end

/// Native-only verified result. Never serialize this object to JavaScript or logs.
@interface FoundationSessionVerifiedAuthentication : NSObject
@property(nonatomic, copy, readonly) NSString *accountId;
@property(nonatomic, copy, readonly) NSString *accessToken;
@property(nonatomic, copy, readonly, nullable) NSString *refreshToken;
@property(nonatomic, readonly) uint64_t expiresAt;
- (instancetype)initWithAccountId:(NSString *)accountId
                      accessToken:(NSString *)accessToken
                     refreshToken:(nullable NSString *)refreshToken
                        expiresAt:(uint64_t)expiresAt NS_DESIGNATED_INITIALIZER;
- (instancetype)init NS_UNAVAILABLE;
+ (instancetype)new NS_UNAVAILABLE;
@end

typedef void (^FoundationSessionAuthenticationCompletion)(
    FoundationSessionVerifiedAuthentication *_Nullable value);
@protocol FoundationSessionAuthenticationProvider <NSObject>
/// Implementations must verify a real trusted authority, never simply accept JS claims.
/// nil rejects authentication. Duplicate and late callbacks are ignored by Session.
- (void)authenticateRequest:(FoundationSessionAuthenticationRequest *)request
                 completion:(FoundationSessionAuthenticationCompletion)completion;
@end
NS_ASSUME_NONNULL_END
