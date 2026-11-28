import { webSocket } from '@kit.NetworkKit';
import { BusinessError } from '@kit.BasicServicesKit';

export const ERROR_REALTIME_INSECURE_URL = 'E_REALTIME_INSECURE_URL';
export const ERROR_REALTIME_INVALID_URL = 'E_REALTIME_INVALID_URL';
export const CLOSE_CODE_SESSION_CHANGED = 4001;

const LOOPBACK_HOSTS: Set<string> = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export interface RealtimeSocketCallbacks {
  onOpen?: () => void;
  onMessage?: (raw: string) => void;
  onClose?: (code: number, reason: string) => void;
  onError?: (error: Error) => void;
}

export class RealtimeSocketError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/**
 * HarmonyOS @kit.NetworkKit webSocket adapter for @foundation/realtime.
 *
 * Enforces wss:// or https:// (loopback ws://127.0.0.1 / localhost only when allowLoopback is true)
 * and atomically tears down the active socket on closeOnSessionChange(epoch).
 */
export class FoundationRealtimeSocket {
  private socket: webSocket.WebSocket | null = null;
  private sessionEpoch: number = 0;
  private connectionToken: number = 0;
  private callbacks: RealtimeSocketCallbacks = {};

  static validateUrl(rawUrl: string, allowLoopback: boolean = false): string {
    const trimmed = rawUrl.trim();
    if (trimmed.length === 0) {
      throw new RealtimeSocketError(ERROR_REALTIME_INVALID_URL, 'Realtime URL must not be empty');
    }

    const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^/?#]+)/.exec(trimmed);
    if (!schemeMatch) {
      throw new RealtimeSocketError(ERROR_REALTIME_INVALID_URL, `Invalid realtime URL: ${rawUrl}`);
    }

    const scheme = schemeMatch[1].toLowerCase();
    const authority = schemeMatch[2].toLowerCase();
    const host = authority.startsWith('[')
      ? authority.slice(0, authority.indexOf(']') + 1)
      : authority.split(':')[0];

    if (scheme === 'wss' || scheme === 'https') {
      return trimmed;
    }

    if (scheme === 'ws' || scheme === 'http') {
      if (allowLoopback && LOOPBACK_HOSTS.has(host)) {
        return trimmed;
      }
      throw new RealtimeSocketError(
        ERROR_REALTIME_INSECURE_URL,
        `Insecure realtime URL "${rawUrl}" rejected; use wss:// or https://`,
      );
    }

    throw new RealtimeSocketError(
      ERROR_REALTIME_INSECURE_URL,
      `Unsupported realtime URL scheme "${scheme}"`,
    );
  }

  getSessionEpoch(): number {
    return this.sessionEpoch;
  }

  setCallbacks(callbacks: RealtimeSocketCallbacks): void {
    this.callbacks = callbacks;
  }

  async connect(
    url: string,
    headers: Record<string, string> = {},
    allowLoopback: boolean = false,
  ): Promise<void> {
    const validatedUrl = FoundationRealtimeSocket.validateUrl(url, allowLoopback);

    this.connectionToken += 1;
    const token = this.connectionToken;
    const previous = this.socket;
    this.socket = null;
    if (previous !== null) {
      try {
        await previous.close({ code: 1000, reason: 'replaced' });
      } catch {
        // Ignore close errors on replaced socket.
      }
    }

    const ws = webSocket.createWebSocket();
    this.socket = ws;

    ws.on('open', () => {
      if (this.connectionToken !== token) return;
      this.callbacks.onOpen?.();
    });

    ws.on('message', (_err: BusinessError, value: string | ArrayBuffer) => {
      if (this.connectionToken !== token) return;
      if (typeof value === 'string') {
        this.callbacks.onMessage?.(value);
      }
    });

    ws.on('close', (_err: BusinessError, value: webSocket.CloseResult) => {
      if (this.connectionToken !== token) return;
      if (this.socket === ws) {
        this.socket = null;
      }
      this.callbacks.onClose?.(value.code, value.reason);
    });

    ws.on('error', (err: BusinessError) => {
      if (this.connectionToken !== token) return;
      this.callbacks.onError?.(new Error(err.message));
    });

    const mergedHeaders: Record<string, string> = {
      ...headers,
      'X-Session-Epoch': String(this.sessionEpoch),
    };

    await ws.connect(validatedUrl, { header: mergedHeaders });
  }

  async send(raw: string): Promise<boolean> {
    if (this.socket === null) {
      return false;
    }
    return await this.socket.send(raw);
  }

  async close(code: number = 1000, reason: string = 'normal'): Promise<void> {
    this.connectionToken += 1;
    const ws = this.socket;
    this.socket = null;
    if (ws !== null) {
      await ws.close({ code, reason });
    }
  }

  async closeOnSessionChange(epoch: number): Promise<void> {
    this.sessionEpoch = epoch;
    this.connectionToken += 1;
    const ws = this.socket;
    this.socket = null;
    if (ws !== null) {
      try {
        await ws.close({ code: CLOSE_CODE_SESSION_CHANGED, reason: 'session_changed' });
      } catch {
        // Ignore close errors during session teardown.
      }
    }
  }
}
