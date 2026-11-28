export type RealtimeConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'closed';

export interface RealtimeMessage<T = unknown> {
  messageId: string;
  channel: string;
  payload: T;
  sentAt: string;
  targetUserId?: string;
}

export interface BackoffPolicy {
  baseMs: number;
  maxMs: number;
  maxAttempts: number;
  jitterRatio?: number;
}

export interface RealtimeSocketDriver {
  connect(url: string, headers: Record<string, string>): void | Promise<void>;
  send(raw: string): void;
  close(code?: number, reason?: string): void;
  onOpen(handler: () => void): void;
  onMessage(handler: (raw: string) => void): void;
  onClose(handler: (code: number, reason: string) => void): void;
  onError(handler: (error: Error) => void): void;
}

export type RealtimeErrorCode =
  | 'E_REALTIME_INSECURE_URL'
  | 'E_REALTIME_INVALID_URL'
  | 'E_REALTIME_CLOSED'
  | 'E_REALTIME_HEARTBEAT_TIMEOUT';

export class RealtimeError extends Error {
  readonly code: RealtimeErrorCode;

  constructor(code: RealtimeErrorCode, message: string) {
    super(message);
    this.name = 'RealtimeError';
    this.code = code;
  }
}

export type RealtimeChannelListener<T = unknown> = (message: RealtimeMessage<T>) => void;

export type RealtimeUnsubscribe = () => void;

export type RealtimeDropReason = 'duplicate' | 'cross_account' | 'malformed';

export interface RealtimeClientOptions {
  url: string;
  driver?: RealtimeSocketDriver;
  driverFactory?: () => RealtimeSocketDriver;
  allowLoopback?: boolean;
  userId?: string | null;
  sessionEpoch?: number;
  authToken?: string | null;
  headers?: Record<string, string>;
  backoff?: BackoffPolicy;
  heartbeatIntervalMs?: number;
  heartbeatTimeoutMs?: number;
  dedupeCacheSize?: number;
  maxOutboundQueueSize?: number;
  randomFn?: () => number;
  nowFn?: () => number;
  setTimeoutFn?: (fn: () => void, ms: number) => unknown;
  clearTimeoutFn?: (handle: unknown) => void;
  onStateChange?: (state: RealtimeConnectionState) => void;
  onError?: (error: Error) => void;
  onDroppedMessage?: (reason: RealtimeDropReason, detail: unknown) => void;
}
