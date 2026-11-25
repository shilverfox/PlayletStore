import http from '@ohos.net.http';
import {
  LiteAuthenticationProvider,
  LiteAuthenticationRequest,
  LiteAuthenticationResult
} from '@foundation/native-session';

export const DEFAULT_PLAYLET_BASE_URL = 'http://127.0.0.1:18080';
const DEFAULT_PLAYLET_PASSWORD = 'playlet123';
const DEFAULT_TIMEOUT_MS = 10000;

export interface PlayletHttpResponse {
  readonly statusCode: number;
  readonly body: string;
}

export interface PlayletHttpTransport {
  postJson(url: string, body: string): Promise<PlayletHttpResponse>;
}

export interface PlayletAuthProviderOptions {
  readonly baseUrl?: string;
  readonly transport?: PlayletHttpTransport;
  readonly defaultPassword?: string;
  readonly passwords?: Record<string, string>;
  readonly now?: () => number;
}

class OhosPlayletHttpTransport implements PlayletHttpTransport {
  async postJson(url: string, body: string): Promise<PlayletHttpResponse> {
    const client = http.createHttp();
    try {
      const response = await client.request(url, {
        method: http.RequestMethod.POST,
        header: {
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        extraData: body,
        expectDataType: http.HttpDataType.STRING,
        connectTimeout: DEFAULT_TIMEOUT_MS,
        readTimeout: DEFAULT_TIMEOUT_MS
      });
      const text = typeof response.result === 'string'
        ? response.result
        : (response.result !== null && response.result !== undefined ? String(response.result) : '');
      return {
        statusCode: response.responseCode,
        body: text
      };
    } finally {
      client.destroy();
    }
  }
}

function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return DEFAULT_PLAYLET_BASE_URL;
  }
  return trimmed.replace(/\/+$/, '');
}

function resolveUsername(accountIdHint: string | null): string {
  if (accountIdHint === null) {
    return 'alice';
  }
  const normalized = accountIdHint.trim();
  if (normalized.length === 0) {
    return 'alice';
  }
  if (normalized === 'u_alice' || normalized === 'alice') {
    return 'alice';
  }
  if (normalized === 'u_bob' || normalized === 'bob') {
    return 'bob';
  }
  return normalized;
}

function parseAuthResponse(body: string, nowMs: number): LiteAuthenticationResult | null {
  if (body.length === 0) {
    return null;
  }
  let parsed: Object | null = null;
  try {
    parsed = JSON.parse(body) as Object | null;
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const obj = parsed as Record<string, Object | null>;
  const accessToken = obj['accessToken'];
  const refreshToken = obj['refreshToken'];
  const expiresInSec = obj['expiresInSec'];
  const userRaw = obj['user'];

  if (
    typeof accessToken !== 'string' ||
    accessToken.length === 0 ||
    typeof refreshToken !== 'string' ||
    refreshToken.length === 0 ||
    typeof expiresInSec !== 'number' ||
    !Number.isFinite(expiresInSec) ||
    expiresInSec <= 0
  ) {
    return null;
  }

  let accountId: string | null = null;
  if (userRaw !== null && typeof userRaw === 'object' && !Array.isArray(userRaw)) {
    const userObj = userRaw as Record<string, Object | null>;
    const userId = userObj['userId'];
    const username = userObj['username'];
    if (typeof userId === 'string' && userId.length > 0) {
      accountId = userId;
    } else if (typeof username === 'string' && username.length > 0) {
      accountId = username;
    }
  }
  if (accountId === null) {
    return null;
  }

  const expiresAt = Math.floor(nowMs + expiresInSec * 1000);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= nowMs) {
    return null;
  }

  return {
    accountId,
    credentials: {
      accessToken,
      refreshToken
    },
    expiresAt
  };
}

/**
 * PlayletStore HarmonyOS authentication provider for Session Lite Protocol 4.
 * Performs native login/refresh against the PlayletStore API without logging
 * plaintext credentials or tokens.
 */
export class PlayletAuthProvider implements LiteAuthenticationProvider {
  private readonly baseUrl: string;
  private readonly transport: PlayletHttpTransport;
  private readonly defaultPassword: string;
  private readonly passwords: Record<string, string>;
  private readonly now: () => number;

  constructor(options: PlayletAuthProviderOptions = {}) {
    this.baseUrl = normalizeBaseUrl(
      options.baseUrl !== undefined ? options.baseUrl : DEFAULT_PLAYLET_BASE_URL
    );
    this.transport = options.transport !== undefined
      ? options.transport
      : new OhosPlayletHttpTransport();
    this.defaultPassword = options.defaultPassword !== undefined
      ? options.defaultPassword
      : DEFAULT_PLAYLET_PASSWORD;
    this.passwords = options.passwords !== undefined ? options.passwords : {};
    this.now = options.now !== undefined ? options.now : (): number => Date.now();
  }

  async authenticate(request: LiteAuthenticationRequest): Promise<LiteAuthenticationResult | null> {
    if (request.intent === 'login') {
      return this.login(request.accountIdHint);
    }
    if (request.intent === 'refresh') {
      return this.refresh(request);
    }
    return null;
  }

  private async login(accountIdHint: string | null): Promise<LiteAuthenticationResult | null> {
    const username = resolveUsername(accountIdHint);
    const configured = this.passwords[username];
    const password = configured !== undefined ? configured : this.defaultPassword;
    const payload = JSON.stringify({ username, password });
    return this.postAuth(`${this.baseUrl}/api/v1/auth/login`, payload);
  }

  private async refresh(request: LiteAuthenticationRequest): Promise<LiteAuthenticationResult | null> {
    if (request.credentials === null || request.credentials.refreshToken.length === 0) {
      return null;
    }
    const payload = JSON.stringify({ refreshToken: request.credentials.refreshToken });
    return this.postAuth(`${this.baseUrl}/api/v1/auth/refresh`, payload);
  }

  private async postAuth(url: string, payload: string): Promise<LiteAuthenticationResult | null> {
    let response: PlayletHttpResponse;
    try {
      response = await this.transport.postJson(url, payload);
    } catch {
      return null;
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      return null;
    }
    return parseAuthResponse(response.body, this.now());
  }
}
