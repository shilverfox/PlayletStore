export type WebViewBridgeMethod =
  | 'getAppInfo'
  | 'openDeepLink'
  | 'requestPermission'
  | 'getAuthHeader'
  | 'closeWebView'
  | 'trackEvent';

export interface WebViewSecurityPolicy {
  allowedHosts: string[];
  authTrustedHosts?: string[];
  allowLoopbackHttp?: boolean;
  allowedBridgeMethods: WebViewBridgeMethod[];
}

export interface WebViewBridgeRequest {
  requestId: string;
  method: string;
  originUrl: string;
  params?: Record<string, unknown>;
}

export interface WebViewBridgeResponse {
  requestId: string;
  ok: boolean;
  data?: unknown;
  errorCode?: string;
  errorMessage?: string;
}

export type WebViewErrorCode =
  | 'E_WEBVIEW_URL_BLOCKED'
  | 'E_WEBVIEW_BRIDGE_METHOD_DENIED'
  | 'E_WEBVIEW_AUTH_ORIGIN_DENIED'
  | 'E_WEBVIEW_NO_AUTH_SESSION'
  | 'E_WEBVIEW_HANDLER_ERROR';

export interface WebViewUrlValidationResult {
  allowed: boolean;
  normalizedUrl?: string;
  hostname?: string;
  errorCode?: 'E_WEBVIEW_URL_BLOCKED';
  errorMessage?: string;
}

export interface WebViewBridgeHandlerContext {
  sessionEpoch: number;
  authHeader: string | null;
}

export type WebViewBridgeMethodHandler = (
  request: WebViewBridgeRequest,
  context: WebViewBridgeHandlerContext,
) => unknown | Promise<unknown>;

export interface WebViewSessionTeardownEvent {
  previousEpoch: number;
  nextEpoch: number;
  clearedCookies: boolean;
  clearedStorage: boolean;
}

export interface ControlledWebViewBridgeOptions {
  policy: WebViewSecurityPolicy;
  initialSessionEpoch?: number;
  initialAuthHeader?: string | null;
  appInfo?: Record<string, unknown>;
  handlers?: Partial<Record<WebViewBridgeMethod, WebViewBridgeMethodHandler>>;
  onTeardownSession?: (event: WebViewSessionTeardownEvent) => void | Promise<void>;
}
