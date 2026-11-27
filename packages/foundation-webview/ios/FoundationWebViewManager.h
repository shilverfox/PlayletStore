#import <Foundation/Foundation.h>
#import <TargetConditionals.h>
#import <WebKit/WebKit.h>

#import "FoundationWebViewGuard.h"

#if TARGET_OS_IPHONE
#import <UIKit/UIKit.h>
typedef UIView FVWWebViewBaseView;
#else
#import <AppKit/AppKit.h>
typedef NSView FVWWebViewBaseView;
#endif

#if __has_include(<React/RCTViewManager.h>)
#import <React/RCTComponent.h>
#import <React/RCTViewManager.h>
typedef RCTViewManager FVWWebViewManagerBase;
typedef RCTDirectEventBlock FVWBridgeMessageBlock;
#else
typedef NSObject FVWWebViewManagerBase;
typedef void (^FVWBridgeMessageBlock)(NSDictionary *_Nullable body);
#endif

NS_ASSUME_NONNULL_BEGIN

/**
 * Native WKWebView container wrapping WKWebView + WKUserContentController + FVWWebViewGuard.
 *
 * Security & session isolation:
 * - Enforces allowedHosts + allowLoopbackHttp before loading any URL and in WKNavigationDelegate.
 * - Attaches Authorization header ONLY for authTrustedHosts.
 * - Injects H5 JS SDK via WKUserScript and receives bridge calls via WKScriptMessageHandler
 *   (`FoundationBridge`), forwarding to FVWWebViewGuard and React Native `onBridgeMessage`.
 * - Revokes cookies and WKWebsiteDataStore on sessionEpoch transitions.
 */
@interface FVWWebViewContainer : FVWWebViewBaseView

@property (nonatomic, copy, nullable) NSString *sourceUrl;
@property (nonatomic, copy) NSArray<NSString *> *allowedHosts;
@property (nonatomic, copy) NSArray<NSString *> *authTrustedHosts;
@property (nonatomic, assign) BOOL allowLoopbackHttp;
@property (nonatomic, copy) NSArray<NSString *> *allowedBridgeMethods;
@property (nonatomic, copy, nullable) NSString *authHeader;
@property (nonatomic, assign) NSInteger sessionEpoch;
@property (nonatomic, copy, nullable) NSString *injectedJavaScript;
@property (nonatomic, copy, nullable) FVWBridgeMessageBlock onBridgeMessage;

@property (nonatomic, strong, readonly) WKWebView *webView;
@property (nonatomic, strong, readonly) WKUserContentController *userContentController;
@property (nonatomic, strong, readonly) FVWWebViewGuard *guard;
@property (nonatomic, copy, readonly, nullable) NSURLRequest *lastLoadedRequest;
@property (nonatomic, copy, readonly, nullable) NSString *lastEvaluatedScript;

- (void)reloadPolicyAndLoadIfNeeded;
- (void)resolveBridgeResponseJson:(NSString *)responseJson;
- (nullable FVWWebViewBridgeResult *)handleIncomingBridgeJson:(NSString *)rawJson
                                                    originUrl:(NSString *)originUrl;

@end

/**
 * React Native ViewManager exporting `FoundationWebView` on iOS/macOS.
 */
@interface FVWWebViewManager : FVWWebViewManagerBase

+ (NSString *)moduleName;
- (FVWWebViewContainer *)view;

@end

NS_ASSUME_NONNULL_END
