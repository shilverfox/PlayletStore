import type {
  AntiReplayHeaders,
  AntiReplaySignInput,
  AntiReplayVerifyInput,
  AntiReplayVerifyResult,
  BiometricAndRiskGuardOptions,
  BiometricAuthRequest,
  BiometricAuthResult,
  BiometricKind,
  BiometricNativeDriver,
  EvaluateDeviceRiskOptions,
  NonceReplayGuardLike,
  NonceReplayGuardOptions,
  RiskAssessment,
  RiskLevel,
  RiskSignal,
} from './types.ts';

// ---------------------------------------------------------------------------
// Pure-JS UTF-8, SHA-256, and HMAC-SHA256 (zero Node crypto / TextEncoder dep)
// Runs identically on Hermes (Android/iOS/HarmonyOS) and Node.js.
// ---------------------------------------------------------------------------

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const SHA256_INIT = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

function utf8ToBytes(input: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < input.length; i += 1) {
    let cp = input.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < input.length) {
      const next = input.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        cp = ((cp - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i += 1;
      }
    }
    if (cp < 0x80) {
      out.push(cp);
    } else if (cp < 0x800) {
      out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    }
  }
  return new Uint8Array(out);
}

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

export function sha256Bytes(data: Uint8Array): Uint8Array {
  const bitLenHi = Math.floor((data.length * 8) / 0x100000000);
  const bitLenLo = (data.length * 8) >>> 0;

  // Pad with 0x80, zeros, and 64-bit big-endian bit length to multiple of 64 bytes
  const rem = (data.length + 9) % 64;
  const paddedLen = data.length + 9 + (rem === 0 ? 0 : 64 - rem);
  const padded = new Uint8Array(paddedLen);
  padded.set(data, 0);
  padded[data.length] = 0x80;

  const dv = new DataView(padded.buffer);
  dv.setUint32(paddedLen - 8, bitLenHi, false);
  dv.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = SHA256_INIT[0]!;
  let h1 = SHA256_INIT[1]!;
  let h2 = SHA256_INIT[2]!;
  let h3 = SHA256_INIT[3]!;
  let h4 = SHA256_INIT[4]!;
  let h5 = SHA256_INIT[5]!;
  let h6 = SHA256_INIT[6]!;
  let h7 = SHA256_INIT[7]!;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = dv.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15]!;
      const w2 = w[i - 2]!;
      const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

export function sha256Hex(input: string): string {
  return bytesToHex(sha256Bytes(utf8ToBytes(input)));
}

export function hmacSha256Hex(secret: string, message: string): string {
  const blockSize = 64;
  let keyBytes = utf8ToBytes(secret);
  if (keyBytes.length > blockSize) {
    keyBytes = sha256Bytes(keyBytes);
  }

  const keyBlock = new Uint8Array(blockSize);
  keyBlock.set(keyBytes, 0);

  const oKeyPad = new Uint8Array(blockSize);
  const iKeyPad = new Uint8Array(blockSize);
  for (let i = 0; i < blockSize; i += 1) {
    const kb = keyBlock[i]!;
    oKeyPad[i] = kb ^ 0x5c;
    iKeyPad[i] = kb ^ 0x36;
  }

  const msgBytes = utf8ToBytes(message);
  const innerInput = new Uint8Array(blockSize + msgBytes.length);
  innerInput.set(iKeyPad, 0);
  innerInput.set(msgBytes, blockSize);
  const innerHash = sha256Bytes(innerInput);

  const outerInput = new Uint8Array(blockSize + innerHash.length);
  outerInput.set(oKeyPad, 0);
  outerInput.set(innerHash, blockSize);
  return bytesToHex(sha256Bytes(outerInput));
}

function constantTimeEqual(a: string, b: string): boolean {
  const aBytes = utf8ToBytes(a);
  const bBytes = utf8ToBytes(b);
  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i += 1) {
    const ab = i < aBytes.length ? aBytes[i]! : 0;
    const bb = i < bBytes.length ? bBytes[i]! : 0;
    diff |= ab ^ bb;
  }
  return diff === 0;
}

// ---------------------------------------------------------------------------
// Anti-Replay Request Signing & Verification
// ---------------------------------------------------------------------------

export const DEFAULT_MAX_REPLAY_SKEW_SEC = 300;
const DEFAULT_MAX_NONCE_ENTRIES = 4096;

let nonceFallbackCounter = 0;

function generateNonce(): string {
  nonceFallbackCounter = (nonceFallbackCounter + 1) >>> 0;
  const cryptoObj = (globalThis as { crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array } }).crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    cryptoObj.getRandomValues(bytes);
    return bytesToHex(bytes);
  }
  const entropy = `${Date.now()}:${nonceFallbackCounter}:${Math.random()}`;
  return sha256Hex(entropy).slice(0, 32);
}

function buildCanonicalPayload(
  method: string,
  path: string,
  timestamp: string,
  nonce: string,
  body: string,
): string {
  const bodyDigest = sha256Hex(body);
  return `${method.toUpperCase()}\n${path}\n${timestamp}\n${nonce}\n${bodyDigest}`;
}

export class NonceReplayGuard implements NonceReplayGuardLike {
  private readonly windowSec: number;
  private readonly maxEntries: number;
  private readonly seen = new Map<string, number>();

  constructor(options: NonceReplayGuardOptions = {}) {
    this.windowSec = options.windowSec ?? DEFAULT_MAX_REPLAY_SKEW_SEC;
    this.maxEntries = options.maxEntries ?? DEFAULT_MAX_NONCE_ENTRIES;
  }

  get size(): number {
    return this.seen.size;
  }

  prune(nowSec: number = Math.floor(Date.now() / 1000)): void {
    const cutoff = nowSec - this.windowSec;
    for (const [nonce, seenAt] of this.seen.entries()) {
      if (seenAt < cutoff) {
        this.seen.delete(nonce);
      }
    }
  }

  checkAndRecord(nonce: string, nowSec: number = Math.floor(Date.now() / 1000)): boolean {
    if (!nonce) {
      return false;
    }
    this.prune(nowSec);
    if (this.seen.has(nonce)) {
      return false;
    }
    if (this.seen.size >= this.maxEntries) {
      const oldestKey = this.seen.keys().next().value;
      if (oldestKey !== undefined) {
        this.seen.delete(oldestKey);
      }
    }
    this.seen.set(nonce, nowSec);
    return true;
  }

  clear(): void {
    this.seen.clear();
  }
}

export function signAntiReplayRequest(input: AntiReplaySignInput): AntiReplayHeaders {
  const timestampSec = input.timestampSec ?? Math.floor(Date.now() / 1000);
  const timestamp = String(Math.floor(timestampSec));
  const nonce = input.nonce ?? generateNonce();
  const body = input.body ?? '';
  const canonical = buildCanonicalPayload(input.method, input.path, timestamp, nonce, body);
  const signature = hmacSha256Hex(input.secret, canonical);

  return {
    'X-Foundation-Timestamp': timestamp,
    'X-Foundation-Nonce': nonce,
    'X-Foundation-Signature': signature,
  };
}

export function verifyAntiReplayRequest(input: AntiReplayVerifyInput): AntiReplayVerifyResult {
  const nowSec = input.nowSec ?? Math.floor(Date.now() / 1000);
  const maxSkewSec = input.maxSkewSec ?? DEFAULT_MAX_REPLAY_SKEW_SEC;

  const timestampHeader = input.headers['X-Foundation-Timestamp'];
  const nonceHeader = input.headers['X-Foundation-Nonce'];
  const signatureHeader = input.headers['X-Foundation-Signature'];

  if (!timestampHeader || !/^-?\d+$/.test(timestampHeader)) {
    return {
      ok: false,
      errorCode: 'E_REPLAY_TIMESTAMP_EXPIRED',
      message: 'Missing or malformed X-Foundation-Timestamp header',
    };
  }

  const timestampSec = Number(timestampHeader);
  if (!Number.isFinite(timestampSec) || Math.abs(nowSec - timestampSec) > maxSkewSec) {
    return {
      ok: false,
      errorCode: 'E_REPLAY_TIMESTAMP_EXPIRED',
      message: `Timestamp skew exceeds ${maxSkewSec}s`,
    };
  }

  if (!nonceHeader || !signatureHeader) {
    return {
      ok: false,
      errorCode: 'E_REPLAY_INVALID_SIGNATURE',
      message: 'Missing X-Foundation-Nonce or X-Foundation-Signature header',
    };
  }

  const body = input.body ?? '';
  const canonical = buildCanonicalPayload(
    input.method,
    input.path,
    timestampHeader,
    nonceHeader,
    body,
  );
  const expectedSignature = hmacSha256Hex(input.secret, canonical);

  if (!constantTimeEqual(expectedSignature, signatureHeader)) {
    return {
      ok: false,
      errorCode: 'E_REPLAY_INVALID_SIGNATURE',
      message: 'Anti-replay HMAC-SHA256 signature mismatch',
    };
  }

  if (input.nonceGuard) {
    const fresh = input.nonceGuard.checkAndRecord(nonceHeader, nowSec);
    if (!fresh) {
      return {
        ok: false,
        errorCode: 'E_REPLAY_NONCE_REUSED',
        message: 'Anti-replay nonce was already used within the active window',
      };
    }
  }

  return { ok: true };
}

// ---------------------------------------------------------------------------
// Device Risk Scoring
// ---------------------------------------------------------------------------

const SIGNAL_WEIGHTS: Record<RiskSignal, number> = {
  rooted: 95,
  jailbroken: 95,
  hook_detected: 90,
  debugger_attached: 70,
  emulator: 40,
};

const CRITICAL_SIGNALS = new Set<RiskSignal>(['rooted', 'jailbroken', 'hook_detected']);

export function evaluateDeviceRisk(
  signals: readonly RiskSignal[],
  options: EvaluateDeviceRiskOptions = {},
): RiskAssessment {
  const uniqueSignals: RiskSignal[] = [];
  const seen = new Set<RiskSignal>();
  for (const signal of signals) {
    if (!seen.has(signal)) {
      seen.add(signal);
      uniqueSignals.push(signal);
    }
  }

  let score = 0;
  let hasCritical = false;
  let hasHigh = false;
  let hasMedium = false;

  for (const signal of uniqueSignals) {
    score = Math.min(100, score + SIGNAL_WEIGHTS[signal]);
    if (CRITICAL_SIGNALS.has(signal)) {
      hasCritical = true;
    } else if (signal === 'debugger_attached') {
      hasHigh = true;
    } else if (signal === 'emulator') {
      hasMedium = true;
    }
  }

  let level: RiskLevel = 'low';
  if (hasCritical) {
    level = 'critical';
  } else if (hasHigh) {
    level = 'high';
  } else if (hasMedium) {
    level = 'medium';
  }

  const blockOnCritical = options.blockOnCritical ?? true;
  const blocked = level === 'critical' && blockOnCritical;

  return {
    level,
    score,
    signals: uniqueSignals,
    blocked,
  };
}

// ---------------------------------------------------------------------------
// Biometric & Risk Guard with Session Epoch Isolation
// ---------------------------------------------------------------------------

export class BiometricAndRiskGuard {
  private readonly driver: BiometricNativeDriver;
  private readonly blockOnCritical: boolean;
  private currentEpoch: number;

  constructor(options: BiometricAndRiskGuardOptions) {
    this.driver = options.driver;
    this.currentEpoch = options.initialSessionEpoch ?? 0;
    this.blockOnCritical = options.blockOnCritical ?? true;
  }

  get sessionEpoch(): number {
    return this.currentEpoch;
  }

  onSessionChanged(nextEpoch: number): void {
    this.currentEpoch = nextEpoch;
    void this.driver.onSessionChanged?.(nextEpoch);
  }

  async getAvailableBiometricKind(): Promise<BiometricKind> {
    return this.driver.getAvailableBiometricKind();
  }

  async assessRisk(options?: EvaluateDeviceRiskOptions): Promise<RiskAssessment> {
    const signals = await this.driver.collectRiskSignals();
    return evaluateDeviceRisk(signals, {
      blockOnCritical: options?.blockOnCritical ?? this.blockOnCritical,
    });
  }

  async authenticate(request: BiometricAuthRequest): Promise<BiometricAuthResult> {
    if (request.sessionEpoch !== this.currentEpoch) {
      return {
        ok: false,
        errorCode: 'E_BIOMETRICS_EPOCH_STALE',
        message: `Session epoch mismatch: expected ${this.currentEpoch}, got ${request.sessionEpoch}`,
      };
    }

    if (request.requireLowRisk) {
      const assessment = await this.assessRisk({ blockOnCritical: true });
      if (request.sessionEpoch !== this.currentEpoch) {
        return {
          ok: false,
          errorCode: 'E_BIOMETRICS_EPOCH_STALE',
          message: 'Session epoch changed during risk evaluation',
        };
      }
      if (assessment.blocked || assessment.level !== 'low') {
        return {
          ok: false,
          errorCode: 'E_RISK_ENVIRONMENT_BLOCKED',
          message: `Biometric authentication blocked due to ${assessment.level} risk (${assessment.signals.join(', ')})`,
        };
      }
    }

    const result = await this.driver.authenticate(request);

    if (request.sessionEpoch !== this.currentEpoch) {
      return {
        ok: false,
        errorCode: 'E_BIOMETRICS_EPOCH_STALE',
        message: 'Session epoch changed while biometric authentication was in flight',
      };
    }

    return result;
  }
}
