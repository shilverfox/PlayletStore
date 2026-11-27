import { webview } from '@kit.ArkWeb';

export interface WebViewSecurityPolicy {
  allowedHosts: string[];
  authTrustedHosts?: string[];
  allowLoopbackHttp?: boolean;
  allowedBridgeMethods: string[];
}

export interface UrlValidationResult {
  allowed: boolean;
  normalizedUrl?: string;
  hostname?: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface WebViewBridgeRequest {
  requestId: string;
  method: string;
  originUrl: string;
  params?: Record<string, Object>;
}

export interface WebViewBridgeResponse {
  requestId: string;
  ok: boolean;
  data?: Record<string, Object>;
  errorCode?: string;
  errorMessage?: string;
}

export interface ArkWebJavaScriptProxy {
  invoke(requestId: string, method: string, paramsJson?: string): string;
}

const BLOCKED_SCHEMES: string[] = ['javascript:', 'file:', 'data:', 'blob:', 'vbscript:', 'about:'];
const LOOPBACK_HOSTS: string[] = ['127.0.0.1', 'localhost', '::1'];

/**
 * HarmonyOS ArkWeb security guard enforcing URL allowlisting in Web.onLoadIntercept,
 * javaScriptProxy method allowlisting, strict auth origin isolation, and full cookie/storage
 * teardown on session revocation (alice -> bob).
 */
export class FoundationWebViewGuard {
  static readonly E_WEBVIEW_URL_BLOCKED: string = 'E_WEBVIEW_URL_BLOCKED';
  static readonly E_WEBVIEW_BRIDGE_METHOD_DENIED: string = 'E_WEBVIEW_BRIDGE_METHOD_DENIED';
  static readonly E_WEBVIEW_AUTH_ORIGIN_DENIED: string = 'E_WEBVIEW_AUTH_ORIGIN_DENIED';
  static readonly E_WEBVIEW_NO_AUTH_SESSION: string = 'E_WEBVIEW_NO_AUTH_SESSION';

  private readonly policy: WebViewSecurityPolicy;
  private readonly onSessionTeardown?: (previousEpoch: number, nextEpoch: number) => void;
  private sessionEpoch: number;
  private cachedAuthHeader: string | null = null;

  constructor(
    policy: WebViewSecurityPolicy,
    initialSessionEpoch: number = 1,
    onSessionTeardown?: (previousEpoch: number, nextEpoch: number) => void,
  ) {
    this.policy = policy;
    this.sessionEpoch = initialSessionEpoch;
    this.onSessionTeardown = onSessionTeardown;
  }

  getSessionEpoch(): number {
    return this.sessionEpoch;
  }

  getCachedAuthHeader(): string | null {
    return this.cachedAuthHeader;
  }

  setAuthHeader(authHeader: string | null): void {
    const trimmed = authHeader !== null ? authHeader.trim() : '';
    this.cachedAuthHeader = trimmed.length > 0 ? trimmed : null;
  }

  validateNavigationUrl(rawUrl: string): UrlValidationResult {
    const trimmed = rawUrl.trim();
    if (trimmed.length === 0) {
      return {
        allowed: false,
        errorCode: FoundationWebViewGuard.E_WEBVIEW_URL_BLOCKED,
        errorMessage: 'Navigation URL cannot be empty.',
      };
    }

    const lower = trimmed.toLowerCase();
    for (let i = 0; i < BLOCKED_SCHEMES.length; i++) {
      if (lower.startsWith(BLOCKED_SCHEMES[i])) {
        return {
          allowed: false,
          errorCode: FoundationWebViewGuard.E_WEBVIEW_URL_BLOCKED,
          errorMessage: `Blocked dangerous URL scheme: ${BLOCKED_SCHEMES[i]}`,
        };
      }
    }

    const schemeSep = trimmed.indexOf('://');
    if (schemeSep <= 0) {
      return {
        allowed: false,
        errorCode: FoundationWebViewGuard.E_WEBVIEW_URL_BLOCKED,
        errorMessage: `Malformed navigation URL: ${trimmed}`,
      };
    }

    const scheme = trimmed.substring(0, schemeSep).toLowerCase();
    const rest = trimmed.substring(schemeSep + 3);
    const authorityEnd = rest.search(/[/?#]/);
    const authority = authorityEnd >= 0 ? rest.substring(0, authorityEnd) : rest;
    const hostPort = authority.includes('@') ? authority.substring(authority.lastIndexOf('@') + 1) : authority;
    const host = (hostPort.includes(':') ? hostPort.substring(0, hostPort.indexOf(':')) : hostPort)
      .trim()
      .toLowerCase();

    if (host.length === 0) {
      return {
        allowed: false,
        errorCode: FoundationWebViewGuard.E_WEBVIEW_URL_BLOCKED,
        errorMessage: 'Navigation URL is missing a valid host.',
      };
    }

    if (scheme === 'http') {
      if (!(this.policy.allowLoopbackHttp === true && LOOPBACK_HOSTS.includes(host))) {
        return {
          allowed: false,
          errorCode: FoundationWebViewGuard.E_WEBVIEW_URL_BLOCKED,
          errorMessage: `Non-HTTPS navigation URL is blocked: ${trimmed}`,
        };
      }
    } else if (scheme !== 'https') {
      return {
        allowed: false,
        errorCode: FoundationWebViewGuard.E_WEBVIEW_URL_BLOCKED,
        errorMessage: `Unsupported navigation URL scheme: ${scheme}`,
      };
    }

    if (!this.matchesAnyHost(host, this.policy.allowedHosts)) {
      return {
        allowed: false,
        errorCode: FoundationWebViewGuard.E_WEBVIEW_URL_BLOCKED,
        errorMessage: `Navigation host is not in allowedHosts: ${host}`,
      };
    }

    return {
      allowed: true,
      normalizedUrl: trimmed,
      hostname: host,
    };
  }

  canInjectAuthHeader(rawUrl: string): boolean {
    const validation = this.validateNavigationUrl(rawUrl);
    if (!validation.allowed || !validation.hostname) {
      return false;
    }
    return this.matchesAnyHost(validation.hostname, this.policy.authTrustedHosts ?? []);
  }

  /**
   * ArkWeb Web.onLoadIntercept handler.
   * Returns true to intercept/block the navigation, false to allow it.
   */
  onLoadIntercept(url: string): boolean {
    return !this.validateNavigationUrl(url).allowed;
  }

  dispatchBridgeCall(request: WebViewBridgeRequest): WebViewBridgeResponse {
    const urlCheck = this.validateNavigationUrl(request.originUrl);
    if (!urlCheck.allowed) {
      return {
        requestId: request.requestId,
        ok: false,
        errorCode: FoundationWebViewGuard.E_WEBVIEW_URL_BLOCKED,
        errorMessage: urlCheck.errorMessage ?? 'Origin URL is blocked.',
      };
    }

    if (!this.policy.allowedBridgeMethods.includes(request.method)) {
      return {
        requestId: request.requestId,
        ok: false,
        errorCode: FoundationWebViewGuard.E_WEBVIEW_BRIDGE_METHOD_DENIED,
        errorMessage: `JSBridge method ${request.method} is not allowed.`,
      };
    }

    if (request.method === 'getAuthHeader') {
      if (!this.canInjectAuthHeader(request.originUrl)) {
        return {
          requestId: request.requestId,
          ok: false,
          errorCode: FoundationWebViewGuard.E_WEBVIEW_AUTH_ORIGIN_DENIED,
          errorMessage: `Origin ${request.originUrl} is not in authTrustedHosts.`,
        };
      }
      if (this.cachedAuthHeader === null) {
        return {
          requestId: request.requestId,
          ok: false,
          errorCode: FoundationWebViewGuard.E_WEBVIEW_NO_AUTH_SESSION,
          errorMessage: 'No active auth session is available for this WebView.',
        };
      }
      return {
        requestId: request.requestId,
        ok: true,
        data: {
          authorization: this.cachedAuthHeader,
          sessionEpoch: this.sessionEpoch,
        },
      };
    }

    return {
      requestId: request.requestId,
      ok: true,
      data: {
        method: request.method,
        sessionEpoch: this.sessionEpoch,
      },
    };
  }

  /**
   * Creates a javaScriptProxy object for ArkWeb Web({ ... }).javaScriptProxy(...).
   */
  createJavaScriptProxy(originUrlProvider: () => string): ArkWebJavaScriptProxy {
    return {
      invoke: (requestId: string, method: string, _paramsJson?: string): string => {
        const response = this.dispatchBridgeCall({
          requestId,
          method,
          originUrl: originUrlProvider(),
        });
        return JSON.stringify(response);
      },
    };
  }

  revokeSession(nextEpoch: number): void {
    const previousEpoch = this.sessionEpoch;
    this.cachedAuthHeader = null;
    this.sessionEpoch = nextEpoch;

    try {
      webview.WebCookieManager.clearAllCookiesSync();
    } catch {
      // Ignored outside HarmonyOS ArkWeb runtime.
    }

    try {
      webview.WebStorage.deleteAllData();
    } catch {
      // Ignored outside HarmonyOS ArkWeb runtime.
    }

    if (this.onSessionTeardown) {
      this.onSessionTeardown(previousEpoch, nextEpoch);
    }
  }

  private matchesAnyHost(hostname: string, patterns: string[]): boolean {
    for (let i = 0; i < patterns.length; i++) {
      if (this.matchesHostPattern(hostname, patterns[i])) {
        return true;
      }
    }
    return false;
  }

  private matchesHostPattern(hostname: string, pattern: string): boolean {
    const normalizedPattern = pattern.trim().toLowerCase();
    if (normalizedPattern.length === 0) {
      return false;
    }
    if (normalizedPattern.startsWith('*.')) {
      const baseDomain = normalizedPattern.substring(2);
      if (baseDomain.length === 0 || baseDomain.startsWith('.') || baseDomain.includes('*')) {
        return false;
      }
      return hostname.length > baseDomain.length + 1 && hostname.endsWith(`.${baseDomain}`);
    }
    if (normalizedPattern.includes('*')) {
      return false;
    }
    return hostname === normalizedPattern;
  }
}
