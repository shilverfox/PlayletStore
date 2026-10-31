#import "FoundationSessionAuthenticationInternal.h"

static void FSARequire(BOOL value) {
  if (!value)
    @throw [NSException exceptionWithName:@"FoundationSessionAuthentication"
                                   reason:@"E_INVALID_REQUEST"
                                 userInfo:nil];
}
static BOOL FSAId(NSString *value) {
  if (![value isKindOfClass:NSString.class])
    return NO;
  NSRange range = [value rangeOfString:@"^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$"
                               options:NSRegularExpressionSearch];
  return range.location == 0 && range.length == value.length;
}
static BOOL FSAInteger(id value) {
  if (![value isKindOfClass:NSNumber.class] ||
      CFGetTypeID((__bridge CFTypeRef)value) == CFBooleanGetTypeID())
    return NO;
  NSDecimalNumber *number = [NSDecimalNumber decimalNumberWithString:[value stringValue]];
  NSDecimalNumberHandler *integer =
      [NSDecimalNumberHandler decimalNumberHandlerWithRoundingMode:NSRoundDown
                                                             scale:0
                                                  raiseOnExactness:NO
                                                   raiseOnOverflow:NO
                                                  raiseOnUnderflow:NO
                                               raiseOnDivideByZero:NO];
  return ![number isEqual:NSDecimalNumber.notANumber] &&
         [number compare:NSDecimalNumber.zero] != NSOrderedAscending &&
         [number compare:[NSDecimalNumber decimalNumberWithString:@"9007199254740991"]] !=
             NSOrderedDescending &&
         [number compare:[number decimalNumberByRoundingAccordingToBehavior:integer]] ==
             NSOrderedSame;
}
static BOOL FSAToken(NSString *value) {
  if (![value isKindOfClass:NSString.class] || value.length < 1 || value.length > 16384)
    return NO;
  for (NSUInteger i = 0; i < value.length; i++)
    if ([value characterAtIndex:i] < 0x21 || [value characterAtIndex:i] > 0x7e)
      return NO;
  return YES;
}
@interface FoundationSessionUnverifiedAuthenticationCandidate ()
- (instancetype)initWithNativeCredentials:(NSDictionary *)credentials;
@end
@implementation FoundationSessionUnverifiedAuthenticationCandidate
- (instancetype)initWithNativeCredentials:(NSDictionary *)credentials {
  FSARequire([credentials isKindOfClass:NSDictionary.class]);
  NSSet *keys = [NSSet setWithArray:credentials.allKeys];
  NSMutableSet *expected =
      [NSMutableSet setWithArray:@[ @"accountId", @"accessToken", @"expiresAt" ]];
  if (credentials[@"refreshToken"])
    [expected addObject:@"refreshToken"];
  FSARequire([keys isEqual:expected] && FSAId(credentials[@"accountId"]) &&
             FSAToken(credentials[@"accessToken"]) && FSAInteger(credentials[@"expiresAt"]) &&
             [credentials[@"expiresAt"] unsignedLongLongValue] > 0 &&
             (!credentials[@"refreshToken"] || FSAToken(credentials[@"refreshToken"])));
  if ((self = [super init])) {
    _accountId = [credentials[@"accountId"] copy];
    _accessToken = [credentials[@"accessToken"] copy];
    _expiresAt = [credentials[@"expiresAt"] unsignedLongLongValue];
    _refreshToken = [credentials[@"refreshToken"] copy];
  }
  return self;
}
- (NSString *)description {
  return @"FoundationSessionUnverifiedAuthenticationCandidate(redacted)";
}
- (NSString *)debugDescription {
  return self.description;
}
@end
@interface FoundationSessionAuthenticationRequest ()
- (instancetype)initWithApplicationId:(NSString *)app
                                state:(NSDictionary *)state
                            operation:(NSString *)operation
                               ticket:(NSString *)ticket
                               intent:(NSString *)intent
                              account:(NSString *)account
                            candidate:(NSDictionary *)candidate;
@end
@implementation FoundationSessionAuthenticationRequest
- (instancetype)initWithApplicationId:(NSString *)app
                                state:(NSDictionary *)state
                            operation:(NSString *)operation
                               ticket:(NSString *)ticket
                               intent:(NSString *)intent
                              account:(NSString *)account
                            candidate:(NSDictionary *)candidate {
  if ((self = [super init])) {
    NSDictionary *fence = state[@"fence"];
    FSARequire(FSAId(app) && FSAId(operation) && FSAId(ticket) && FSAId(fence[@"installation"]) &&
               FSAId(fence[@"bootId"]) && FSAId(fence[@"realmId"]));
    FSARequire(
        [@[ @"development", @"staging", @"production" ] containsObject:fence[@"environment"]]);
    FSARequire([@[ @"restore", @"switch", @"refresh", @"logout", @"expire", @"revoke" ]
        containsObject:intent]);
    FSARequire(account == nil || FSAId(account));
    FSARequire(FSAInteger(fence[@"generation"]) && FSAInteger(fence[@"revision"]));
    _applicationId = [app copy];
    _installation = [fence[@"installation"] copy];
    _environment = [fence[@"environment"] copy];
    _bootId = [fence[@"bootId"] copy];
    _realmId = [fence[@"realmId"] copy];
    _generation = [fence[@"generation"] unsignedLongLongValue];
    _revision = [fence[@"revision"] unsignedLongLongValue];
    _unverifiedCandidate = candidate ? [[FoundationSessionUnverifiedAuthenticationCandidate alloc]
                                           initWithNativeCredentials:candidate]
                                     : nil;
    _operationId = [operation copy];
    _transitionTicket = [ticket copy];
    _intent = [intent copy];
    _accountIdHint = [account copy];
  }
  return self;
}
@end
@implementation FoundationSessionVerifiedAuthentication
- (instancetype)initWithAccountId:(NSString *)accountId
                      accessToken:(NSString *)accessToken
                     refreshToken:(NSString *)refreshToken
                        expiresAt:(uint64_t)expiresAt {
  FSARequire(FSAId(accountId) && FSAToken(accessToken) &&
             (!refreshToken || FSAToken(refreshToken)) && expiresAt > 0 &&
             expiresAt <= 9007199254740991ULL);
  if ((self = [super init])) {
    _accountId = [accountId copy];
    _accessToken = [accessToken copy];
    _refreshToken = [refreshToken copy];
    _expiresAt = expiresAt;
  }
  return self;
}
- (NSString *)description {
  return @"FoundationSessionVerifiedAuthentication(redacted)";
}
- (NSString *)debugDescription {
  return self.description;
}
@end
FoundationSessionAuthenticationRequest *FoundationSessionAuthenticationRequestFromNativeState(
    NSString *appId, NSDictionary *state, NSString *operationId, NSString *ticket, NSString *intent,
    NSString *accountIdHint, NSDictionary *unverifiedCandidate) {
  return [[FoundationSessionAuthenticationRequest alloc] initWithApplicationId:appId
                                                                         state:state
                                                                     operation:operationId
                                                                        ticket:ticket
                                                                        intent:intent
                                                                       account:accountIdHint
                                                                     candidate:unverifiedCandidate];
}
dispatch_block_t FoundationSessionAuthenticate(id<FoundationSessionAuthenticationProvider> provider,
                                               FoundationSessionAuthenticationRequest *request,
                                               FoundationSessionAuthenticationResult completion) {
  NSObject *scope = [NSObject new];
  __block BOOL terminal = NO;
  void (^settle)(FoundationSessionVerifiedAuthentication *, NSString *) =
      ^(FoundationSessionVerifiedAuthentication *value, NSString *code) {
        @synchronized(scope) {
          if (terminal)
            return;
          terminal = YES;
        }
        completion(value, code);
      };
  dispatch_block_t cancel = ^{
    settle(nil, @"E_AUTHENTICATION_CANCELLED");
  };
  if (!provider) {
    settle(nil, @"E_AUTHENTICATION_UNAVAILABLE");
    return cancel;
  }
  @try {
    [provider authenticateRequest:request
                       completion:^(FoundationSessionVerifiedAuthentication *value) {
                         if (![value isKindOfClass:FoundationSessionVerifiedAuthentication.class])
                           settle(nil, @"E_AUTHENTICATION_REJECTED");
                         else
                           settle(value, nil);
                       }];
  } @catch (NSException *exception) {
    // Never forward provider messages or causes; they can include credentials.
    settle(nil, @"E_AUTHENTICATION_REJECTED");
  }
  return cancel;
}
