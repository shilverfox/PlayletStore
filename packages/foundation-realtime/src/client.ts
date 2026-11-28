import {
  RealtimeError,
  type BackoffPolicy,
  type RealtimeChannelListener,
  type RealtimeClientOptions,
  type RealtimeConnectionState,
  type RealtimeDropReason,
  type RealtimeMessage,
  type RealtimeSocketDriver,
  type RealtimeUnsubscribe,
} from './types.ts';

const DEFAULT_BACKOFF_POLICY: BackoffPolicy = {
  baseMs: 500,
  maxMs: 30_000,
  maxAttempts: 10,
  jitterRatio: 0.2,
};

const DEFAULT_DEDUPE_CACHE_SIZE = 500;
const DEFAULT_MAX_OUTBOUND_QUEUE_SIZE = 100;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 25_000;
const DEFAULT_HEARTBEAT_TIMEOUT_MS = 10_000;

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * Validates that a realtime endpoint uses WSS or HTTPS.
 * Plaintext ws:// / http:// is rejected with E_REALTIME_INSECURE_URL unless
 * allowLoopback is explicitly enabled and the host is a loopback address.
 */
export function validateRealtimeUrl(rawUrl: string, allowLoopback = false): URL {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    throw new RealtimeError('E_REALTIME_INVALID_URL', 'Realtime URL must not be empty');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new RealtimeError('E_REALTIME_INVALID_URL', `Invalid realtime URL: ${rawUrl}`);
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol === 'wss:' || protocol === 'https:') {
    return parsed;
  }

  if (protocol === 'ws:' || protocol === 'http:') {
    const hostname = parsed.hostname.toLowerCase();
    if (allowLoopback && LOOPBACK_HOSTS.has(hostname)) {
      return parsed;
    }
    throw new RealtimeError(
      'E_REALTIME_INSECURE_URL',
      `Insecure realtime URL "${rawUrl}" rejected; use wss:// or https://`,
    );
  }

  throw new RealtimeError(
    'E_REALTIME_INSECURE_URL',
    `Unsupported realtime URL scheme "${protocol}"`,
  );
}

/**
 * Deterministic-testable exponential backoff with bounded jitter.
 * attempt=0 yields baseMs (± jitter), attempt=1 yields 2*baseMs, capped at maxMs.
 */
export function computeBackoffMs(
  attempt: number,
  policy: BackoffPolicy,
  randomFn: () => number = Math.random,
): number {
  const safeAttempt = Math.max(0, Math.floor(attempt));
  const baseMs = Math.max(0, policy.baseMs);
  const maxMs = Math.max(baseMs, policy.maxMs);
  const jitterRatio = clamp(policy.jitterRatio ?? 0.2, 0, 1);

  const exponential = baseMs * Math.pow(2, safeAttempt);
  const capped = Math.min(maxMs, exponential);

  if (jitterRatio === 0 || capped === 0) {
    return Math.round(capped);
  }

  const r = clamp(randomFn(), 0, 1);
  // Map r in [0, 1] to [-jitterRatio, +jitterRatio] around capped delay.
  const delta = (r * 2 - 1) * jitterRatio * capped;
  return Math.round(clamp(capped + delta, 0, maxMs));
}

function isRealtimeMessage(value: unknown): value is RealtimeMessage {
  if (typeof value !== 'object' || value === null) return false;
  const obj = value as Record<string, unknown>;
  if (typeof obj['messageId'] !== 'string' || obj['messageId'].length === 0) return false;
  if (typeof obj['channel'] !== 'string' || obj['channel'].length === 0) return false;
  if (typeof obj['sentAt'] !== 'string') return false;
  if (!('payload' in obj)) return false;
  if (obj['targetUserId'] !== undefined && typeof obj['targetUserId'] !== 'string') {
    return false;
  }
  return true;
}

export class RealtimeClient {
  private _url: string;
  private readonly _allowLoopback: boolean;
  private readonly _driverFactory: () => RealtimeSocketDriver;
  private readonly _backoff: BackoffPolicy;
  private readonly _heartbeatIntervalMs: number;
  private readonly _heartbeatTimeoutMs: number;
  private readonly _maxDedupeCacheSize: number;
  private readonly _maxOutboundQueueSize: number;
  private readonly _baseHeaders: Record<string, string>;
  private readonly _randomFn: () => number;
  private readonly _nowFn: () => number;
  private readonly _setTimeoutFn: (fn: () => void, ms: number) => unknown;
  private readonly _clearTimeoutFn: (handle: unknown) => void;
  private readonly _onStateChange: ((state: RealtimeConnectionState) => void) | undefined;
  private readonly _onError: ((error: Error) => void) | undefined;
  private readonly _onDroppedMessage: ((reason: RealtimeDropReason, detail: unknown) => void) | undefined;

  private _state: RealtimeConnectionState = 'disconnected';
  private _currentUserId: string | null;
  private _sessionEpoch: number;
  private _authToken: string | null;
  private _socket: RealtimeSocketDriver | null = null;
  private _connectionToken = 0;
  private _reconnectAttempts = 0;
  private _outboundSeq = 0;

  private _awaitingPong = false;
  private _heartbeatIntervalHandle: unknown = null;
  private _heartbeatTimeoutHandle: unknown = null;
  private _reconnectTimerHandle: unknown = null;

  private readonly _dedupeCache = new Map<string, true>();
  private readonly _outboundQueue: RealtimeMessage[] = [];
  private readonly _subscriptions = new Map<string, Set<RealtimeChannelListener>>();

  constructor(options: RealtimeClientOptions) {
    this._allowLoopback = options.allowLoopback ?? false;
    // Validate initial URL eagerly so insecure URLs fail fast.
    validateRealtimeUrl(options.url, this._allowLoopback);
    this._url = options.url;

    if (options.driverFactory) {
      this._driverFactory = options.driverFactory;
    } else if (options.driver) {
      const staticDriver = options.driver;
      this._driverFactory = () => staticDriver;
    } else {
      throw new Error('RealtimeClient requires either driver or driverFactory');
    }

    this._currentUserId = options.userId ?? null;
    this._sessionEpoch = options.sessionEpoch ?? 0;
    this._authToken = options.authToken ?? null;
    this._baseHeaders = options.headers ? { ...options.headers } : {};
    this._backoff = options.backoff ? { ...options.backoff } : { ...DEFAULT_BACKOFF_POLICY };
    this._heartbeatIntervalMs = options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
    this._heartbeatTimeoutMs = options.heartbeatTimeoutMs ?? DEFAULT_HEARTBEAT_TIMEOUT_MS;
    this._maxDedupeCacheSize = Math.max(1, options.dedupeCacheSize ?? DEFAULT_DEDUPE_CACHE_SIZE);
    this._maxOutboundQueueSize = Math.max(
      1,
      options.maxOutboundQueueSize ?? DEFAULT_MAX_OUTBOUND_QUEUE_SIZE,
    );
    this._randomFn = options.randomFn ?? Math.random;
    this._nowFn = options.nowFn ?? Date.now;
    this._setTimeoutFn = options.setTimeoutFn ?? ((fn, ms) => setTimeout(fn, ms));
    this._clearTimeoutFn =
      options.clearTimeoutFn ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
    this._onStateChange = options.onStateChange;
    this._onError = options.onError;
    this._onDroppedMessage = options.onDroppedMessage;
  }

  get state(): RealtimeConnectionState {
    return this._state;
  }

  get currentUserId(): string | null {
    return this._currentUserId;
  }

  get sessionEpoch(): number {
    return this._sessionEpoch;
  }

  get pendingOutboundCount(): number {
    return this._outboundQueue.length;
  }

  get dedupeCacheSize(): number {
    return this._dedupeCache.size;
  }

  get subscriptionCount(): number {
    let total = 0;
    for (const listeners of this._subscriptions.values()) {
      total += listeners.size;
    }
    return total;
  }

  get reconnectAttempts(): number {
    return this._reconnectAttempts;
  }

  get isAwaitingPong(): boolean {
    return this._awaitingPong;
  }

  connect(overrideUrl?: string): void {
    if (this._state === 'closed') {
      throw new RealtimeError('E_REALTIME_CLOSED', 'Cannot connect a closed RealtimeClient');
    }

    const targetUrl = overrideUrl ?? this._url;
    validateRealtimeUrl(targetUrl, this._allowLoopback);
    this._url = targetUrl;

    this._clearReconnectTimer();
    this._openSocket('connecting');
  }

  subscribe<T = unknown>(
    channel: string,
    listener: RealtimeChannelListener<T>,
  ): RealtimeUnsubscribe {
    let listeners = this._subscriptions.get(channel);
    if (!listeners) {
      listeners = new Set();
      this._subscriptions.set(channel, listeners);
    }
    const wrapped = listener as RealtimeChannelListener;
    listeners.add(wrapped);

    let active = true;
    return () => {
      if (!active) return;
      active = false;
      const set = this._subscriptions.get(channel);
      if (set) {
        set.delete(wrapped);
        if (set.size === 0) {
          this._subscriptions.delete(channel);
        }
      }
    };
  }

  publish<T = unknown>(
    channel: string,
    payload: T,
    options?: { messageId?: string; targetUserId?: string },
  ): RealtimeMessage<T> {
    if (this._state === 'closed') {
      throw new RealtimeError('E_REALTIME_CLOSED', 'Cannot publish on a closed RealtimeClient');
    }

    const messageId =
      options?.messageId ?? `msg_${this._sessionEpoch}_${++this._outboundSeq}_${this._nowFn()}`;
    const message: RealtimeMessage<T> = {
      messageId,
      channel,
      payload,
      sentAt: new Date(this._nowFn()).toISOString(),
      ...(options?.targetUserId !== undefined ? { targetUserId: options.targetUserId } : {}),
    };

    if (this._state === 'connected' && this._socket !== null) {
      this._socket.send(JSON.stringify(message));
    } else {
      this._enqueueOutbound(message);
    }

    return message;
  }

  /**
   * Sends a heartbeat ping and arms the pong timeout watchdog.
   * If handlePong() is not invoked before heartbeatTimeoutMs, triggers a clean reconnect.
   */
  sendHeartbeat(): boolean {
    if (this._state !== 'connected' || this._socket === null) {
      return false;
    }

    this._clearHeartbeatTimeout();
    this._awaitingPong = true;
    const connToken = this._connectionToken;

    this._socket.send(JSON.stringify({ type: 'ping', ts: this._nowFn() }));

    if (this._heartbeatTimeoutMs > 0) {
      this._heartbeatTimeoutHandle = this._setTimeoutFn(() => {
        if (connToken !== this._connectionToken || !this._awaitingPong) {
          return;
        }
        this._handleHeartbeatTimeout();
      }, this._heartbeatTimeoutMs);
    }

    return true;
  }

  /**
   * Marks the latest heartbeat as acknowledged and disarms the pong watchdog.
   */
  handlePong(): void {
    this._awaitingPong = false;
    this._clearHeartbeatTimeout();
  }

  /**
   * Atomically switches account/session identity:
   * - Immediately closes the previous user's socket and invalidates its callbacks
   * - Cancels pending reconnect & heartbeat timers
   * - Clears outbound queue, channel subscriptions, and messageId dedupe cache
   * - Updates currentUserId, sessionEpoch, and authToken so ZERO data leaks across users
   */
  onSessionChanged(
    nextUserId: string | null,
    nextEpoch: number,
    nextToken?: string | null,
  ): void {
    this._clearAllTimers();
    this._awaitingPong = false;
    this._reconnectAttempts = 0;

    // Invalidate all in-flight callbacks from any previous socket.
    this._connectionToken += 1;

    const oldSocket = this._socket;
    this._socket = null;
    if (oldSocket !== null) {
      try {
        oldSocket.close(4001, 'session_changed');
      } catch {
        // Ignore close errors during atomic session teardown.
      }
    }

    this._outboundQueue.length = 0;
    this._subscriptions.clear();
    this._dedupeCache.clear();

    this._currentUserId = nextUserId;
    this._sessionEpoch = nextEpoch;
    this._authToken = nextToken ?? null;

    if (this._state !== 'closed') {
      this._setState('disconnected');
    }
  }

  close(code = 1000, reason = 'client_closed'): void {
    this._clearAllTimers();
    this._awaitingPong = false;
    this._connectionToken += 1;

    const oldSocket = this._socket;
    this._socket = null;
    if (oldSocket !== null) {
      try {
        oldSocket.close(code, reason);
      } catch {
        // Ignore close errors during shutdown.
      }
    }

    this._outboundQueue.length = 0;
    this._subscriptions.clear();
    this._dedupeCache.clear();
    this._setState('closed');
  }

  private _openSocket(targetState: 'connecting' | 'reconnecting'): void {
    this._clearHeartbeatTimers();
    this._awaitingPong = false;

    // Detach any prior socket before opening a new one.
    this._connectionToken += 1;
    const connToken = this._connectionToken;
    const prevSocket = this._socket;
    this._socket = null;
    if (prevSocket !== null) {
      try {
        prevSocket.close(1000, 'replaced');
      } catch {
        // Ignore close errors on replaced socket.
      }
    }

    const driver = this._driverFactory();
    this._socket = driver;
    this._setState(targetState);

    driver.onOpen(() => {
      if (connToken !== this._connectionToken) return;
      this._reconnectAttempts = 0;
      this._setState('connected');
      this._flushOutboundQueue();
      this._scheduleNextHeartbeat();
    });

    driver.onMessage((raw: string) => {
      if (connToken !== this._connectionToken) return;
      this._handleIncomingRaw(raw);
    });

    driver.onClose((_code: number, _reason: string) => {
      if (connToken !== this._connectionToken) return;
      this._clearHeartbeatTimers();
      this._awaitingPong = false;
      this._socket = null;
      if (this._state === 'closed') return;
      this._scheduleReconnect();
    });

    driver.onError((error: Error) => {
      if (connToken !== this._connectionToken) return;
      this._onError?.(error);
    });

    const headers: Record<string, string> = {
      ...this._baseHeaders,
      'X-Session-Epoch': String(this._sessionEpoch),
    };
    if (this._authToken !== null && this._authToken.length > 0) {
      headers['Authorization'] = `Bearer ${this._authToken}`;
    }

    void driver.connect(this._url, headers);
  }

  private _handleIncomingRaw(raw: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this._onDroppedMessage?.('malformed', raw);
      return;
    }

    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      (parsed as Record<string, unknown>)['type'] === 'pong'
    ) {
      this.handlePong();
      return;
    }

    if (!isRealtimeMessage(parsed)) {
      this._onDroppedMessage?.('malformed', parsed);
      return;
    }

    // Cross-account message guard.
    if (parsed.targetUserId !== undefined) {
      if (this._currentUserId === null || parsed.targetUserId !== this._currentUserId) {
        this._onDroppedMessage?.('cross_account', parsed);
        return;
      }
    }

    // Bounded LRU deduplication on messageId.
    if (this._dedupeCache.has(parsed.messageId)) {
      // Refresh recency in LRU order.
      this._dedupeCache.delete(parsed.messageId);
      this._dedupeCache.set(parsed.messageId, true);
      this._onDroppedMessage?.('duplicate', parsed);
      return;
    }

    this._dedupeCache.set(parsed.messageId, true);
    if (this._dedupeCache.size > this._maxDedupeCacheSize) {
      const oldestKey = this._dedupeCache.keys().next().value;
      if (oldestKey !== undefined) {
        this._dedupeCache.delete(oldestKey);
      }
    }

    const exactListeners = this._subscriptions.get(parsed.channel);
    if (exactListeners) {
      for (const listener of [...exactListeners]) {
        listener(parsed);
      }
    }
    const wildcardListeners = this._subscriptions.get('*');
    if (wildcardListeners) {
      for (const listener of [...wildcardListeners]) {
        listener(parsed);
      }
    }
  }

  private _enqueueOutbound(message: RealtimeMessage): void {
    if (this._outboundQueue.length >= this._maxOutboundQueueSize) {
      this._outboundQueue.shift();
    }
    this._outboundQueue.push(message);
  }

  private _flushOutboundQueue(): void {
    if (this._state !== 'connected' || this._socket === null) return;
    while (this._outboundQueue.length > 0) {
      const next = this._outboundQueue.shift();
      if (next !== undefined) {
        this._socket.send(JSON.stringify(next));
      }
    }
  }

  private _scheduleNextHeartbeat(): void {
    this._clearHeartbeatInterval();
    if (this._heartbeatIntervalMs <= 0 || this._state !== 'connected') {
      return;
    }
    const connToken = this._connectionToken;
    this._heartbeatIntervalHandle = this._setTimeoutFn(() => {
      if (connToken !== this._connectionToken || this._state !== 'connected') {
        return;
      }
      this.sendHeartbeat();
      this._scheduleNextHeartbeat();
    }, this._heartbeatIntervalMs);
  }

  private _handleHeartbeatTimeout(): void {
    this._clearHeartbeatTimers();
    this._awaitingPong = false;
    this._connectionToken += 1;

    const staleSocket = this._socket;
    this._socket = null;
    if (staleSocket !== null) {
      try {
        staleSocket.close(4000, 'heartbeat_timeout');
      } catch {
        // Ignore close errors on timed-out socket.
      }
    }

    this._onError?.(
      new RealtimeError('E_REALTIME_HEARTBEAT_TIMEOUT', 'Realtime heartbeat pong timed out'),
    );

    if (this._state !== 'closed') {
      this._scheduleReconnect();
    }
  }

  private _scheduleReconnect(): void {
    this._clearReconnectTimer();
    if (this._state === 'closed') return;

    if (this._reconnectAttempts >= this._backoff.maxAttempts) {
      this._setState('disconnected');
      return;
    }

    const delayMs = computeBackoffMs(this._reconnectAttempts, this._backoff, this._randomFn);
    this._reconnectAttempts += 1;
    this._setState('reconnecting');

    const connToken = this._connectionToken;
    this._reconnectTimerHandle = this._setTimeoutFn(() => {
      if (connToken !== this._connectionToken || this._state === 'closed') {
        return;
      }
      this._openSocket('reconnecting');
    }, delayMs);
  }

  private _clearHeartbeatInterval(): void {
    if (this._heartbeatIntervalHandle !== null) {
      this._clearTimeoutFn(this._heartbeatIntervalHandle);
      this._heartbeatIntervalHandle = null;
    }
  }

  private _clearHeartbeatTimeout(): void {
    if (this._heartbeatTimeoutHandle !== null) {
      this._clearTimeoutFn(this._heartbeatTimeoutHandle);
      this._heartbeatTimeoutHandle = null;
    }
  }

  private _clearHeartbeatTimers(): void {
    this._clearHeartbeatInterval();
    this._clearHeartbeatTimeout();
  }

  private _clearReconnectTimer(): void {
    if (this._reconnectTimerHandle !== null) {
      this._clearTimeoutFn(this._reconnectTimerHandle);
      this._reconnectTimerHandle = null;
    }
  }

  private _clearAllTimers(): void {
    this._clearHeartbeatTimers();
    this._clearReconnectTimer();
  }

  private _setState(next: RealtimeConnectionState): void {
    if (this._state === next) return;
    this._state = next;
    this._onStateChange?.(next);
  }
}
