import { canInjectAuthHeader, validateNavigationUrl } from './security.ts';
import type {
  ControlledWebViewBridgeOptions,
  WebViewBridgeMethod,
  WebViewBridgeMethodHandler,
  WebViewBridgeRequest,
  WebViewBridgeResponse,
  WebViewSecurityPolicy,
  WebViewSessionTeardownEvent,
  WebViewUrlValidationResult,
} from './types.ts';

function clonePolicy(policy: WebViewSecurityPolicy): WebViewSecurityPolicy {
  const cloned: WebViewSecurityPolicy = {
    allowedHosts: [...policy.allowedHosts],
    allowedBridgeMethods: [...policy.allowedBridgeMethods],
  };
  if (policy.authTrustedHosts !== undefined) {
    cloned.authTrustedHosts = [...policy.authTrustedHosts];
  }
  if (policy.allowLoopbackHttp !== undefined) {
    cloned.allowLoopbackHttp = policy.allowLoopbackHttp;
  }
  return cloned;
}

export class ControlledWebViewBridge {
  private readonly policy: WebViewSecurityPolicy;
  private readonly allowedMethods: Set<string>;
  private readonly handlers: Partial<Record<WebViewBridgeMethod, WebViewBridgeMethodHandler>>;
  private readonly appInfo: Record<string, unknown>;
  private readonly onTeardownSession:
    | ((event: WebViewSessionTeardownEvent) => void | Promise<void>)
    | undefined;

  private sessionEpoch: number;
  private cachedAuthHeader: string | null;

  constructor(options: ControlledWebViewBridgeOptions) {
    this.policy = clonePolicy(options.policy);
    this.allowedMethods = new Set<string>(this.policy.allowedBridgeMethods);
    this.handlers = options.handlers ? { ...options.handlers } : {};
    this.appInfo = options.appInfo ? { ...options.appInfo } : { platform: 'webview' };
    this.onTeardownSession = options.onTeardownSession;
    this.sessionEpoch = options.initialSessionEpoch ?? 1;
    this.cachedAuthHeader =
      options.initialAuthHeader && options.initialAuthHeader.trim().length > 0
        ? options.initialAuthHeader.trim()
        : null;
  }

  getPolicy(): WebViewSecurityPolicy {
    return clonePolicy(this.policy);
  }

  getSessionEpoch(): number {
    return this.sessionEpoch;
  }

  getCachedAuthHeader(): string | null {
    return this.cachedAuthHeader;
  }

  setAuthHeader(authHeader: string | null, expectedEpoch?: number): boolean {
    if (expectedEpoch !== undefined && expectedEpoch !== this.sessionEpoch) {
      return false;
    }
    if (authHeader === null) {
      this.cachedAuthHeader = null;
      return true;
    }
    const trimmed = authHeader.trim();
    this.cachedAuthHeader = trimmed.length > 0 ? trimmed : null;
    return true;
  }

  validateNavigation(rawUrl: string): WebViewUrlValidationResult {
    return validateNavigationUrl(rawUrl, this.policy);
  }

  canInjectAuth(rawUrl: string): boolean {
    return canInjectAuthHeader(rawUrl, this.policy);
  }

  async revokeSession(nextEpoch: number): Promise<WebViewSessionTeardownEvent> {
    const previousEpoch = this.sessionEpoch;
    this.cachedAuthHeader = null;
    this.sessionEpoch = nextEpoch;

    const event: WebViewSessionTeardownEvent = {
      previousEpoch,
      nextEpoch,
      clearedCookies: true,
      clearedStorage: true,
    };

    if (this.onTeardownSession) {
      await this.onTeardownSession(event);
    }

    return event;
  }

  async dispatch(request: WebViewBridgeRequest): Promise<WebViewBridgeResponse> {
    const urlCheck = validateNavigationUrl(request.originUrl, this.policy);
    if (!urlCheck.allowed) {
      return {
        requestId: request.requestId,
        ok: false,
        errorCode: 'E_WEBVIEW_URL_BLOCKED',
        errorMessage: urlCheck.errorMessage ?? 'Origin URL is blocked by WebView security policy.',
      };
    }

    if (!this.allowedMethods.has(request.method)) {
      return {
        requestId: request.requestId,
        ok: false,
        errorCode: 'E_WEBVIEW_BRIDGE_METHOD_DENIED',
        errorMessage: `JSBridge method "${request.method}" is not allowed by policy.`,
      };
    }

    const method = request.method as WebViewBridgeMethod;
    const authAllowed = canInjectAuthHeader(request.originUrl, this.policy);

    if (method === 'getAuthHeader') {
      if (!authAllowed) {
        return {
          requestId: request.requestId,
          ok: false,
          errorCode: 'E_WEBVIEW_AUTH_ORIGIN_DENIED',
          errorMessage: `Origin "${request.originUrl}" is not in authTrustedHosts.`,
        };
      }

      if (this.cachedAuthHeader === null && !this.handlers.getAuthHeader) {
        return {
          requestId: request.requestId,
          ok: false,
          errorCode: 'E_WEBVIEW_NO_AUTH_SESSION',
          errorMessage: 'No active auth session is available for this WebView.',
        };
      }
    }

    const customHandler = this.handlers[method];
    if (customHandler) {
      try {
        const data = await customHandler(request, {
          sessionEpoch: this.sessionEpoch,
          authHeader: authAllowed ? this.cachedAuthHeader : null,
        });
        return {
          requestId: request.requestId,
          ok: true,
          data,
        };
      } catch (error) {
        return {
          requestId: request.requestId,
          ok: false,
          errorCode: 'E_WEBVIEW_HANDLER_ERROR',
          errorMessage: error instanceof Error ? error.message : String(error),
        };
      }
    }

    return {
      requestId: request.requestId,
      ok: true,
      data: this.defaultMethodResult(method, request),
    };
  }

  private defaultMethodResult(
    method: WebViewBridgeMethod,
    request: WebViewBridgeRequest,
  ): Record<string, unknown> {
    switch (method) {
      case 'getAppInfo':
        return {
          ...this.appInfo,
          sessionEpoch: this.sessionEpoch,
        };
      case 'getAuthHeader':
        return {
          authorization: this.cachedAuthHeader,
          sessionEpoch: this.sessionEpoch,
        };
      case 'openDeepLink':
        return {
          accepted: true,
          uri: typeof request.params?.uri === 'string' ? request.params.uri : null,
        };
      case 'requestPermission':
        return {
          granted: false,
          permission:
            typeof request.params?.permission === 'string' ? request.params.permission : null,
        };
      case 'closeWebView':
        return {
          closed: true,
        };
      case 'trackEvent':
        return {
          tracked: true,
          event: typeof request.params?.event === 'string' ? request.params.event : null,
        };
    }
  }
}
