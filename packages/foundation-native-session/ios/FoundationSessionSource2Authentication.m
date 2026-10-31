#import "FoundationSessionSource2AuthenticationInternal.h"
#import <FoundationNativeStorage/FoundationResourceJsonV3.h>
#import <CommonCrypto/CommonDigest.h>
static NSString *const purpose = @"session-source2-authentication-v1";
static void require(BOOL value, NSString *code) {
  if (!value)
    @throw [NSException exceptionWithName:@"FoundationSessionSource2Authentication"
                                   reason:code
                                 userInfo:nil];
}
static NSString *hash(NSData *bytes) {
  unsigned char digest[CC_SHA256_DIGEST_LENGTH];
  CC_SHA256(bytes.bytes, (CC_LONG)bytes.length, digest);
  NSMutableString *result = [NSMutableString new];
  for (NSUInteger i = 0; i < sizeof(digest); i++)
    [result appendFormat:@"%02x", digest[i]];
  return result;
}
static NSString *digest(NSDictionary *value) {
  return hash(FoundationResourceJsonBytesV3(value, 1048576));
}
static NSDictionary *authentication(NSDictionary *value) {
  return @{@"accountId" : value[@"accountId"], @"credentials" : value[@"credentials"]};
}
NSString *FoundationSessionSource2Mode(NSDictionary *value) {
  if (value[@"accountId"] == NSNull.null && value[@"credentials"] == NSNull.null)
    return @"anonymous";
  require(value[@"accountId"] && value[@"accountId"] != NSNull.null && value[@"credentials"] &&
              value[@"credentials"] != NSNull.null,
          @"E_AUTHENTICATION_REJECTED");
  return @"authenticated";
}
static void markerShape(NSDictionary *marker) {
  FoundationResourceExactV3(marker, @[
    @"formatVersion", @"purpose", @"mode", @"originalCipherHash", @"normalizedCipherHash",
    @"authenticationDigest", @"fullFenceDigest"
  ]);
  require(FoundationResourceUIntV3(marker[@"formatVersion"], 1) == 1 &&
              [marker[@"purpose"] isEqual:purpose] &&
              [@[ @"anonymous", @"authenticated" ] containsObject:marker[@"mode"]],
          @"E_AUTHENTICATION_REJECTED");
  for (NSString *key in @[
         @"originalCipherHash", @"normalizedCipherHash", @"authenticationDigest", @"fullFenceDigest"
       ])
    require([marker[key] isKindOfClass:NSString.class] && [marker[key] length] == 64 &&
                [marker[key] rangeOfString:@"^[a-f0-9]{64}$" options:NSRegularExpressionSearch]
                        .location == 0,
            @"E_AUTHENTICATION_REJECTED");
}
@interface FoundationSessionSource2AuthenticationRequest ()
- (instancetype)initWithCapture:(FoundationSessionSource2Capture *)capture
                         source:(NSDictionary *)source;
- (BOOL)matches:(FoundationSessionVerifiedAuthentication *)value;
@end
@implementation FoundationSessionSource2AuthenticationRequest
- (instancetype)initWithCapture:(FoundationSessionSource2Capture *)capture
                         source:(NSDictionary *)source {
  NSDictionary *f = source[@"fence"], *c = source[@"credentials"];
  FoundationSessionVerifiedAuthentication *checked =
      [[FoundationSessionVerifiedAuthentication alloc]
          initWithAccountId:source[@"accountId"]
                accessToken:c[@"accessToken"]
               refreshToken:c[@"refreshToken"]
                  expiresAt:FoundationResourceUIntV3(c[@"expiresAt"], 1)];
  if ((self = [super init])) {
    _applicationId = [capture.applicationId copy];
    _installation = [f[@"installation"] copy];
    _environment = [f[@"environment"] copy];
    _bootId = [f[@"bootId"] copy];
    _realmId = [f[@"realmId"] copy];
    _generation = [f[@"generation"] unsignedLongLongValue];
    _revision = [f[@"revision"] unsignedLongLongValue];
    _sourceCipherSha256 = [capture.sourceCipherHash copy];
    _accountId = [checked.accountId copy];
    _accessToken = [checked.accessToken copy];
    _refreshToken = [checked.refreshToken copy];
    _expiresAt = checked.expiresAt;
  }
  return self;
}
- (BOOL)matches:(FoundationSessionVerifiedAuthentication *)value {
  return
      [value isKindOfClass:FoundationSessionVerifiedAuthentication.class] &&
      [self.accountId isEqual:value.accountId] && [self.accessToken isEqual:value.accessToken] &&
      self.expiresAt == value.expiresAt &&
      (self.refreshToken == value.refreshToken || [self.refreshToken isEqual:value.refreshToken]);
}
- (NSString *)description {
  return @"FoundationSessionSource2AuthenticationRequest(redacted)";
}
- (NSString *)debugDescription {
  return self.description;
}
@end
@interface FoundationSessionSource2Capture ()
@property(nonatomic, copy) NSDictionary *source;
- (void)live;
- (FoundationSessionSource2AuthenticationRequest *)request;
@end
@implementation FoundationSessionSource2Capture
+ (instancetype)captureApplicationId:(NSString *)app
                              cipher:(NSData *)cipher
                              source:(NSDictionary *)source {
  require([source[@"formatVersion"] isEqual:@2] && cipher.length > 0, @"E_AUTHENTICATION_REJECTED");
  FoundationResourceFenceFromJsonV3(source[@"fence"]);
  NSString *mode = FoundationSessionSource2Mode(source);
  require(source[@"pending"] == NSNull.null && source[@"refresh"] == NSNull.null &&
              [source[@"phase"] isEqual:mode],
          @"E_LIFECYCLE_NOT_READY");
  FoundationSessionSource2Capture *value = [FoundationSessionSource2Capture new];
  value->_applicationId = [app copy];
  value->_sourceCipherHash = hash(cipher);
  value->_mode = mode;
  value.source =
      FoundationResourceParseJsonV3(FoundationResourceJsonBytesV3(source, 2097152), 2097152);
  value->_authenticationDigest = digest(authentication(source));
  value->_fullFenceDigest = digest(source[@"fence"]);
  if ([mode isEqual:@"authenticated"]) {
    FoundationSessionSource2AuthenticationRequest *request = [value request];
    require(request.expiresAt == (uint64_t)FoundationResourceUIntV3(source[@"expiresAt"], 1),
            @"E_AUTHENTICATION_REJECTED");
  } else
    require(source[@"expiresAt"] == NSNull.null, @"E_AUTHENTICATION_REJECTED");
  return value;
}
- (FoundationSessionSource2AuthenticationRequest *)request {
  require([self.mode isEqual:@"authenticated"], @"E_AUTHENTICATION_REJECTED");
  return [[FoundationSessionSource2AuthenticationRequest alloc] initWithCapture:self
                                                                         source:self.source];
}
- (void)live {
  if ([self.mode isEqual:@"authenticated"])
    require([self.source[@"credentials"][@"expiresAt"] doubleValue] >
                NSDate.date.timeIntervalSince1970 * 1000,
            @"E_AUTHENTICATION_REJECTED");
}
- (NSString *)description {
  return @"Source2AuthenticationCapture(redacted)";
}
- (NSString *)debugDescription {
  return self.description;
}
@end
@interface FoundationSessionSource2Binding ()
@property(nonatomic, copy) NSDictionary *marker;
@property(nonatomic) NSTimeInterval deadline;
@end
@implementation FoundationSessionSource2Binding
- (NSDictionary *)markerForCandidate:(NSDictionary *)candidate sourceHash:(NSString *)sourceHash {
  require(self.deadline == 0 || NSProcessInfo.processInfo.systemUptime <= self.deadline,
          @"E_AUTHENTICATION_REJECTED");
  if ([FoundationSessionSource2Mode(candidate) isEqual:@"authenticated"])
    require([candidate[@"credentials"][@"expiresAt"] doubleValue] >
                NSDate.date.timeIntervalSince1970 * 1000,
            @"E_AUTHENTICATION_REJECTED");
  FoundationSessionSource2ValidateCandidate(self.marker, candidate, sourceHash);
  return self.marker;
}
- (NSString *)description {
  return @"Source2AuthenticationBinding(redacted)";
}
- (NSString *)debugDescription {
  return self.description;
}
@end
@interface FoundationSessionSource2Claim ()
@property(nonatomic, strong) FoundationSessionSource2Capture *original;
@property(nonatomic) NSTimeInterval deadline;
@property(nonatomic) BOOL used;
@end
@implementation FoundationSessionSource2Claim
- (FoundationSessionSource2Binding *)normalized:(FoundationSessionSource2Capture *)current {
  @synchronized(self) {
    require(!self.used && NSProcessInfo.processInfo.systemUptime <= self.deadline,
            @"E_AUTHENTICATION_REJECTED");
    self.used = YES;
  }
  require([self.original.applicationId isEqual:current.applicationId] &&
              [self.original.mode isEqual:current.mode] &&
              [self.original.authenticationDigest isEqual:current.authenticationDigest] &&
              [self.original.fullFenceDigest isEqual:current.fullFenceDigest],
          @"E_STALE_FENCE");
  [current live];
  FoundationSessionSource2Binding *binding = [FoundationSessionSource2Binding new];
  binding.deadline = self.deadline;
  binding.marker = @{
    @"formatVersion" : @1,
    @"purpose" : purpose,
    @"mode" : current.mode,
    @"originalCipherHash" : self.original.sourceCipherHash,
    @"normalizedCipherHash" : current.sourceCipherHash,
    @"authenticationDigest" : current.authenticationDigest,
    @"fullFenceDigest" : current.fullFenceDigest
  };
  return binding;
}
@end
@interface FoundationSessionSource2Approval ()
@property(nonatomic, strong) FoundationSessionSource2Capture *original;
@property(nonatomic) NSTimeInterval deadline;
@property(nonatomic) BOOL consumed;
@end
@implementation FoundationSessionSource2Approval
- (FoundationSessionSource2Claim *)claimCurrent:(FoundationSessionSource2Capture *)current {
  @synchronized(self) {
    require(!self.consumed && NSProcessInfo.processInfo.systemUptime <= self.deadline,
            @"E_AUTHENTICATION_REJECTED");
    self.consumed = YES;
  }
  require([self.original.applicationId isEqual:current.applicationId] &&
              [self.original.sourceCipherHash isEqual:current.sourceCipherHash] &&
              [self.original.authenticationDigest isEqual:current.authenticationDigest] &&
              [self.original.fullFenceDigest isEqual:current.fullFenceDigest] &&
              [self.original.mode isEqual:current.mode],
          @"E_STALE_FENCE");
  [current live];
  FoundationSessionSource2Claim *claim = [FoundationSessionSource2Claim new];
  claim.original = current;
  claim.deadline = self.deadline;
  return claim;
}
- (NSString *)description {
  return @"Source2AuthenticationApproval(redacted)";
}
- (NSString *)debugDescription {
  return self.description;
}
@end

dispatch_block_t
FoundationSessionSource2Authorize(id<FoundationSessionAuthenticationProvider> provider,
                                  FoundationSessionSource2Capture *capture,
                                  FoundationSessionSource2AuthenticationResult completion) {
  [capture live];
  NSTimeInterval deadline = NSProcessInfo.processInfo.systemUptime + 30;
  FoundationSessionSource2Approval * (^approval)(void) = ^{
    FoundationSessionSource2Approval *value = [FoundationSessionSource2Approval new];
    value.original = capture;
    value.deadline = deadline;
    return value;
  };
  if ([capture.mode isEqual:@"anonymous"]) {
    completion(approval(), nil);
    return ^{
    };
  }
  NSObject *scope = [NSObject new];
  __block BOOL terminal = NO;
  __block dispatch_source_t timer = nil;
  void (^settle)(FoundationSessionSource2Approval *, NSString *) =
      ^(FoundationSessionSource2Approval *value, NSString *code) {
        @synchronized(scope) {
          if (terminal)
            return;
          terminal = YES;
          if (timer) {
            dispatch_source_cancel(timer);
            dispatch_source_set_event_handler(timer, nil);
            timer = nil;
          }
        }
        completion(value, code);
      };
  dispatch_block_t cancel = ^{
    settle(nil, @"E_AUTHENTICATION_REJECTED");
  };
  if (![provider conformsToProtocol:@protocol(FoundationSessionSource2AuthenticationProvider)]) {
    settle(nil, @"E_AUTHENTICATION_PROVIDER_REQUIRED");
    return cancel;
  }
  FoundationSessionSource2AuthenticationRequest *request = [capture request];
  timer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0,
                                 dispatch_get_global_queue(QOS_CLASS_DEFAULT, 0));
  dispatch_source_set_timer(timer, dispatch_time(DISPATCH_TIME_NOW, 30 * NSEC_PER_SEC),
                            DISPATCH_TIME_FOREVER, 0);
  dispatch_source_set_event_handler(timer, cancel);
  dispatch_resume(timer);
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_DEFAULT, 0), ^{
    @try {
      [(id<FoundationSessionSource2AuthenticationProvider>)provider
          validateExistingSource:request
                      completion:^(FoundationSessionVerifiedAuthentication *value) {
                        @try {
                          require([request matches:value], @"E_AUTHENTICATION_REJECTED");
                          [capture live];
                          settle(approval(), nil);
                        } @catch (NSException *error) {
                          settle(nil, @"E_AUTHENTICATION_REJECTED");
                        }
                      }];
    } @catch (NSException *error) {
      settle(nil, @"E_AUTHENTICATION_REJECTED");
    }
  });
  return cancel;
}
void FoundationSessionSource2ValidateCandidate(NSDictionary *marker, NSDictionary *candidate,
                                               NSString *sourceHash) {
  if (!marker) {
    require([FoundationSessionSource2Mode(candidate) isEqual:@"anonymous"],
            @"E_AUTHENTICATION_PROVIDER_REQUIRED");
    return;
  }
  markerShape(marker);
  require([marker[@"normalizedCipherHash"] isEqual:sourceHash] &&
              [marker[@"mode"] isEqual:FoundationSessionSource2Mode(candidate)] &&
              [marker[@"authenticationDigest"] isEqual:digest(authentication(candidate))] &&
              [marker[@"fullFenceDigest"] isEqual:digest(candidate[@"fence"])],
          @"E_AUTHENTICATION_REJECTED");
}
FoundationSessionSource2Binding *FoundationSessionSource2AnonymousCandidate(NSDictionary *candidate,
                                                                            NSString *sourceHash) {
  require([FoundationSessionSource2Mode(candidate) isEqual:@"anonymous"],
          @"E_AUTHENTICATION_PROVIDER_REQUIRED");
  FoundationSessionSource2Binding *binding = [FoundationSessionSource2Binding new];
  binding.marker = @{
    @"formatVersion" : @1,
    @"purpose" : purpose,
    @"mode" : @"anonymous",
    @"originalCipherHash" : sourceHash,
    @"normalizedCipherHash" : sourceHash,
    @"authenticationDigest" : digest(authentication(candidate)),
    @"fullFenceDigest" : digest(candidate[@"fence"])
  };
  return binding;
}
void FoundationSessionSource2ValidateStable(NSDictionary *marker, NSDictionary *payload,
                                            NSString *sourceHash, BOOL initial) {
  if (!marker) {
    require([FoundationSessionSource2Mode(payload) isEqual:@"anonymous"],
            @"E_AUTHENTICATION_PROVIDER_REQUIRED");
    return;
  }
  markerShape(marker);
  require([marker[@"normalizedCipherHash"] isEqual:sourceHash], @"E_AUTHENTICATION_REJECTED");
  if (initial)
    FoundationSessionSource2ValidateCandidate(marker, payload, sourceHash);
}
