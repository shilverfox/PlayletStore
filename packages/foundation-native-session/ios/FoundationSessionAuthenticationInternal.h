#pragma once
#import "FoundationSessionAuthentication.h"
NS_ASSUME_NONNULL_BEGIN
// These constructors and orchestration are library-private. A request must be
// captured from authenticated native state; returned grants are rechecked under
// the same native fence and transition before the business WAL is committed.
FOUNDATION_EXPORT FoundationSessionAuthenticationRequest *
FoundationSessionAuthenticationRequestFromNativeState(NSString *appId, NSDictionary *state,
                                                      NSString *operationId, NSString *ticket,
                                                      NSString *intent,
                                                      NSString *_Nullable accountIdHint,
                                                      NSDictionary *_Nullable unverifiedCandidate);
typedef void (^FoundationSessionAuthenticationResult)(
    FoundationSessionVerifiedAuthentication *_Nullable, NSString *_Nullable);
FOUNDATION_EXPORT dispatch_block_t
FoundationSessionAuthenticate(id<FoundationSessionAuthenticationProvider> _Nullable provider,
                              FoundationSessionAuthenticationRequest *request,
                              FoundationSessionAuthenticationResult completion);

NS_ASSUME_NONNULL_END
