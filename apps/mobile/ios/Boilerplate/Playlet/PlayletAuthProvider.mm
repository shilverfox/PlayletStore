#import "PlayletAuthProvider.h"
#import "FoundationSessionLiteHostRegistry.h"

static NSString *const kPlayletDefaultBaseURLString = @"http://127.0.0.1:18080";
static NSString *const kPlayletDefaultTestAccount = @"alice";
static NSString *const kPlayletDefaultTestPassword = @"playlet123";
static const NSTimeInterval kPlayletAuthRequestTimeoutSeconds = 15.0;

static NSURL *PlayletDefaultBaseURL(void) {
  NSURL *url = [NSURL URLWithString:kPlayletDefaultBaseURLString];
  NSCAssert(url != nil, @"Default PlayletStore base URL must be valid");
  return url;
}

static void PlayletResolveLoginCredentials(NSString *_Nullable accountIdHint,
                                           NSString *_Nonnull *_Nonnull outUsername,
                                           NSString *_Nonnull *_Nonnull outPassword) {
  NSCharacterSet *ws = [NSCharacterSet whitespaceAndNewlineCharacterSet];
  NSString *trimmed = [accountIdHint stringByTrimmingCharactersInSet:ws];
  if (trimmed.length == 0) {
    *outUsername = kPlayletDefaultTestAccount;
    *outPassword = kPlayletDefaultTestPassword;
    return;
  }

  NSRange colonRange = [trimmed rangeOfString:@":"];
  NSString *rawUser = trimmed;
  NSString *password = kPlayletDefaultTestPassword;
  if (colonRange.location != NSNotFound) {
    rawUser = [[trimmed substringToIndex:colonRange.location] stringByTrimmingCharactersInSet:ws];
    password = [trimmed substringFromIndex:colonRange.location + 1];
  }

  NSString *lowerUser = rawUser.lowercaseString;
  if ([lowerUser isEqualToString:@"u_alice"] || [lowerUser isEqualToString:@"alice"]) {
    *outUsername = @"alice";
  } else if ([lowerUser isEqualToString:@"u_bob"] || [lowerUser isEqualToString:@"bob"]) {
    *outUsername = @"bob";
  } else if (lowerUser.length > 0) {
    *outUsername = lowerUser;
  } else {
    *outUsername = kPlayletDefaultTestAccount;
  }
  *outPassword = password;
}

static NSError *PlayletMapHTTPError(NSInteger statusCode, NSData *_Nullable data) {
  NSString *serverCode = nil;
  NSString *serverMessage = nil;
  if (data.length > 0) {
    id parsed = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    if ([parsed isKindOfClass:NSDictionary.class]) {
      id errObj = ((NSDictionary *)parsed)[@"error"];
      if ([errObj isKindOfClass:NSDictionary.class]) {
        id codeObj = ((NSDictionary *)errObj)[@"code"];
        id msgObj = ((NSDictionary *)errObj)[@"message"];
        if ([codeObj isKindOfClass:NSString.class]) {
          serverCode = (NSString *)codeObj;
        }
        if ([msgObj isKindOfClass:NSString.class]) {
          serverMessage = (NSString *)msgObj;
        }
      }
    }
  }

  NSString *safeMessage =
      serverMessage.length > 0
          ? serverMessage
          : [NSString stringWithFormat:@"Authentication failed with HTTP %ld", (long)statusCode];

  if (statusCode == 401) {
    if ([serverCode isEqualToString:@"REFRESH_EXPIRED"] ||
        [serverCode isEqualToString:@"TOKEN_EXPIRED"]) {
      return FSLMakeError(FSLErrorAuthExpired, safeMessage);
    }
    return FSLMakeError(FSLErrorAuthRejected, safeMessage);
  }
  if (statusCode == 403 || statusCode == 400) {
    return FSLMakeError(FSLErrorAuthRejected, safeMessage);
  }
  return FSLMakeError(FSLErrorUnavailable, safeMessage);
}

static BOOL PlayletIsNumericNSNumber(id _Nullable value) {
  return [value isKindOfClass:NSNumber.class] &&
         CFGetTypeID((__bridge CFTypeRef)value) != CFBooleanGetTypeID();
}

@implementation PlayletAuthProvider {
  NSURLSession *_session;
  BOOL _ownsSession;
}

+ (void)registerWithHostRegistryWithBaseURL:(nullable NSURL *)baseURL
                              networkOrigin:(nullable NSString *)networkOrigin {
  NSURL *resolvedBaseURL = [baseURL copy] ?: PlayletDefaultBaseURL();
  [FoundationSessionLiteHostRegistry
      registerAuthenticationProviderFactory:^id<FSLAuthenticationProvider> _Nullable {
        return [[PlayletAuthProvider alloc] initWithBaseURL:resolvedBaseURL];
      }
                              networkOrigin:networkOrigin];
}

- (instancetype)init {
  return [self initWithBaseURL:PlayletDefaultBaseURL() session:nil];
}

- (instancetype)initWithBaseURL:(NSURL *)baseURL {
  return [self initWithBaseURL:baseURL session:nil];
}

- (instancetype)initWithBaseURL:(NSURL *)baseURL session:(nullable NSURLSession *)session {
  self = [super init];
  if (self != nil) {
    _baseURL = [baseURL copy];
    if (session != nil) {
      _session = session;
      _ownsSession = NO;
    } else {
      NSURLSessionConfiguration *config = [NSURLSessionConfiguration ephemeralSessionConfiguration];
      config.URLCache = nil;
      config.HTTPCookieStorage = nil;
      config.requestCachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
      config.timeoutIntervalForRequest = kPlayletAuthRequestTimeoutSeconds;
      config.timeoutIntervalForResource = kPlayletAuthRequestTimeoutSeconds;
      _session = [NSURLSession sessionWithConfiguration:config];
      _ownsSession = YES;
    }
  }
  return self;
}

- (void)dealloc {
  if (_ownsSession) {
    [_session invalidateAndCancel];
  }
}

- (NSString *)description {
  return [NSString stringWithFormat:@"PlayletAuthProvider(baseURL=%@)", _baseURL.absoluteString];
}

- (void)authenticateWithRequest:(FSLAuthenticationRequest *)request
                     completion:(void (^)(FSLAuthenticationResult *_Nullable result,
                                          NSError *_Nullable error))completion {
  if (request == nil) {
    completion(nil, FSLMakeError(FSLErrorProtocol, @"Missing authentication request"));
    return;
  }

  NSString *endpointPath = nil;
  NSDictionary<NSString *, id> *payload = nil;

  if ([request.intent isEqualToString:@"login"]) {
    NSString *username = nil;
    NSString *password = nil;
    PlayletResolveLoginCredentials(request.accountIdHint, &username, &password);
    endpointPath = @"/api/v1/auth/login";
    payload = @{
      @"username" : username,
      @"password" : password,
    };
  } else if ([request.intent isEqualToString:@"refresh"]) {
    NSString *refreshToken = request.credentials.refreshToken;
    if (refreshToken.length == 0) {
      completion(nil, FSLMakeError(FSLErrorAuthExpired, @"Missing refresh token"));
      return;
    }
    endpointPath = @"/api/v1/auth/refresh";
    payload = @{
      @"refreshToken" : refreshToken,
    };
  } else {
    completion(nil, FSLMakeError(FSLErrorProtocol, @"Unsupported authentication intent"));
    return;
  }

  NSURL *endpointURL = [NSURL URLWithString:endpointPath relativeToURL:_baseURL].absoluteURL;
  if (endpointURL == nil || endpointURL.scheme.length == 0 || endpointURL.host.length == 0) {
    completion(nil, FSLMakeError(FSLErrorProtocol, @"Invalid authentication endpoint URL"));
    return;
  }

  NSError *encodeError = nil;
  NSData *bodyData = [NSJSONSerialization dataWithJSONObject:payload options:0 error:&encodeError];
  if (bodyData == nil || encodeError != nil) {
    completion(nil, FSLMakeError(FSLErrorProtocol, @"Failed to serialize authentication request"));
    return;
  }

  NSMutableURLRequest *urlRequest = [NSMutableURLRequest requestWithURL:endpointURL];
  urlRequest.HTTPMethod = @"POST";
  urlRequest.HTTPBody = bodyData;
  urlRequest.timeoutInterval = kPlayletAuthRequestTimeoutSeconds;
  [urlRequest setValue:@"application/json; charset=utf-8" forHTTPHeaderField:@"Content-Type"];
  [urlRequest setValue:@"application/json" forHTTPHeaderField:@"Accept"];

  NSURLSessionDataTask *task = [_session
      dataTaskWithRequest:urlRequest
        completionHandler:^(NSData *_Nullable data, NSURLResponse *_Nullable response,
                            NSError *_Nullable taskError) {
          if (taskError != nil) {
            if ([taskError.domain isEqualToString:NSURLErrorDomain] &&
                taskError.code == NSURLErrorCancelled) {
              completion(nil, FSLMakeError(FSLErrorStale, @"Authentication request cancelled"));
            } else {
              completion(nil,
                         FSLMakeError(FSLErrorUnavailable, @"Authentication network unavailable"));
            }
            return;
          }

          NSHTTPURLResponse *http = [response isKindOfClass:NSHTTPURLResponse.class]
                                        ? (NSHTTPURLResponse *)response
                                        : nil;
          if (http == nil) {
            completion(nil, FSLMakeError(FSLErrorUnavailable, @"Invalid HTTP response"));
            return;
          }

          if (http.statusCode != 200) {
            completion(nil, PlayletMapHTTPError(http.statusCode, data));
            return;
          }

          if (data.length == 0) {
            completion(nil, FSLMakeError(FSLErrorProtocol, @"Empty authentication response"));
            return;
          }

          id parsed = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
          if (![parsed isKindOfClass:NSDictionary.class]) {
            completion(nil, FSLMakeError(FSLErrorProtocol, @"Malformed authentication JSON"));
            return;
          }

          NSDictionary *dict = (NSDictionary *)parsed;
          id accessTokenObj = dict[@"accessToken"];
          id refreshTokenObj = dict[@"refreshToken"];
          id expiresInObj = dict[@"expiresInSec"];
          id userObj = dict[@"user"];

          NSString *accessToken =
              [accessTokenObj isKindOfClass:NSString.class] ? (NSString *)accessTokenObj : nil;
          NSString *refreshToken =
              [refreshTokenObj isKindOfClass:NSString.class] ? (NSString *)refreshTokenObj : nil;
          int64_t expiresInSec =
              PlayletIsNumericNSNumber(expiresInObj) ? ((NSNumber *)expiresInObj).longLongValue : 0;

          NSString *accountId = nil;
          if ([userObj isKindOfClass:NSDictionary.class]) {
            NSDictionary *userDict = (NSDictionary *)userObj;
            id userIdObj = userDict[@"userId"];
            id usernameObj = userDict[@"username"];
            if ([userIdObj isKindOfClass:NSString.class] && ((NSString *)userIdObj).length > 0) {
              accountId = (NSString *)userIdObj;
            } else if ([usernameObj isKindOfClass:NSString.class] &&
                       ((NSString *)usernameObj).length > 0) {
              accountId = (NSString *)usernameObj;
            }
          }

          if (accessToken.length == 0 || refreshToken.length == 0 || accountId.length == 0 ||
              expiresInSec <= 0) {
            completion(nil, FSLMakeError(FSLErrorProtocol,
                                         @"Incomplete authentication response fields"));
            return;
          }

          int64_t expiresAt = FSLCurrentEpochMillis() + (expiresInSec * 1000LL);
          FSLCredentials *credentials =
              [[FSLCredentials alloc] initWithAccessToken:accessToken refreshToken:refreshToken];
          FSLAuthenticationResult *result =
              [[FSLAuthenticationResult alloc] initWithAccountId:accountId
                                                     credentials:credentials
                                                       expiresAt:expiresAt];
          completion(result, nil);
        }];
  [task resume];
}

@end
