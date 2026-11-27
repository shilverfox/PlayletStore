import type { WebViewBridgeResponse } from './types.ts';

/**
 * ES5-safe H5 injected JavaScript SDK defining `window.FoundationBridge`.
 *
 * Transport priority:
 * 1. Android `@JavascriptInterface`: `window.__FoundationWebViewNative.postMessage(json)`
 * 2. iOS `WKScriptMessageHandler`: `window.webkit.messageHandlers.FoundationBridge.postMessage(json)`
 * 3. HarmonyOS `javaScriptProxy`: `window.__FoundationHarmonyBridge.postMessage(json)`
 * 4. Generic fallback: `window.ReactNativeWebView.postMessage(json)`
 */
export const FOUNDATION_BRIDGE_INJECTED_JS: string = [
  '(function () {',
  '  if (typeof window === "undefined") { return; }',
  '  if (window.FoundationBridge && window.FoundationBridge.__initialized) { return; }',
  '  var seq = 0;',
  '  var TIMEOUT_MS = 15000;',
  '  var pending = {};',
  '  function postToNative(json) {',
  '    if (window.__FoundationWebViewNative && typeof window.__FoundationWebViewNative.postMessage === "function") {',
  '      window.__FoundationWebViewNative.postMessage(json);',
  '      return true;',
  '    }',
  '    if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.FoundationBridge && typeof window.webkit.messageHandlers.FoundationBridge.postMessage === "function") {',
  '      window.webkit.messageHandlers.FoundationBridge.postMessage(json);',
  '      return true;',
  '    }',
  '    if (window.__FoundationHarmonyBridge && typeof window.__FoundationHarmonyBridge.postMessage === "function") {',
  '      window.__FoundationHarmonyBridge.postMessage(json);',
  '      return true;',
  '    }',
  '    if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === "function") {',
  '      window.ReactNativeWebView.postMessage(json);',
  '      return true;',
  '    }',
  '    return false;',
  '  }',
  '  function makeBridgeError(code, message) {',
  '    var err = new Error(message || code || "Bridge call failed");',
  '    err.code = code || "E_WEBVIEW_HANDLER_ERROR";',
  '    err.errorCode = err.code;',
  '    return err;',
  '  }',
  '  window.FoundationBridge = {',
  '    __initialized: true,',
  '    invoke: function (method, params) {',
  '      return new Promise(function (resolve, reject) {',
  '        seq += 1;',
  '        var requestId = "fb_" + String(seq);',
  '        var originUrl = (window.location && typeof window.location.href === "string") ? window.location.href : "";',
  '        var payload;',
  '        try {',
  '          payload = JSON.stringify({',
  '            requestId: requestId,',
  '            method: method,',
  '            originUrl: originUrl,',
  '            params: params || {}',
  '          });',
  '        } catch (serializeErr) {',
  '          reject(makeBridgeError("E_WEBVIEW_SERIALIZE_ERROR", String(serializeErr)));',
  '          return;',
  '        }',
  '        var timer = setTimeout(function () {',
  '          if (pending[requestId]) {',
  '            delete pending[requestId];',
  '            reject(makeBridgeError("E_WEBVIEW_BRIDGE_TIMEOUT", "Bridge request timed out after 15000ms: " + String(method)));',
  '          }',
  '        }, TIMEOUT_MS);',
  '        pending[requestId] = { resolve: resolve, reject: reject, timer: timer };',
  '        try {',
  '          var posted = postToNative(payload);',
  '          if (!posted) {',
  '            clearTimeout(timer);',
  '            delete pending[requestId];',
  '            reject(makeBridgeError("E_WEBVIEW_BRIDGE_UNAVAILABLE", "No native WebView bridge transport is available."));',
  '          }',
  '        } catch (postErr) {',
  '          clearTimeout(timer);',
  '          delete pending[requestId];',
  '          reject(makeBridgeError("E_WEBVIEW_BRIDGE_POST_ERROR", String(postErr)));',
  '        }',
  '      });',
  '    },',
  '    __resolve: function (responseOrJson) {',
  '      var res = responseOrJson;',
  '      if (typeof responseOrJson === "string") {',
  '        try {',
  '          res = JSON.parse(responseOrJson);',
  '        } catch (_parseErr) {',
  '          return;',
  '        }',
  '      }',
  '      if (!res || typeof res.requestId !== "string") { return; }',
  '      var entry = pending[res.requestId];',
  '      if (!entry) { return; }',
  '      clearTimeout(entry.timer);',
  '      delete pending[res.requestId];',
  '      if (res.ok) {',
  '        entry.resolve(res.data);',
  '      } else {',
  '        entry.reject(makeBridgeError(res.errorCode, res.errorMessage));',
  '      }',
  '    }',
  '  };',
  '})();',
].join('\n');

/**
 * Generates a safely escaped JS snippet for native `evaluateJavascript` to resolve
 * an in-flight `window.FoundationBridge.invoke(...)` Promise.
 */
export function createBridgeResolveScript(response: WebViewBridgeResponse): string {
  const serialized = JSON.stringify(JSON.stringify(response))
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return `window.FoundationBridge && window.FoundationBridge.__resolve(${serialized});`;
}
