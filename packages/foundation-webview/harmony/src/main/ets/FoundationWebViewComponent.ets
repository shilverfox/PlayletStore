import { webview } from '@kit.ArkWeb';
import {
  FoundationWebViewGuard,
  type WebViewBridgeResponse,
  type WebViewSecurityPolicy,
} from './FoundationWebViewGuard';

interface HarmonyBridgeProxy {
  postMessage(rawJson: string): void;
}

/**
 * HarmonyOS ArkTS native controlled WebView component (`FoundationWebViewComponent`).
 * Wraps ArkWeb `Web` with `FoundationWebViewGuard`:
 * - Enforces URL allowlisting in `onLoadIntercept`
 * - Exposes `__FoundationHarmonyBridge.postMessage` via `javaScriptProxy`
 * - Injects `FOUNDATION_BRIDGE_INJECTED_JS` on `onPageEnd`
 * - Resolves bridge responses back to H5 via `runJavaScript`
 * - Clears cookies & WebStorage on `sessionEpoch` changes
 */
@Component
export struct FoundationWebViewComponent {
  @Prop @Watch('onPolicyChange') sourceUrl: string = '';
  @Prop @Watch('onPolicyChange') allowedHosts: string[] = [];
  @Prop @Watch('onPolicyChange') authTrustedHosts: string[] = [];
  @Prop @Watch('onPolicyChange') allowLoopbackHttp: boolean = false;
  @Prop @Watch('onPolicyChange') allowedBridgeMethods: string[] = [];
  @Prop @Watch('onAuthHeaderChange') authHeader: string = '';
  @Prop @Watch('onSessionEpochChange') sessionEpoch: number = 1;
  @Prop injectedJavaScript: string = '';

  onBridgeMessage?: (rawJson: string) => void;

  private readonly webviewController: webview.WebviewController = new webview.WebviewController();
  private guard: FoundationWebViewGuard = new FoundationWebViewGuard({
    allowedHosts: [],
    authTrustedHosts: [],
    allowLoopbackHttp: false,
    allowedBridgeMethods: [],
  });
  private lastSessionEpoch: number = 1;
  private currentUrl: string = '';

  aboutToAppear(): void {
    this.lastSessionEpoch = this.sessionEpoch;
    this.rebuildGuard();
  }

  private buildPolicy(): WebViewSecurityPolicy {
    return {
      allowedHosts: this.allowedHosts,
      authTrustedHosts: this.authTrustedHosts,
      allowLoopbackHttp: this.allowLoopbackHttp,
      allowedBridgeMethods: this.allowedBridgeMethods,
    };
  }

  private rebuildGuard(): void {
    this.guard = new FoundationWebViewGuard(this.buildPolicy(), this.sessionEpoch);
    this.guard.setAuthHeader(this.authHeader.length > 0 ? this.authHeader : null);
  }

  private onPolicyChange(): void {
    this.rebuildGuard();
  }

  private onAuthHeaderChange(): void {
    this.guard.setAuthHeader(this.authHeader.length > 0 ? this.authHeader : null);
  }

  private onSessionEpochChange(): void {
    if (this.sessionEpoch !== this.lastSessionEpoch) {
      this.lastSessionEpoch = this.sessionEpoch;
      this.guard.revokeSession(this.sessionEpoch);
    }
  }

  private createBridgeProxy(): HarmonyBridgeProxy {
    return {
      postMessage: (rawJson: string): void => {
        if (this.onBridgeMessage) {
          this.onBridgeMessage(rawJson);
          return;
        }
        try {
          const parsed = JSON.parse(rawJson) as Record<string, Object>;
          const requestId = typeof parsed['requestId'] === 'string' ? (parsed['requestId'] as string) : '';
          const method = typeof parsed['method'] === 'string' ? (parsed['method'] as string) : '';
          const originUrl = this.currentUrl.length > 0 ? this.currentUrl : this.sourceUrl;
          const response: WebViewBridgeResponse = this.guard.dispatchBridgeCall({
            requestId,
            method,
            originUrl,
          });
          this.resolveBridgeResponse(JSON.stringify(response));
        } catch {
          // Ignore malformed bridge payloads.
        }
      },
    };
  }

  resolveBridgeResponse(responseJson: string): void {
    const safeJson = responseJson
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
    const script = `window.FoundationBridge && window.FoundationBridge.__resolve(${safeJson});`;
    try {
      void this.webviewController.runJavaScript(script);
    } catch {
      // Ignored if WebView controller is not attached.
    }
  }

  build() {
    Column() {
      if (this.guard.validateNavigationUrl(this.sourceUrl).allowed) {
        Web({
          src: this.sourceUrl,
          controller: this.webviewController,
        })
          .javaScriptAccess(true)
          .domStorageAccess(true)
          .fileAccess(false)
          .javaScriptProxy({
            object: this.createBridgeProxy(),
            name: '__FoundationHarmonyBridge',
            methodList: ['postMessage'],
            controller: this.webviewController,
          })
          .onLoadIntercept((event): boolean => {
            const targetUrl = event.data.getRequestUrl();
            const blocked = this.guard.onLoadIntercept(targetUrl);
            if (!blocked) {
              this.currentUrl = targetUrl;
            }
            return blocked;
          })
          .onPageEnd(() => {
            if (this.injectedJavaScript.length > 0) {
              try {
                void this.webviewController.runJavaScript(this.injectedJavaScript);
              } catch {
                // Ignored if page was already torn down.
              }
            }
          })
          .width('100%')
          .height('100%')
      } else {
        Column() {
          Text('E_WEBVIEW_URL_BLOCKED')
            .fontSize(14)
            .fontWeight(FontWeight.Bold)
        }
        .width('100%')
        .height('100%')
        .justifyContent(FlexAlign.Center)
        .alignItems(HorizontalAlign.Center)
      }
    }
    .width('100%')
    .height('100%')
  }
}
