#import "FoundationWebViewManager.h"

#if __has_include(<React/RCTUIManager.h>)
#import <React/RCTUIManager.h>
#endif

static NSString *const kFVWBridgeMessageHandlerName = @"FoundationBridge";

@interface FVWWeakScriptMessageHandler : NSObject <WKScriptMessageHandler>

@property (nonatomic, weak) id<WKScriptMessageHandler> target;

- (instancetype)initWithTarget:(id<WKScriptMessageHandler>)target;

@end

@implementation FVWWeakScriptMessageHandler

- (instancetype)initWithTarget:(id<WKScriptMessageHandler>)target {
  self = [super init];
  if (self != nil) {
    _target = target;
  }
  return self;
}

- (void)userContentController:(WKUserContentController *)userContentController
      didReceiveScriptMessage:(WKScriptMessage *)message {
  [self.target userContentController:userContentController didReceiveScriptMessage:message];
}

@end

@interface FVWWebViewContainer () <WKScriptMessageHandler>

@property (nonatomic, strong, readwrite) WKWebView *webView;
@property (nonatomic, strong, readwrite) WKUserContentController *userContentController;
@property (nonatomic, strong, readwrite) FVWWebViewGuard *guard;
@property (nonatomic, copy, readwrite, nullable) NSURLRequest *lastLoadedRequest;
@property (nonatomic, copy, readwrite, nullable) NSString *lastEvaluatedScript;
@property (nonatomic, assign) BOOL hasSessionEpoch;
@property (nonatomic, copy, nullable) NSString *loadedSourceUrl;

@end

@implementation FVWWebViewContainer

- (instancetype)initWithFrame:(CGRect)frame {
  self = [super initWithFrame:frame];
  if (self != nil) {
    _allowedHosts = @[];
    _authTrustedHosts = @[];
    _allowLoopbackHttp = NO;
    _allowedBridgeMethods = @[];
    _sessionEpoch = 1;
    _hasSessionEpoch = NO;

    _userContentController = [[WKUserContentController alloc] init];
    FVWWeakScriptMessageHandler *proxy =
        [[FVWWeakScriptMessageHandler alloc] initWithTarget:self];
    [_userContentController addScriptMessageHandler:proxy name:kFVWBridgeMessageHandlerName];

    WKWebViewConfiguration *config = [[WKWebViewConfiguration alloc] init];
    config.userContentController = _userContentController;

    _webView = [[WKWebView alloc] initWithFrame:self.bounds configuration:config];
    [self rebuildGuardWithEpoch:_sessionEpoch];
    _webView.navigationDelegate = _guard;

#if TARGET_OS_IPHONE
    _webView.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
#else
    _webView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
#endif
    [self addSubview:_webView];
  }
  return self;
}

- (void)dealloc {
  [_userContentController removeScriptMessageHandlerForName:kFVWBridgeMessageHandlerName];
  _webView.navigationDelegate = nil;
}

#if TARGET_OS_IPHONE
- (void)layoutSubviews {
  [super layoutSubviews];
  self.webView.frame = self.bounds;
}
#else
- (void)layout {
  [super layout];
  self.webView.frame = self.bounds;
}
#endif

- (void)rebuildGuardWithEpoch:(NSInteger)epoch {
  FVWWebViewSecurityPolicy *policy =
      [[FVWWebViewSecurityPolicy alloc] initWithAllowedHosts:self.allowedHosts
                                            authTrustedHosts:self.authTrustedHosts
                                           allowLoopbackHttp:self.allowLoopbackHttp
                                        allowedBridgeMethods:self.allowedBridgeMethods];
  FVWWebViewGuard *newGuard = [[FVWWebViewGuard alloc] initWithPolicy:policy
                                                  initialSessionEpoch:epoch];
  newGuard.websiteDataStore = self.webView.configuration.websiteDataStore;
  if (self.authHeader != nil) {
    [newGuard setAuthHeader:self.authHeader];
  }
  self.guard = newGuard;
  self.webView.navigationDelegate = newGuard;
}

- (void)setAllowedHosts:(NSArray<NSString *> *)allowedHosts {
  _allowedHosts = allowedHosts != nil ? [allowedHosts copy] : @[];
  [self rebuildGuardWithEpoch:self.sessionEpoch];
  [self reloadPolicyAndLoadIfNeeded];
}

- (void)setAuthTrustedHosts:(NSArray<NSString *> *)authTrustedHosts {
  _authTrustedHosts = authTrustedHosts != nil ? [authTrustedHosts copy] : @[];
  [self rebuildGuardWithEpoch:self.sessionEpoch];
  [self reloadPolicyAndLoadIfNeeded];
}

- (void)setAllowLoopbackHttp:(BOOL)allowLoopbackHttp {
  _allowLoopbackHttp = allowLoopbackHttp;
  [self rebuildGuardWithEpoch:self.sessionEpoch];
  [self reloadPolicyAndLoadIfNeeded];
}

- (void)setAllowedBridgeMethods:(NSArray<NSString *> *)allowedBridgeMethods {
  _allowedBridgeMethods = allowedBridgeMethods != nil ? [allowedBridgeMethods copy] : @[];
  [self rebuildGuardWithEpoch:self.sessionEpoch];
}

- (void)setAuthHeader:(nullable NSString *)authHeader {
  NSString *trimmed =
      [authHeader stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  _authHeader = trimmed.length > 0 ? [trimmed copy] : nil;
  [self.guard setAuthHeader:_authHeader];
}

- (void)setSessionEpoch:(NSInteger)sessionEpoch {
  if (_hasSessionEpoch && _sessionEpoch != sessionEpoch) {
    _authHeader = nil;
    _loadedSourceUrl = nil;
    self.lastLoadedRequest = nil;
    [self.webView stopLoading];
    [self.guard revokeSessionEpoch:sessionEpoch];
  }
  _sessionEpoch = sessionEpoch;
  _hasSessionEpoch = YES;
}

- (void)setInjectedJavaScript:(nullable NSString *)injectedJavaScript {
  _injectedJavaScript = [injectedJavaScript copy];
  [self.userContentController removeAllUserScripts];
  if (_injectedJavaScript.length > 0) {
    WKUserScript *script =
        [[WKUserScript alloc] initWithSource:_injectedJavaScript
                               injectionTime:WKUserScriptInjectionTimeAtDocumentEnd
                            forMainFrameOnly:NO];
    [self.userContentController addUserScript:script];
  }
}

- (void)setSourceUrl:(nullable NSString *)sourceUrl {
  NSString *trimmed =
      [sourceUrl stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  _sourceUrl = trimmed.length > 0 ? [trimmed copy] : nil;
  [self reloadPolicyAndLoadIfNeeded];
}

- (void)reloadPolicyAndLoadIfNeeded {
  if (self.sourceUrl.length == 0) {
    return;
  }
  if (![self.guard validateNavigationUrl:self.sourceUrl error:nil]) {
    return;
  }
  if (self.loadedSourceUrl != nil && [self.loadedSourceUrl isEqualToString:self.sourceUrl]) {
    return;
  }
  NSURL *url = [NSURL URLWithString:self.sourceUrl];
  if (url == nil) {
    return;
  }

  NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url];
  if (self.authHeader.length > 0 && [self.guard canInjectAuthHeaderForUrl:self.sourceUrl]) {
    [request setValue:self.authHeader forHTTPHeaderField:@"Authorization"];
  }
  self.loadedSourceUrl = self.sourceUrl;
  self.lastLoadedRequest = [request copy];
  [self.webView loadRequest:request];
}

- (void)resolveBridgeResponseJson:(NSString *)responseJson {
  if (responseJson.length == 0) {
    return;
  }
  NSString *safeJson = [[responseJson stringByReplacingOccurrencesOfString:@"\u2028"
                                                                withString:@"\\u2028"]
      stringByReplacingOccurrencesOfString:@"\u2029"
                                withString:@"\\u2029"];
  NSString *script = [NSString
      stringWithFormat:@"window.FoundationBridge && window.FoundationBridge.__resolve(%@);",
                       safeJson];
  self.lastEvaluatedScript = script;
  if ([NSThread isMainThread]) {
    [self.webView evaluateJavaScript:script completionHandler:nil];
  } else {
    dispatch_async(dispatch_get_main_queue(), ^{
      [self.webView evaluateJavaScript:script completionHandler:nil];
    });
  }
}

- (nullable FVWWebViewBridgeResult *)handleIncomingBridgeJson:(NSString *)rawJson
                                                    originUrl:(NSString *)originUrl {
  if (rawJson.length == 0) {
    return nil;
  }

  if (self.onBridgeMessage != nil) {
    self.onBridgeMessage(@{@"data": rawJson});
  }

  NSData *jsonData = [rawJson dataUsingEncoding:NSUTF8StringEncoding];
  if (jsonData == nil) {
    return nil;
  }
  id parsed = [NSJSONSerialization JSONObjectWithData:jsonData options:0 error:nil];
  if (![parsed isKindOfClass:[NSDictionary class]]) {
    return nil;
  }
  NSDictionary *dict = static_cast<NSDictionary *>(parsed);
  NSString *requestId = [dict[@"requestId"] isKindOfClass:[NSString class]]
                            ? static_cast<NSString *>(dict[@"requestId"])
                            : @"";
  NSString *method = [dict[@"method"] isKindOfClass:[NSString class]]
                         ? static_cast<NSString *>(dict[@"method"])
                         : @"";
  NSString *effectiveOrigin = originUrl.length > 0
                                  ? originUrl
                                  : ([dict[@"originUrl"] isKindOfClass:[NSString class]]
                                         ? static_cast<NSString *>(dict[@"originUrl"])
                                         : @"");
  NSDictionary<NSString *, id> *params =
      [dict[@"params"] isKindOfClass:[NSDictionary class]]
          ? static_cast<NSDictionary<NSString *, id> *>(dict[@"params"])
          : nil;

  return [self.guard dispatchBridgeRequestId:requestId
                                      method:method
                                   originUrl:effectiveOrigin
                                      params:params];
}

#pragma mark - WKScriptMessageHandler

- (void)userContentController:(WKUserContentController *)userContentController
      didReceiveScriptMessage:(WKScriptMessage *)message {
  (void)userContentController;
  NSString *originUrl = message.frameInfo.request.URL.absoluteString ?: @"";

  if ([message.body isKindOfClass:[NSString class]]) {
    [self handleIncomingBridgeJson:static_cast<NSString *>(message.body) originUrl:originUrl];
    return;
  }

  if ([message.body isKindOfClass:[NSDictionary class]]) {
    NSData *data = [NSJSONSerialization dataWithJSONObject:message.body options:0 error:nil];
    if (data != nil) {
      NSString *rawJson = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
      if (rawJson != nil) {
        [self handleIncomingBridgeJson:rawJson originUrl:originUrl];
      }
    }
  }
}

@end

@implementation FVWWebViewManager

#if __has_include(<React/RCTViewManager.h>)
RCT_EXPORT_MODULE(FoundationWebView)
RCT_EXPORT_VIEW_PROPERTY(sourceUrl, NSString)
RCT_EXPORT_VIEW_PROPERTY(allowedHosts, NSArray)
RCT_EXPORT_VIEW_PROPERTY(authTrustedHosts, NSArray)
RCT_EXPORT_VIEW_PROPERTY(allowLoopbackHttp, BOOL)
RCT_EXPORT_VIEW_PROPERTY(allowedBridgeMethods, NSArray)
RCT_EXPORT_VIEW_PROPERTY(authHeader, NSString)
RCT_EXPORT_VIEW_PROPERTY(sessionEpoch, NSInteger)
RCT_EXPORT_VIEW_PROPERTY(injectedJavaScript, NSString)
RCT_EXPORT_VIEW_PROPERTY(onBridgeMessage, RCTDirectEventBlock)

RCT_EXPORT_METHOD(resolveBridgeResponse:(nonnull NSNumber *)reactTag
                          responseJson:(nonnull NSString *)responseJson) {
  [self.bridge.uiManager
      addUIBlock:^(__unused RCTUIManager *uiManager,
                   NSDictionary<NSNumber *, FVWWebViewBaseView *> *viewRegistry) {
        FVWWebViewBaseView *view = viewRegistry[reactTag];
        if ([view isKindOfClass:[FVWWebViewContainer class]]) {
          [static_cast<FVWWebViewContainer *>(view) resolveBridgeResponseJson:responseJson];
        }
      }];
}
#endif

+ (NSString *)moduleName {
  return @"FoundationWebView";
}

- (FVWWebViewContainer *)view {
  return [[FVWWebViewContainer alloc] initWithFrame:CGRectZero];
}

@end
