#import "FoundationWebViewGuard.h"

NSErrorDomain const FVWWebViewGuardErrorDomain =
    @"org.foundation.webview.FVWWebViewGuardErrorDomain";

static NSString *FVWNormalizeHost(NSString *_Nullable rawHost) {
  if (rawHost == nil) {
    return @"";
  }
  NSString *trimmed = [[rawHost stringByTrimmingCharactersInSet:
                                    [NSCharacterSet whitespaceAndNewlineCharacterSet]]
      lowercaseString];
  while ([trimmed hasSuffix:@"."]) {
    trimmed = [trimmed substringToIndex:trimmed.length - 1];
  }
  return trimmed;
}

static BOOL FVWMatchesHostPattern(NSString *hostname, NSString *pattern) {
  NSString *normalizedHost = FVWNormalizeHost(hostname);
  NSString *normalizedPattern = FVWNormalizeHost(pattern);
  if (normalizedHost.length == 0 || normalizedPattern.length == 0) {
    return NO;
  }

  if ([normalizedPattern hasPrefix:@"*."]) {
    NSString *baseDomain = [normalizedPattern substringFromIndex:2];
    if (baseDomain.length == 0 || [baseDomain hasPrefix:@"."] ||
        [baseDomain containsString:@"*"]) {
      return NO;
    }
    NSString *suffix = [@"." stringByAppendingString:baseDomain];
    return normalizedHost.length > suffix.length && [normalizedHost hasSuffix:suffix];
  }

  if ([normalizedPattern containsString:@"*"]) {
    return NO;
  }

  return [normalizedHost isEqualToString:normalizedPattern];
}

static BOOL FVWMatchesAnyHost(NSString *hostname, NSArray<NSString *> *patterns) {
  for (NSString *pattern in patterns) {
    if (FVWMatchesHostPattern(hostname, pattern)) {
      return YES;
    }
  }
  return NO;
}

static BOOL FVWIsLoopbackHost(NSString *hostname) {
  return [hostname isEqualToString:@"127.0.0.1"] || [hostname isEqualToString:@"localhost"] ||
         [hostname isEqualToString:@"::1"] || [hostname isEqualToString:@"[::1]"];
}

static BOOL FVWIsBlockedScheme(NSString *scheme) {
  return [scheme isEqualToString:@"javascript"] || [scheme isEqualToString:@"file"] ||
         [scheme isEqualToString:@"data"] || [scheme isEqualToString:@"blob"] ||
         [scheme isEqualToString:@"vbscript"] || [scheme isEqualToString:@"about"];
}

static NSError *FVWBlockedUrlError(NSString *message) {
  return [NSError errorWithDomain:FVWWebViewGuardErrorDomain
                             code:FVWWebViewErrorUrlBlocked
                         userInfo:@{
                           NSLocalizedDescriptionKey: message,
                           @"errorCode": @"E_WEBVIEW_URL_BLOCKED",
                         }];
}

@implementation FVWWebViewSecurityPolicy

- (instancetype)initWithAllowedHosts:(NSArray<NSString *> *)allowedHosts
                    authTrustedHosts:(nullable NSArray<NSString *> *)authTrustedHosts
                   allowLoopbackHttp:(BOOL)allowLoopbackHttp
                allowedBridgeMethods:(NSArray<NSString *> *)allowedBridgeMethods {
  self = [super init];
  if (self != nil) {
    _allowedHosts = [allowedHosts copy];
    _authTrustedHosts = authTrustedHosts != nil ? [authTrustedHosts copy] : @[];
    _allowLoopbackHttp = allowLoopbackHttp;
    _allowedBridgeMethods = [NSSet setWithArray:allowedBridgeMethods];
  }
  return self;
}

- (id)copyWithZone:(nullable NSZone *)zone {
  return [[[self class] allocWithZone:zone]
      initWithAllowedHosts:self.allowedHosts
          authTrustedHosts:self.authTrustedHosts
         allowLoopbackHttp:self.allowLoopbackHttp
      allowedBridgeMethods:self.allowedBridgeMethods.allObjects];
}

@end

@implementation FVWWebViewBridgeResult

- (instancetype)initWithRequestId:(NSString *)requestId
                               ok:(BOOL)ok
                             data:(nullable NSDictionary<NSString *, id> *)data
                        errorCode:(nullable NSString *)errorCode
                     errorMessage:(nullable NSString *)errorMessage {
  self = [super init];
  if (self != nil) {
    _requestId = [requestId copy];
    _ok = ok;
    _data = data != nil ? [data copy] : nil;
    _errorCode = errorCode != nil ? [errorCode copy] : nil;
    _errorMessage = errorMessage != nil ? [errorMessage copy] : nil;
  }
  return self;
}

@end

@interface FVWWebViewGuard ()

@property (nonatomic, readwrite) NSInteger sessionEpoch;
@property (nonatomic, copy, readwrite, nullable) NSString *cachedAuthHeader;
@property (nonatomic, readwrite) NSUInteger teardownCount;

@end

@implementation FVWWebViewGuard

- (instancetype)initWithPolicy:(FVWWebViewSecurityPolicy *)policy {
  return [self initWithPolicy:policy initialSessionEpoch:1];
}

- (instancetype)initWithPolicy:(FVWWebViewSecurityPolicy *)policy
           initialSessionEpoch:(NSInteger)initialSessionEpoch {
  self = [super init];
  if (self != nil) {
    _policy = [policy copy];
    _sessionEpoch = initialSessionEpoch;
    _cachedAuthHeader = nil;
    _teardownCount = 0;
    _websiteDataStore = nil;
  }
  return self;
}

- (void)setAuthHeader:(nullable NSString *)authHeader {
  @synchronized(self) {
    if (authHeader == nil) {
      self.cachedAuthHeader = nil;
      return;
    }
    NSString *trimmed = [authHeader stringByTrimmingCharactersInSet:
                                        [NSCharacterSet whitespaceAndNewlineCharacterSet]];
    self.cachedAuthHeader = trimmed.length > 0 ? trimmed : nil;
  }
}

- (BOOL)validateNavigationUrl:(nullable NSString *)rawUrl
                        error:(NSError * _Nullable * _Nullable)error {
  NSString *trimmed = rawUrl != nil
                          ? [rawUrl stringByTrimmingCharactersInSet:
                                        [NSCharacterSet whitespaceAndNewlineCharacterSet]]
                          : @"";
  if (trimmed.length == 0) {
    if (error != nil) {
      *error = FVWBlockedUrlError(@"Navigation URL cannot be empty.");
    }
    return NO;
  }

  NSURL *url = [NSURL URLWithString:trimmed];
  if (url == nil) {
    if (error != nil) {
      *error = FVWBlockedUrlError([NSString stringWithFormat:@"Malformed URL: %@", trimmed]);
    }
    return NO;
  }

  NSString *scheme = url.scheme.lowercaseString;
  if (scheme.length == 0 || FVWIsBlockedScheme(scheme)) {
    if (error != nil) {
      *error = FVWBlockedUrlError(
          [NSString stringWithFormat:@"Blocked dangerous URL scheme: %@", scheme ?: @"(none)"]);
    }
    return NO;
  }

  NSString *host = FVWNormalizeHost(url.host);
  if (host.length == 0) {
    if (error != nil) {
      *error = FVWBlockedUrlError(@"Navigation URL is missing a valid host.");
    }
    return NO;
  }

  if ([scheme isEqualToString:@"http"]) {
    if (!(self.policy.allowLoopbackHttp && FVWIsLoopbackHost(host))) {
      if (error != nil) {
        *error = FVWBlockedUrlError(
            [NSString stringWithFormat:@"Non-HTTPS navigation URL is blocked: %@", trimmed]);
      }
      return NO;
    }
  } else if (![scheme isEqualToString:@"https"]) {
    if (error != nil) {
      *error = FVWBlockedUrlError(
          [NSString stringWithFormat:@"Unsupported navigation URL scheme: %@", scheme]);
    }
    return NO;
  }

  if (!FVWMatchesAnyHost(host, self.policy.allowedHosts)) {
    if (error != nil) {
      *error = FVWBlockedUrlError(
          [NSString stringWithFormat:@"Navigation host is not in allowedHosts: %@", host]);
    }
    return NO;
  }

  return YES;
}

- (BOOL)canInjectAuthHeaderForUrl:(nullable NSString *)rawUrl {
  if (![self validateNavigationUrl:rawUrl error:nil]) {
    return NO;
  }
  NSString *trimmed = [rawUrl stringByTrimmingCharactersInSet:
                                  [NSCharacterSet whitespaceAndNewlineCharacterSet]];
  NSURL *url = [NSURL URLWithString:trimmed];
  NSString *host = FVWNormalizeHost(url.host);
  return FVWMatchesAnyHost(host, self.policy.authTrustedHosts);
}

- (FVWWebViewBridgeResult *)dispatchBridgeRequestId:(NSString *)requestId
                                             method:(NSString *)method
                                          originUrl:(NSString *)originUrl
                                             params:(nullable NSDictionary<NSString *, id> *)params {
  @synchronized(self) {
    (void)params;
    NSError *urlError = nil;
    if (![self validateNavigationUrl:originUrl error:&urlError]) {
      return [[FVWWebViewBridgeResult alloc]
          initWithRequestId:requestId
                         ok:NO
                       data:nil
                  errorCode:@"E_WEBVIEW_URL_BLOCKED"
               errorMessage:urlError.localizedDescription];
    }

    if (![self.policy.allowedBridgeMethods containsObject:method]) {
      return [[FVWWebViewBridgeResult alloc]
          initWithRequestId:requestId
                         ok:NO
                       data:nil
                  errorCode:@"E_WEBVIEW_BRIDGE_METHOD_DENIED"
               errorMessage:[NSString stringWithFormat:@"JSBridge method %@ is not allowed.",
                                                       method]];
    }

    if ([method isEqualToString:@"getAuthHeader"]) {
      if (![self canInjectAuthHeaderForUrl:originUrl]) {
        return [[FVWWebViewBridgeResult alloc]
            initWithRequestId:requestId
                           ok:NO
                         data:nil
                    errorCode:@"E_WEBVIEW_AUTH_ORIGIN_DENIED"
                 errorMessage:[NSString stringWithFormat:@"Origin %@ is not in authTrustedHosts.",
                                                         originUrl]];
      }
      if (self.cachedAuthHeader == nil) {
        return [[FVWWebViewBridgeResult alloc]
            initWithRequestId:requestId
                           ok:NO
                         data:nil
                    errorCode:@"E_WEBVIEW_NO_AUTH_SESSION"
                 errorMessage:@"No active auth session is available for this WebView."];
      }
      return [[FVWWebViewBridgeResult alloc]
          initWithRequestId:requestId
                         ok:YES
                       data:@{
                         @"authorization": self.cachedAuthHeader,
                         @"sessionEpoch": @(self.sessionEpoch),
                       }
                  errorCode:nil
               errorMessage:nil];
    }

    return [[FVWWebViewBridgeResult alloc]
        initWithRequestId:requestId
                       ok:YES
                     data:@{
                       @"method": method,
                       @"sessionEpoch": @(self.sessionEpoch),
                     }
                errorCode:nil
             errorMessage:nil];
  }
}

- (void)revokeSessionEpoch:(NSInteger)nextEpoch {
  void (^teardownBlock)(NSInteger, NSInteger) = nil;
  NSInteger previousEpoch = 0;
  WKWebsiteDataStore *dataStore = nil;

  @synchronized(self) {
    previousEpoch = self.sessionEpoch;
    self.cachedAuthHeader = nil;
    self.sessionEpoch = nextEpoch;
    self.teardownCount += 1;
    teardownBlock = [self.onSessionTeardown copy];
    dataStore = self.websiteDataStore;
  }

  NSHTTPCookieStorage *cookieStorage = [NSHTTPCookieStorage sharedHTTPCookieStorage];
  for (NSHTTPCookie *cookie in [cookieStorage.cookies copy]) {
    [cookieStorage deleteCookie:cookie];
  }

  if (dataStore != nil) {
    NSSet<NSString *> *dataTypes = [NSSet setWithArray:@[
      WKWebsiteDataTypeCookies,
      WKWebsiteDataTypeLocalStorage,
      WKWebsiteDataTypeSessionStorage,
      WKWebsiteDataTypeIndexedDBDatabases,
    ]];
    [dataStore removeDataOfTypes:dataTypes
                   modifiedSince:[NSDate distantPast]
               completionHandler:^{
               }];
  }

  if (teardownBlock != nil) {
    teardownBlock(previousEpoch, nextEpoch);
  }
}

#pragma mark - WKNavigationDelegate

- (void)webView:(WKWebView *)webView
    decidePolicyForNavigationAction:(WKNavigationAction *)navigationAction
                    decisionHandler:(void (^)(WKNavigationActionPolicy))decisionHandler {
  (void)webView;
  NSString *targetUrl = navigationAction.request.URL.absoluteString;
  BOOL allowed = [self validateNavigationUrl:targetUrl error:nil];
  decisionHandler(allowed ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}

#pragma mark - WKScriptMessageHandler

- (void)userContentController:(WKUserContentController *)userContentController
      didReceiveScriptMessage:(WKScriptMessage *)message {
  (void)userContentController;
  if (![message.body isKindOfClass:[NSDictionary class]]) {
    return;
  }
  NSDictionary *body = static_cast<NSDictionary *>(message.body);
  NSString *requestId = [body[@"requestId"] isKindOfClass:[NSString class]]
                            ? static_cast<NSString *>(body[@"requestId"])
                            : @"";
  NSString *method = [body[@"method"] isKindOfClass:[NSString class]]
                         ? static_cast<NSString *>(body[@"method"])
                         : @"";
  NSDictionary<NSString *, id> *params =
      [body[@"params"] isKindOfClass:[NSDictionary class]]
          ? static_cast<NSDictionary<NSString *, id> *>(body[@"params"])
          : nil;
  NSString *originUrl = message.frameInfo.request.URL.absoluteString ?: @"";

  FVWWebViewBridgeResult *result = [self dispatchBridgeRequestId:requestId
                                                          method:method
                                                       originUrl:originUrl
                                                          params:params];
  void (^resultCallback)(FVWWebViewBridgeResult *) = nil;
  @synchronized(self) {
    resultCallback = [self.onBridgeResult copy];
  }
  if (resultCallback != nil) {
    resultCallback(result);
  }
}

@end
