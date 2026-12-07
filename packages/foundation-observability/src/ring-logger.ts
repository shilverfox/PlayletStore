import { redactSensitiveFields } from "./index.ts";
import { scrubInlineSecrets } from "./crash-apm.ts";

export type RingLogLevel = "debug" | "info" | "warn" | "error";

export type RingLogEntry = {
  seq: number;
  timestamp: string;
  level: RingLogLevel;
  tag: string;
  message: string;
  sessionEpoch: number;
  metadata?: Record<string, unknown>;
};

export interface EncryptedLogStorageAdapter {
  save(ciphertext: string): void;
  load(): string | null;
  clear(): void;
}

export interface LogCipher {
  encrypt(plaintext: string): string;
  decrypt(ciphertext: string): string;
}

export type EncryptedRingLoggerOptions = {
  maxEntries?: number;
  maxBytes?: number;
  sessionEpoch?: number;
  storage?: EncryptedLogStorageAdapter;
  cipher?: LogCipher;
  encrypt?: (plaintext: string) => string;
  decrypt?: (ciphertext: string) => string;
  encryptionKey?: string;
  now?: () => Date;
  autoReload?: boolean;
};

export type RemoteLogPullDirective = {
  pullId: string;
  targetUserId: string;
  maxEntries: number;
  expiresAt: string;
  reason?: string;
};

export type LogPullErrorCode =
  | "E_LOG_PULL_EXPIRED"
  | "E_LOG_PULL_USER_MISMATCH"
  | "E_LOG_PULL_INVALID_DIRECTIVE"
  | "E_LOG_PULL_UPLOAD_FAILED";

export type RemoteLogUploadPayload = {
  kind: "remote_pull" | "user_feedback";
  pullId: string;
  userId: string | null;
  sessionEpoch: number;
  uploadedAt: string;
  reason?: string;
  feedback?: {
    summary: string;
    contact?: string;
  };
  entries: RingLogEntry[];
};

export interface RemoteLogUploadTransport {
  upload(payload: RemoteLogUploadPayload): Promise<void> | void;
}

export type RemoteLogPullResult =
  | {
      ok: true;
      pullId: string;
      uploadedCount: number;
    }
  | {
      ok: false;
      pullId: string;
      code: LogPullErrorCode;
      message: string;
    };

export type UserFeedbackInput = {
  summary: string;
  contact?: string;
  includeRecentLogs?: boolean;
  maxEntries?: number;
  pullId?: string;
};

export type RemoteLogPullCoordinatorOptions = {
  logger: EncryptedRingLogger;
  getCurrentUserId: () => string | null | undefined;
  transport:
    | RemoteLogUploadTransport
    | ((payload: RemoteLogUploadPayload) => Promise<void> | void);
  now?: () => Date;
  defaultFeedbackMaxEntries?: number;
};

type PersistedRingState = {
  schemaVersion: 1;
  sessionEpoch: number;
  lastSeq: number;
  entries: RingLogEntry[];
};

export const DEFAULT_RING_MAX_ENTRIES = 500;
export const DEFAULT_RING_MAX_BYTES = 256 * 1024;

const DEFAULT_CIPHER_PREFIX = "enc:v1:";
const DEFAULT_ENCRYPTION_KEY = "foundation-observability-ring-logger-v1";
const JWT_PATTERN =
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;

function utf8ByteLength(text: string): number {
  let size = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    size += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
  }
  return size;
}

function scrubLogText(text: string): string {
  const scrubbed = scrubInlineSecrets(text);
  return scrubbed.replace(JWT_PATTERN, "[REDACTED]");
}

function deepScrubMetadataValue(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return scrubLogText(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    return value
      .slice(0, 128)
      .map((item) => deepScrubMetadataValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = deepScrubMetadataValue(v, depth + 1);
    }
    return out;
  }
  return "[REDACTED]";
}

function scrubMetadata(
  input?: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (input === undefined) return undefined;
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return {};
  }
  const keyRedacted = redactSensitiveFields(input);
  const fullyScrubbed = deepScrubMetadataValue(keyRedacted);
  if (
    !fullyScrubbed ||
    typeof fullyScrubbed !== "object" ||
    Array.isArray(fullyScrubbed)
  ) {
    return {};
  }
  return fullyScrubbed as Record<string, unknown>;
}

function scrubEntry(entry: RingLogEntry): RingLogEntry {
  const metadata = scrubMetadata(entry.metadata);
  return {
    seq: entry.seq,
    timestamp: String(entry.timestamp),
    level: entry.level,
    tag: scrubLogText(String(entry.tag)),
    message: scrubLogText(String(entry.message)),
    sessionEpoch: entry.sessionEpoch,
    ...(metadata !== undefined ? { metadata } : {}),
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function base64ToBytes(encoded: string): Uint8Array {
  const binary = atob(encoded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
    throw new Error("Invalid hex encoding in encrypted log payload");
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.getRandomValues === "function"
  ) {
    globalThis.crypto.getRandomValues(out);
  } else {
    for (let i = 0; i < length; i++) {
      out[i] = Math.floor(Math.random() * 256);
    }
  }
  return out;
}

function deriveStreamByte(
  keyBytes: Uint8Array,
  nonce: Uint8Array,
  index: number,
): number {
  let state = (0x811c9dc5 ^ index) >>> 0;
  for (let i = 0; i < nonce.length; i++) {
    state ^= nonce[i]!;
    state = Math.imul(state, 0x01000193) >>> 0;
  }
  const keyLen = keyBytes.length || 1;
  const k1 = keyBytes[index % keyLen] ?? 0x5a;
  const k2 = keyBytes[(index * 7 + 3) % keyLen] ?? 0xa5;
  state ^= (k1 << 8) | k2;
  state = Math.imul(state ^ (state >>> 15), 0x85ebca6b) >>> 0;
  state = Math.imul(state ^ (state >>> 13), 0xc2b2ae35) >>> 0;
  state = (state ^ (state >>> 16)) >>> 0;
  return state & 0xff;
}

/**
 * Default synchronous stream cipher for persisted ring-logger storage.
 * Uses a per-save random 16-byte nonce so persisted ciphertext never contains
 * plaintext log content. Production native hosts can inject hardware-backed
 * Keystore / Keychain AES-GCM hooks via `encrypt` / `decrypt` or `cipher`.
 */
/**
 * Pure-JS UTF-8 encoder/decoder (zero dependency on global TextEncoder/TextDecoder,
 * which are absent in Hermes on Android/iOS/HarmonyOS RNOH).
 */
function encodeUtf8(text: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        i += 1;
        code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        bytes.push(
          0xf0 | (code >> 18),
          0x80 | ((code >> 12) & 0x3f),
          0x80 | ((code >> 6) & 0x3f),
          0x80 | (code & 0x3f),
        );
      } else {
        bytes.push(0xef, 0xbf, 0xbd);
      }
    } else {
      bytes.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return new Uint8Array(bytes);
}

function decodeUtf8(bytes: Uint8Array): string {
  const chars: string[] = [];
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i++] ?? 0;
    if (b0 < 0x80) {
      chars.push(String.fromCharCode(b0));
    } else if ((b0 & 0xe0) === 0xc0 && i < bytes.length) {
      const b1 = bytes[i++] ?? 0;
      chars.push(String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f)));
    } else if ((b0 & 0xf0) === 0xe0 && i + 1 < bytes.length) {
      const b1 = bytes[i++] ?? 0;
      const b2 = bytes[i++] ?? 0;
      chars.push(
        String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f)),
      );
    } else if ((b0 & 0xf8) === 0xf0 && i + 2 < bytes.length) {
      const b1 = bytes[i++] ?? 0;
      const b2 = bytes[i++] ?? 0;
      const b3 = bytes[i++] ?? 0;
      const cp =
        (((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f)) -
        0x10000;
      chars.push(
        String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff)),
      );
    } else {
      chars.push("\ufffd");
    }
  }
  return chars.join("");
}

export function createDefaultLogCipher(
  secretKey = DEFAULT_ENCRYPTION_KEY,
): LogCipher {
  const keyBytes = encodeUtf8(secretKey || DEFAULT_ENCRYPTION_KEY);

  return {
    encrypt(plaintext: string): string {
      const plainBytes = encodeUtf8(plaintext);
      const nonce = randomBytes(16);
      const cipherBytes = new Uint8Array(plainBytes.length);
      for (let i = 0; i < plainBytes.length; i++) {
        cipherBytes[i] =
          plainBytes[i]! ^ deriveStreamByte(keyBytes, nonce, i);
      }
      return `${DEFAULT_CIPHER_PREFIX}${bytesToHex(nonce)}:${bytesToBase64(cipherBytes)}`;
    },

    decrypt(ciphertext: string): string {
      if (!ciphertext.startsWith(DEFAULT_CIPHER_PREFIX)) {
        throw new Error("Unsupported encrypted log payload format");
      }
      const rest = ciphertext.slice(DEFAULT_CIPHER_PREFIX.length);
      const sep = rest.indexOf(":");
      if (sep <= 0) {
        throw new Error("Malformed encrypted log payload");
      }
      const nonceHex = rest.slice(0, sep);
      const payloadBase64 = rest.slice(sep + 1);
      const nonce = hexToBytes(nonceHex);
      const cipherBytes = base64ToBytes(payloadBase64);
      const plainBytes = new Uint8Array(cipherBytes.length);
      for (let i = 0; i < cipherBytes.length; i++) {
        plainBytes[i] =
          cipherBytes[i]! ^ deriveStreamByte(keyBytes, nonce, i);
      }
      return decodeUtf8(plainBytes);
    },
  };
}

/**
 * Default in-memory implementation of `EncryptedLogStorageAdapter`.
 * Stores only opaque ciphertext produced by the configured cipher.
 */
export class InMemoryEncryptedLogStorage implements EncryptedLogStorageAdapter {
  private ciphertext: string | null = null;

  save(ciphertext: string): void {
    this.ciphertext = ciphertext;
  }

  load(): string | null {
    return this.ciphertext;
  }

  clear(): void {
    this.ciphertext = null;
  }
}

const VALID_LEVELS: ReadonlySet<RingLogLevel> = new Set([
  "debug",
  "info",
  "warn",
  "error",
]);

/**
 * Bounded, secret-redacting, crash-safe encrypted ring logger.
 * Every entry is scrubbed of secrets BEFORE buffering and encryption so
 * zero plaintext credentials ever reach memory buffers or persisted storage.
 */
export class EncryptedRingLogger {
  readonly maxEntries: number;
  readonly maxBytes: number;
  readonly storage: EncryptedLogStorageAdapter;

  private readonly encryptFn: (plaintext: string) => string;
  private readonly decryptFn: (ciphertext: string) => string;
  private readonly nowFn: () => Date;

  private entries: RingLogEntry[] = [];
  private seq = 0;
  private currentEpoch: number;

  constructor(options: EncryptedRingLoggerOptions = {}) {
    this.maxEntries =
      typeof options.maxEntries === "number" &&
      Number.isSafeInteger(options.maxEntries) &&
      options.maxEntries > 0
        ? options.maxEntries
        : DEFAULT_RING_MAX_ENTRIES;
    this.maxBytes =
      typeof options.maxBytes === "number" &&
      Number.isSafeInteger(options.maxBytes) &&
      options.maxBytes > 0
        ? options.maxBytes
        : DEFAULT_RING_MAX_BYTES;
    this.currentEpoch =
      typeof options.sessionEpoch === "number" &&
      Number.isSafeInteger(options.sessionEpoch) &&
      options.sessionEpoch >= 0
        ? options.sessionEpoch
        : 0;
    this.storage = options.storage ?? new InMemoryEncryptedLogStorage();
    this.nowFn = options.now ?? (() => new Date());

    if (options.encrypt && options.decrypt) {
      this.encryptFn = options.encrypt;
      this.decryptFn = options.decrypt;
    } else if (options.cipher) {
      this.encryptFn = (plaintext) => options.cipher!.encrypt(plaintext);
      this.decryptFn = (ciphertext) => options.cipher!.decrypt(ciphertext);
    } else {
      const defaultCipher = createDefaultLogCipher(options.encryptionKey);
      this.encryptFn = defaultCipher.encrypt;
      this.decryptFn = defaultCipher.decrypt;
    }

    if (options.autoReload) {
      this.reload();
    }
  }

  get sessionEpoch(): number {
    return this.currentEpoch;
  }

  get size(): number {
    return this.entries.length;
  }

  get byteSize(): number {
    return utf8ByteLength(this.serializeState());
  }

  log(
    level: RingLogLevel,
    tag: string,
    message: string,
    metadata?: Record<string, unknown>,
  ): RingLogEntry {
    const safeLevel: RingLogLevel = VALID_LEVELS.has(level) ? level : "info";
    const scrubbedMetadata = scrubMetadata(metadata);

    const entry: RingLogEntry = {
      seq: ++this.seq,
      timestamp: this.nowFn().toISOString(),
      level: safeLevel,
      tag: scrubLogText(String(tag ?? "app")),
      message: scrubLogText(String(message ?? "")),
      sessionEpoch: this.currentEpoch,
      ...(scrubbedMetadata !== undefined ? { metadata: scrubbedMetadata } : {}),
    };

    this.entries.push(entry);
    this.enforceBounds();
    this.persist();

    return JSON.parse(JSON.stringify(entry)) as RingLogEntry;
  }

  debug(
    tag: string,
    message: string,
    metadata?: Record<string, unknown>,
  ): RingLogEntry {
    return this.log("debug", tag, message, metadata);
  }

  info(
    tag: string,
    message: string,
    metadata?: Record<string, unknown>,
  ): RingLogEntry {
    return this.log("info", tag, message, metadata);
  }

  warn(
    tag: string,
    message: string,
    metadata?: Record<string, unknown>,
  ): RingLogEntry {
    return this.log("warn", tag, message, metadata);
  }

  error(
    tag: string,
    message: string,
    metadata?: Record<string, unknown>,
  ): RingLogEntry {
    return this.log("error", tag, message, metadata);
  }

  getEntries(limit?: number): RingLogEntry[] {
    if (limit === undefined) {
      return JSON.parse(JSON.stringify(this.entries)) as RingLogEntry[];
    }
    if (!Number.isSafeInteger(limit) || limit <= 0) {
      return [];
    }
    return JSON.parse(
      JSON.stringify(this.entries.slice(-limit)),
    ) as RingLogEntry[];
  }

  snapshot(limit?: number): RingLogEntry[] {
    return this.getEntries(limit);
  }

  /**
   * Reloads persisted encrypted ring buffer from storage (e.g. after a crash
   * or cold restart), restoring the exact trailing log entries.
   */
  reload(): RingLogEntry[] {
    const ciphertext = this.storage.load();
    if (!ciphertext) {
      this.entries = [];
      return [];
    }

    const plaintext = this.decryptFn(ciphertext);
    const parsed = JSON.parse(plaintext) as Partial<PersistedRingState>;

    if (
      !parsed ||
      parsed.schemaVersion !== 1 ||
      !Array.isArray(parsed.entries)
    ) {
      this.entries = [];
      return [];
    }

    const restored: RingLogEntry[] = [];
    let maxSeq =
      typeof parsed.lastSeq === "number" &&
      Number.isSafeInteger(parsed.lastSeq) &&
      parsed.lastSeq >= 0
        ? parsed.lastSeq
        : 0;

    for (const raw of parsed.entries) {
      if (!raw || typeof raw !== "object") continue;
      const candidate = raw as Partial<RingLogEntry>;
      if (
        typeof candidate.seq !== "number" ||
        typeof candidate.timestamp !== "string" ||
        typeof candidate.level !== "string" ||
        !VALID_LEVELS.has(candidate.level as RingLogLevel) ||
        typeof candidate.tag !== "string" ||
        typeof candidate.message !== "string" ||
        typeof candidate.sessionEpoch !== "number"
      ) {
        continue;
      }
      const clean = scrubEntry(candidate as RingLogEntry);
      restored.push(clean);
      if (clean.seq > maxSeq) {
        maxSeq = clean.seq;
      }
    }

    if (
      typeof parsed.sessionEpoch === "number" &&
      Number.isSafeInteger(parsed.sessionEpoch) &&
      parsed.sessionEpoch >= 0
    ) {
      this.currentEpoch = parsed.sessionEpoch;
    }

    this.entries = restored;
    this.seq = maxSeq;
    this.enforceBounds();

    return this.getEntries();
  }

  clear(): void {
    this.entries = [];
    this.storage.clear();
  }

  /**
   * Wipes in-memory buffer and persisted encrypted storage and advances
   * `sessionEpoch` so zero cross-account log leakage can occur.
   */
  clearForUserSwitch(nextEpoch?: number): void {
    this.entries = [];
    this.seq = 0;
    this.storage.clear();
    if (
      typeof nextEpoch === "number" &&
      Number.isSafeInteger(nextEpoch) &&
      nextEpoch >= 0
    ) {
      this.currentEpoch = nextEpoch;
    } else {
      this.currentEpoch += 1;
    }
  }

  private serializeState(): string {
    const state: PersistedRingState = {
      schemaVersion: 1,
      sessionEpoch: this.currentEpoch,
      lastSeq: this.seq,
      entries: this.entries,
    };
    return JSON.stringify(state);
  }

  private enforceBounds(): void {
    while (this.entries.length > this.maxEntries) {
      this.entries.shift();
    }

    while (
      this.entries.length > 0 &&
      utf8ByteLength(this.serializeState()) > this.maxBytes
    ) {
      if (this.entries.length > 1) {
        this.entries.shift();
        continue;
      }

      // Single entry exceeds maxBytes: drop metadata / trim message to fit.
      const only = this.entries[0]!;
      if (only.metadata !== undefined) {
        delete only.metadata;
        if (utf8ByteLength(this.serializeState()) <= this.maxBytes) {
          break;
        }
      }

      const overhead = utf8ByteLength(
        JSON.stringify({
          schemaVersion: 1,
          sessionEpoch: this.currentEpoch,
          lastSeq: this.seq,
          entries: [{ ...only, message: "" }],
        }),
      );
      const budget = this.maxBytes - overhead;
      if (budget <= 0) {
        this.entries.shift();
        break;
      }

      // Truncate message within remaining UTF-8 byte budget.
      let truncated = "";
      let used = 0;
      for (const ch of only.message) {
        const chBytes = utf8ByteLength(ch);
        if (used + chBytes > budget) break;
        truncated += ch;
        used += chBytes;
      }
      only.message = truncated;
      break;
    }
  }

  private persist(): void {
    const serialized = this.serializeState();
    const ciphertext = this.encryptFn(serialized);
    this.storage.save(ciphertext);
  }
}

/**
 * Coordinates server-issued remote log pull directives and user-initiated
 * feedback reports with strict expiry checks, user-match enforcement, and
 * secret-scrubbed log packaging.
 */
export class RemoteLogPullCoordinator {
  private readonly logger: EncryptedRingLogger;
  private readonly getCurrentUserId: () => string | null | undefined;
  private readonly uploadFn: (
    payload: RemoteLogUploadPayload,
  ) => Promise<void> | void;
  private readonly nowFn: () => Date;
  private readonly defaultFeedbackMaxEntries: number;
  private feedbackCounter = 0;

  constructor(options: RemoteLogPullCoordinatorOptions) {
    this.logger = options.logger;
    this.getCurrentUserId = options.getCurrentUserId;
    const transport = options.transport;
    this.uploadFn =
      typeof transport === "function"
        ? transport
        : (payload) => transport.upload(payload);
    this.nowFn = options.now ?? (() => new Date());
    this.defaultFeedbackMaxEntries =
      typeof options.defaultFeedbackMaxEntries === "number" &&
      Number.isSafeInteger(options.defaultFeedbackMaxEntries) &&
      options.defaultFeedbackMaxEntries > 0
        ? options.defaultFeedbackMaxEntries
        : 200;
  }

  async handlePullDirective(
    directive: RemoteLogPullDirective,
  ): Promise<RemoteLogPullResult> {
    const pullId =
      typeof directive?.pullId === "string" ? directive.pullId.trim() : "";
    if (!pullId) {
      return {
        ok: false,
        pullId: "",
        code: "E_LOG_PULL_INVALID_DIRECTIVE",
        message: "Pull directive is missing a valid pullId.",
      };
    }

    const expiresAtMs =
      typeof directive.expiresAt === "string"
        ? Date.parse(directive.expiresAt)
        : Number.NaN;
    const now = this.nowFn();
    if (!Number.isFinite(expiresAtMs) || now.getTime() >= expiresAtMs) {
      return {
        ok: false,
        pullId,
        code: "E_LOG_PULL_EXPIRED",
        message: `Pull directive ${pullId} has expired.`,
      };
    }

    const rawCurrentUser = this.getCurrentUserId();
    const currentUserId =
      typeof rawCurrentUser === "string" ? rawCurrentUser.trim() : "";
    const targetUserId =
      typeof directive.targetUserId === "string"
        ? directive.targetUserId.trim()
        : "";

    if (
      !currentUserId ||
      currentUserId.toLowerCase() === "anonymous" ||
      !targetUserId ||
      targetUserId !== currentUserId
    ) {
      return {
        ok: false,
        pullId,
        code: "E_LOG_PULL_USER_MISMATCH",
        message: `Pull directive ${pullId} target user does not match active user.`,
      };
    }

    const maxEntries =
      typeof directive.maxEntries === "number" &&
      Number.isSafeInteger(directive.maxEntries) &&
      directive.maxEntries >= 0
        ? directive.maxEntries
        : this.logger.maxEntries;

    const entries = this.logger.getEntries(maxEntries).map(scrubEntry);

    const payload: RemoteLogUploadPayload = {
      kind: "remote_pull",
      pullId,
      userId: currentUserId,
      sessionEpoch: this.logger.sessionEpoch,
      uploadedAt: now.toISOString(),
      ...(directive.reason !== undefined
        ? { reason: scrubLogText(String(directive.reason)) }
        : {}),
      entries,
    };

    try {
      await this.uploadFn(payload);
      return {
        ok: true,
        pullId,
        uploadedCount: entries.length,
      };
    } catch (error) {
      return {
        ok: false,
        pullId,
        code: "E_LOG_PULL_UPLOAD_FAILED",
        message:
          error instanceof Error
            ? scrubLogText(error.message)
            : "Remote log upload failed.",
      };
    }
  }

  async submitUserFeedback(
    input: UserFeedbackInput,
  ): Promise<RemoteLogPullResult> {
    const now = this.nowFn();
    const pullId =
      typeof input.pullId === "string" && input.pullId.trim().length > 0
        ? input.pullId.trim()
        : `feedback-${now.getTime()}-${++this.feedbackCounter}`;

    const rawCurrentUser = this.getCurrentUserId();
    const currentUserId =
      typeof rawCurrentUser === "string" && rawCurrentUser.trim().length > 0
        ? rawCurrentUser.trim()
        : null;

    const includeRecentLogs = input.includeRecentLogs ?? false;
    const maxEntries =
      typeof input.maxEntries === "number" &&
      Number.isSafeInteger(input.maxEntries) &&
      input.maxEntries >= 0
        ? input.maxEntries
        : this.defaultFeedbackMaxEntries;

    const entries = includeRecentLogs
      ? this.logger.getEntries(maxEntries).map(scrubEntry)
      : [];

    const feedback: { summary: string; contact?: string } = {
      summary: scrubLogText(String(input.summary ?? "")),
      ...(input.contact !== undefined
        ? { contact: scrubLogText(String(input.contact)) }
        : {}),
    };

    const payload: RemoteLogUploadPayload = {
      kind: "user_feedback",
      pullId,
      userId: currentUserId,
      sessionEpoch: this.logger.sessionEpoch,
      uploadedAt: now.toISOString(),
      feedback,
      entries,
    };

    try {
      await this.uploadFn(payload);
      return {
        ok: true,
        pullId,
        uploadedCount: entries.length,
      };
    } catch (error) {
      return {
        ok: false,
        pullId,
        code: "E_LOG_PULL_UPLOAD_FAILED",
        message:
          error instanceof Error
            ? scrubLogText(error.message)
            : "User feedback upload failed.",
      };
    }
  }
}
