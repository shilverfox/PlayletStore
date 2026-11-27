import * as React from 'react';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  StyleSheet,
  Text,
  UIManager,
  View,
  findNodeHandle,
  requireNativeComponent,
  type HostComponent,
  type NativeSyntheticEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { ControlledWebViewBridge } from './bridge.ts';
import { FOUNDATION_BRIDGE_INJECTED_JS } from './injected-sdk.ts';
import { canInjectAuthHeader, validateNavigationUrl } from './security.ts';
import type {
  WebViewBridgeMethod,
  WebViewBridgeMethodHandler,
  WebViewBridgeRequest,
  WebViewBridgeResponse,
  WebViewSecurityPolicy,
} from './types.ts';

export type ControlledWebViewHandler = (
  params: Record<string, unknown>,
  req: WebViewBridgeRequest,
) => Promise<unknown> | unknown;

export interface ControlledWebViewProps {
  readonly url: string;
  readonly policy: WebViewSecurityPolicy;
  readonly authHeader?: string | null | undefined;
  readonly sessionEpoch: number;
  readonly handlers?: Partial<Record<WebViewBridgeMethod, ControlledWebViewHandler>> | undefined;
  readonly onDeepLink?: ((uri: string) => void) | undefined;
  readonly onClose?: (() => void) | undefined;
  readonly onBridgeEvent?:
    | ((req: WebViewBridgeRequest, res: WebViewBridgeResponse) => void)
    | undefined;
  readonly testID?: string | undefined;
  readonly style?: StyleProp<ViewStyle> | undefined;
}

interface NativeBridgeMessageEvent {
  readonly data?: string | undefined;
  readonly rawJson?: string | undefined;
}

interface NativeFoundationWebViewProps {
  readonly sourceUrl: string;
  readonly allowedHosts: readonly string[];
  readonly authTrustedHosts: readonly string[];
  readonly allowLoopbackHttp: boolean;
  readonly allowedBridgeMethods: readonly WebViewBridgeMethod[];
  readonly authHeader?: string | undefined;
  readonly sessionEpoch: number;
  readonly injectedJavaScript: string;
  readonly onBridgeMessage?:
    | ((event: NativeSyntheticEvent<NativeBridgeMessageEvent>) => void)
    | undefined;
  readonly style?: StyleProp<ViewStyle> | undefined;
  readonly testID?: string | undefined;
}

const NATIVE_VIEW_NAME = 'FoundationWebView';

let cachedNativeWebView: HostComponent<NativeFoundationWebViewProps> | null = null;

/**
 * Safely checks whether the native `FoundationWebView` ViewManager is registered
 * in the current React Native runtime (Android/iOS/HarmonyOS).
 * Returns `false` in Jest/Node environments without throwing.
 */
export function isNativeWebViewAvailable(): boolean {
  try {
    if (UIManager == null || typeof UIManager.getViewManagerConfig !== 'function') {
      return false;
    }
    return UIManager.getViewManagerConfig(NATIVE_VIEW_NAME) != null;
  } catch {
    return false;
  }
}

function getNativeWebViewComponent(): HostComponent<NativeFoundationWebViewProps> | null {
  if (!isNativeWebViewAvailable()) {
    return null;
  }
  if (cachedNativeWebView === null) {
    cachedNativeWebView =
      requireNativeComponent<NativeFoundationWebViewProps>(NATIVE_VIEW_NAME);
  }
  return cachedNativeWebView;
}

function parseBridgeRequest(
  event: NativeSyntheticEvent<NativeBridgeMessageEvent>,
  fallbackOriginUrl: string,
): WebViewBridgeRequest | null {
  const nativeEvent = event.nativeEvent;
  const raw =
    typeof nativeEvent?.data === 'string'
      ? nativeEvent.data
      : typeof nativeEvent?.rawJson === 'string'
        ? nativeEvent.rawJson
        : null;
  if (!raw) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    const requestId = typeof record.requestId === 'string' ? record.requestId : '';
    const method = typeof record.method === 'string' ? record.method : '';
    const originUrl =
      typeof record.originUrl === 'string' && record.originUrl.trim().length > 0
        ? record.originUrl
        : fallbackOriginUrl;
    const params =
      typeof record.params === 'object' && record.params !== null && !Array.isArray(record.params)
        ? (record.params as Record<string, unknown>)
        : {};
    if (!requestId || !method) {
      return null;
    }
    return { requestId, method, originUrl, params };
  } catch {
    return null;
  }
}

/**
 * Security-controlled React Native WebView component with URL allowlisting,
 * strict auth origin isolation, session-epoch teardown, and bidirectional JSBridge.
 */
export function ControlledWebView({
  url,
  policy,
  authHeader = null,
  sessionEpoch,
  handlers,
  onDeepLink,
  onClose,
  onBridgeEvent,
  testID,
  style,
}: ControlledWebViewProps): React.ReactElement {
  const nativeRef = useRef<React.ComponentRef<HostComponent<NativeFoundationWebViewProps>> | null>(
    null,
  );
  const handlersRef = useRef(handlers);
  const onDeepLinkRef = useRef(onDeepLink);
  const onCloseRef = useRef(onClose);
  const onBridgeEventRef = useRef(onBridgeEvent);
  const lastEpochRef = useRef<number>(sessionEpoch);

  handlersRef.current = handlers;
  onDeepLinkRef.current = onDeepLink;
  onCloseRef.current = onClose;
  onBridgeEventRef.current = onBridgeEvent;

  const urlValidation = useMemo(() => validateNavigationUrl(url, policy), [url, policy]);
  const authEligible = useMemo(() => canInjectAuthHeader(url, policy), [url, policy]);

  const bridge = useMemo(() => {
    const wrappedHandlers: Partial<Record<WebViewBridgeMethod, WebViewBridgeMethodHandler>> = {};
    const methods: readonly WebViewBridgeMethod[] = [
      'getAppInfo',
      'openDeepLink',
      'requestPermission',
      'getAuthHeader',
      'closeWebView',
      'trackEvent',
    ];

    for (const method of methods) {
      wrappedHandlers[method] = async (req, ctx) => {
        const custom = handlersRef.current?.[method];
        if (custom) {
          return await custom(req.params ?? {}, req);
        }
        if (method === 'openDeepLink') {
          const uri = typeof req.params?.uri === 'string' ? req.params.uri : '';
          if (uri) {
            onDeepLinkRef.current?.(uri);
          }
          return { accepted: Boolean(uri), uri: uri || null };
        }
        if (method === 'closeWebView') {
          onCloseRef.current?.();
          return { closed: true };
        }
        if (method === 'getAuthHeader') {
          return { authorization: ctx.authHeader, sessionEpoch: ctx.sessionEpoch };
        }
        if (method === 'getAppInfo') {
          return { platform: 'webview', sessionEpoch: ctx.sessionEpoch };
        }
        if (method === 'trackEvent') {
          return {
            tracked: true,
            event: typeof req.params?.event === 'string' ? req.params.event : null,
          };
        }
        return {
          granted: false,
          permission: typeof req.params?.permission === 'string' ? req.params.permission : null,
        };
      };
    }

    return new ControlledWebViewBridge({
      policy,
      initialSessionEpoch: sessionEpoch,
      initialAuthHeader: authHeader,
      handlers: wrappedHandlers,
    });
    // Recreate bridge when security policy changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [policy]);

  useEffect(() => {
    if (lastEpochRef.current !== sessionEpoch) {
      lastEpochRef.current = sessionEpoch;
      void bridge.revokeSession(sessionEpoch).then(() => {
        bridge.setAuthHeader(authHeader ?? null, sessionEpoch);
      });
      return;
    }
    bridge.setAuthHeader(authHeader ?? null, sessionEpoch);
  }, [bridge, authHeader, sessionEpoch]);

  const handleBridgeMessage = useCallback(
    (event: NativeSyntheticEvent<NativeBridgeMessageEvent>) => {
      const req = parseBridgeRequest(event, urlValidation.normalizedUrl ?? url);
      if (!req) {
        return;
      }
      void bridge.dispatch(req).then((res) => {
        onBridgeEventRef.current?.(req, res);
        try {
          const handle = findNodeHandle(nativeRef.current);
          if (handle != null && typeof UIManager.dispatchViewManagerCommand === 'function') {
            UIManager.dispatchViewManagerCommand(handle, 'resolveBridgeResponse', [
              JSON.stringify(res),
            ]);
          }
        } catch {
          // Ignore dispatch failures if view has already unmounted.
        }
      });
    },
    [bridge, url, urlValidation.normalizedUrl],
  );

  if (!urlValidation.allowed) {
    return (
      <View style={[styles.blockedContainer, style]} testID="controlled-webview-blocked">
        <Text style={styles.blockedCode}>E_WEBVIEW_URL_BLOCKED</Text>
        <Text style={styles.blockedMessage}>
          {urlValidation.errorMessage ?? 'Navigation URL is blocked by WebView security policy.'}
        </Text>
      </View>
    );
  }

  const normalizedUrl = urlValidation.normalizedUrl ?? url;
  const NativeWebView = getNativeWebViewComponent();

  if (NativeWebView === null) {
    return (
      <View
        style={[styles.fallbackContainer, style]}
        testID={testID ?? 'controlled-webview-fallback'}
      >
        <View testID="controlled-webview-fallback">
          <Text style={styles.fallbackTitle}>ControlledWebView</Text>
          <Text numberOfLines={2} style={styles.fallbackUrl}>
            {normalizedUrl}
          </Text>
        </View>
      </View>
    );
  }

  const forwardedAuthHeader =
    authEligible && typeof authHeader === 'string' && authHeader.trim().length > 0
      ? authHeader.trim()
      : undefined;

  return (
    <NativeWebView
      ref={nativeRef}
      allowLoopbackHttp={policy.allowLoopbackHttp === true}
      allowedBridgeMethods={policy.allowedBridgeMethods}
      allowedHosts={policy.allowedHosts}
      authHeader={forwardedAuthHeader}
      authTrustedHosts={policy.authTrustedHosts ?? []}
      injectedJavaScript={FOUNDATION_BRIDGE_INJECTED_JS}
      onBridgeMessage={handleBridgeMessage}
      sessionEpoch={sessionEpoch}
      sourceUrl={normalizedUrl}
      style={[styles.nativeWebView, style]}
      testID={testID}
    />
  );
}

const styles = StyleSheet.create({
  nativeWebView: {
    flex: 1,
    width: '100%',
  },
  blockedContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    backgroundColor: '#1F1215',
  },
  blockedCode: {
    color: '#FCA5A5',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 6,
  },
  blockedMessage: {
    color: '#F3F4F6',
    fontSize: 12,
    textAlign: 'center',
  },
  fallbackContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    backgroundColor: '#111827',
  },
  fallbackTitle: {
    color: '#F9FAFB',
    fontSize: 14,
    fontWeight: '600',
    marginBottom: 4,
    textAlign: 'center',
  },
  fallbackUrl: {
    color: '#9CA3AF',
    fontSize: 12,
    textAlign: 'center',
  },
});
