import type { WebViewSecurityPolicy, WebViewUrlValidationResult } from './types.ts';

const BLOCKED_SCHEMES = new Set(['javascript:', 'file:', 'data:', 'blob:', 'vbscript:', 'about:']);
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function normalizeHost(rawHost: string): string {
  const lower = rawHost.trim().toLowerCase();
  return lower.endsWith('.') ? lower.slice(0, -1) : lower;
}

export function matchesHostPattern(hostname: string, pattern: string): boolean {
  const normalizedHost = normalizeHost(hostname);
  const normalizedPattern = normalizeHost(pattern);

  if (!normalizedHost || !normalizedPattern) {
    return false;
  }

  if (normalizedPattern.startsWith('*.')) {
    const baseDomain = normalizedPattern.slice(2);
    if (!baseDomain || baseDomain.startsWith('.') || baseDomain.includes('*')) {
      return false;
    }
    return (
      normalizedHost.length > baseDomain.length + 1 &&
      normalizedHost.endsWith(`.${baseDomain}`)
    );
  }

  if (normalizedPattern.includes('*')) {
    return false;
  }

  return normalizedHost === normalizedPattern;
}

function matchesAnyHost(hostname: string, patterns: readonly string[] | undefined): boolean {
  if (!patterns || patterns.length === 0) {
    return false;
  }
  return patterns.some((pattern) => matchesHostPattern(hostname, pattern));
}

function blocked(message: string): WebViewUrlValidationResult {
  return {
    allowed: false,
    errorCode: 'E_WEBVIEW_URL_BLOCKED',
    errorMessage: message,
  };
}

export function validateNavigationUrl(
  rawUrl: string,
  policy: WebViewSecurityPolicy,
): WebViewUrlValidationResult {
  if (typeof rawUrl !== 'string') {
    return blocked('Navigation URL must be a non-empty string.');
  }

  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return blocked('Navigation URL cannot be empty.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return blocked(`Malformed navigation URL: ${trimmed}`);
  }

  const protocol = parsed.protocol.toLowerCase();
  if (BLOCKED_SCHEMES.has(protocol)) {
    return blocked(`Blocked dangerous URL scheme: ${protocol}`);
  }

  const hostname = normalizeHost(parsed.hostname);
  if (!hostname) {
    return blocked(`Navigation URL is missing a valid host: ${trimmed}`);
  }

  if (protocol === 'http:') {
    if (!(policy.allowLoopbackHttp === true && LOOPBACK_HOSTS.has(hostname))) {
      return blocked(`Non-HTTPS navigation URL is blocked: ${trimmed}`);
    }
  } else if (protocol !== 'https:') {
    return blocked(`Unsupported navigation URL scheme: ${protocol}`);
  }

  if (!matchesAnyHost(hostname, policy.allowedHosts)) {
    return blocked(`Navigation host is not in allowedHosts: ${hostname}`);
  }

  return {
    allowed: true,
    normalizedUrl: parsed.href,
    hostname,
  };
}

export function canInjectAuthHeader(rawUrl: string, policy: WebViewSecurityPolicy): boolean {
  const validation = validateNavigationUrl(rawUrl, policy);
  if (!validation.allowed || !validation.hostname) {
    return false;
  }
  return matchesAnyHost(validation.hostname, policy.authTrustedHosts);
}
