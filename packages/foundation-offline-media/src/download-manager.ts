import {
  OfflineMediaError,
  type OfflineCipherAdapter,
  type OfflineDownloadRequest,
  type OfflineMediaManagerOptions,
  type OfflineMediaRecord,
  type OfflinePlaybackContext,
  type OfflineRangeFetcher,
} from './types.ts';

const DEFAULT_CHUNK_SIZE_BYTES = 65536;

interface StoredMediaEntry {
  request: OfflineDownloadRequest;
  record: OfflineMediaRecord;
  chunks: Uint8Array[];
  pauseRequested: boolean;
}

function makeScopeKey(userId: string, sessionEpoch: number): string {
  return `${userId}::epoch:${sessionEpoch}`;
}

function deriveKeyStreamByte(keyBytes: Uint8Array, position: number): number {
  const keyLen = keyBytes.length;
  const k0 = keyBytes[position % keyLen] ?? 0x5a;
  const k1 = keyBytes[(position * 7 + 3) % keyLen] ?? 0xa5;
  const mixed = ((k0 ^ ((position * 31 + 17) & 0xff)) + ((k1 << 1) & 0xff) + 0x3d) & 0xff;
  return mixed === 0 ? 0xa5 : mixed;
}

function encodeUtf8HermesSafe(text: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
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
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return new Uint8Array(bytes);
}

function xorTransform(input: Uint8Array, keyMaterial: string): Uint8Array {
  if (!keyMaterial || keyMaterial.trim().length === 0) {
    throw new OfflineMediaError(
      'E_OFFLINE_KEY_REVOKED',
      'Missing key material for offline media cipher operation',
    );
  }
  const keyBytes = encodeUtf8HermesSafe(keyMaterial);
  const output = new Uint8Array(input.byteLength);
  for (let i = 0; i < input.byteLength; i += 1) {
    const byte = input[i] ?? 0;
    output[i] = byte ^ deriveKeyStreamByte(keyBytes, i);
  }
  return output;
}

export function createXorDemoCipher(): OfflineCipherAdapter {
  return {
    encrypt(plaintext: Uint8Array, keyMaterial: string): Uint8Array {
      return xorTransform(plaintext, keyMaterial);
    },
    decrypt(ciphertext: Uint8Array, keyMaterial: string): Uint8Array {
      return xorTransform(ciphertext, keyMaterial);
    },
  };
}

function concatChunks(chunks: readonly Uint8Array[]): Uint8Array {
  let totalLength = 0;
  for (const chunk of chunks) {
    totalLength += chunk.byteLength;
  }
  const combined = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

export class OfflineMediaManager {
  private readonly fetcher: OfflineRangeFetcher;
  private readonly cipher: OfflineCipherAdapter;
  private readonly chunkSizeBytes: number;
  private readonly clock: () => string;

  private readonly entries = new Map<string, StoredMediaEntry>();
  private readonly epochKeys = new Map<string, string>();
  private readonly revokedScopes = new Set<string>();
  private keyCounter = 0;

  constructor(options: OfflineMediaManagerOptions) {
    this.fetcher = options.fetcher;
    this.cipher = options.cipher ?? createXorDemoCipher();
    const chunkSize = options.chunkSizeBytes ?? DEFAULT_CHUNK_SIZE_BYTES;
    if (!Number.isInteger(chunkSize) || chunkSize <= 0) {
      throw new OfflineMediaError(
        'E_OFFLINE_INVALID_REQUEST',
        `chunkSizeBytes must be a positive integer, got ${chunkSize}`,
      );
    }
    this.chunkSizeBytes = chunkSize;
    this.clock = options.clock ?? (() => new Date().toISOString());
  }

  private cloneRecord(record: OfflineMediaRecord): OfflineMediaRecord {
    return { ...record };
  }

  private isRecordRevoked(record: OfflineMediaRecord): boolean {
    return record.state === 'revoked';
  }

  private getOrCreateEpochKey(userId: string, sessionEpoch: number): string {
    const scopeKey = makeScopeKey(userId, sessionEpoch);
    if (this.revokedScopes.has(scopeKey)) {
      throw new OfflineMediaError(
        'E_OFFLINE_KEY_REVOKED',
        `Encryption key for ${scopeKey} has been revoked`,
      );
    }
    let keyMaterial = this.epochKeys.get(scopeKey);
    if (!keyMaterial) {
      this.keyCounter += 1;
      keyMaterial = `fom-key:${userId}:e${sessionEpoch}:s${this.keyCounter}`;
      this.epochKeys.set(scopeKey, keyMaterial);
    }
    return keyMaterial;
  }

  private validateRequest(request: OfflineDownloadRequest): void {
    if (!request.mediaId || request.mediaId.trim().length === 0) {
      throw new OfflineMediaError('E_OFFLINE_INVALID_REQUEST', 'mediaId is required');
    }
    if (!request.url || request.url.trim().length === 0) {
      throw new OfflineMediaError('E_OFFLINE_INVALID_REQUEST', 'url is required');
    }
    if (!request.userId || request.userId.trim().length === 0) {
      throw new OfflineMediaError('E_OFFLINE_INVALID_REQUEST', 'userId is required');
    }
    if (!Number.isInteger(request.sessionEpoch) || request.sessionEpoch < 0) {
      throw new OfflineMediaError(
        'E_OFFLINE_INVALID_REQUEST',
        'sessionEpoch must be a non-negative integer',
      );
    }
    if (request.policy === 'private') {
      if (!request.authToken || request.authToken.trim().length === 0) {
        throw new OfflineMediaError(
          'E_OFFLINE_AUTH_REQUIRED',
          `Private offline download for ${request.mediaId} requires a non-empty authToken`,
        );
      }
    }
  }

  enqueue(request: OfflineDownloadRequest): OfflineMediaRecord {
    this.validateRequest(request);
    if (request.policy === 'private') {
      this.getOrCreateEpochKey(request.userId, request.sessionEpoch);
    }

    const now = this.clock();
    const record: OfflineMediaRecord = {
      mediaId: request.mediaId,
      policy: request.policy,
      userId: request.userId,
      sessionEpoch: request.sessionEpoch,
      requiresVip: request.requiresVip ?? false,
      state: 'queued',
      bytesDownloaded: 0,
      totalBytes: request.totalBytes ?? 0,
      encrypted: request.policy === 'private',
      updatedAt: now,
    };

    const entry: StoredMediaEntry = {
      request: { ...request },
      record,
      chunks: [],
      pauseRequested: false,
    };

    this.entries.set(request.mediaId, entry);
    return this.cloneRecord(record);
  }

  async download(request: OfflineDownloadRequest): Promise<OfflineMediaRecord> {
    this.enqueue(request);
    return this.runDownloadLoop(request.mediaId);
  }

  pause(mediaId: string): OfflineMediaRecord {
    const entry = this.entries.get(mediaId);
    if (!entry) {
      throw new OfflineMediaError('E_OFFLINE_NOT_FOUND', `Offline media ${mediaId} not found`);
    }
    entry.pauseRequested = true;
    if (entry.record.state === 'downloading' || entry.record.state === 'queued') {
      entry.record.state = 'paused';
      entry.record.updatedAt = this.clock();
    }
    return this.cloneRecord(entry.record);
  }

  async resume(mediaId: string): Promise<OfflineMediaRecord> {
    const entry = this.entries.get(mediaId);
    if (!entry) {
      throw new OfflineMediaError('E_OFFLINE_NOT_FOUND', `Offline media ${mediaId} not found`);
    }
    if (entry.record.state === 'revoked') {
      throw new OfflineMediaError(
        'E_OFFLINE_KEY_REVOKED',
        `Offline media ${mediaId} has been revoked and cannot be resumed`,
      );
    }
    if (entry.record.state === 'completed') {
      return this.cloneRecord(entry.record);
    }
    entry.pauseRequested = false;
    return this.runDownloadLoop(mediaId);
  }

  private async runDownloadLoop(mediaId: string): Promise<OfflineMediaRecord> {
    const entry = this.entries.get(mediaId);
    if (!entry) {
      throw new OfflineMediaError('E_OFFLINE_NOT_FOUND', `Offline media ${mediaId} not found`);
    }

    const { request, record } = entry;
    let keyMaterial: string | undefined;
    if (record.policy === 'private') {
      keyMaterial = this.getOrCreateEpochKey(record.userId, record.sessionEpoch);
    }

    record.state = 'downloading';
    record.updatedAt = this.clock();

    try {
      while (true) {
        if (entry.pauseRequested) {
          record.state = 'paused';
          record.updatedAt = this.clock();
          return this.cloneRecord(record);
        }

        const startByte = record.bytesDownloaded;
        const endByte =
          record.totalBytes > 0
            ? Math.min(startByte + this.chunkSizeBytes - 1, record.totalBytes - 1)
            : startByte + this.chunkSizeBytes - 1;

        if (record.totalBytes > 0 && startByte >= record.totalBytes) {
          record.state = 'completed';
          record.updatedAt = this.clock();
          return this.cloneRecord(record);
        }

        const headers: Record<string, string> = {
          Range: `bytes=${startByte}-${endByte}`,
        };
        if (record.policy === 'private' && request.authToken) {
          headers['Authorization'] = `Bearer ${request.authToken}`;
          headers['X-Foundation-Video-Token'] = request.authToken;
        }

        const response = await this.fetcher.fetchRange(request.url, startByte, endByte, headers);

        // If revoked while request was in flight, abort immediately without storing
        if (this.isRecordRevoked(record)) {
          throw new OfflineMediaError(
            'E_OFFLINE_KEY_REVOKED',
            `Offline media ${mediaId} was revoked during download`,
          );
        }

        if (response.totalBytes < 0) {
          throw new OfflineMediaError(
            'E_OFFLINE_FETCH_FAILED',
            `Invalid totalBytes ${response.totalBytes} for ${mediaId}`,
          );
        }

        record.totalBytes = response.totalBytes;

        let newBytes: Uint8Array;
        if (response.status === 200) {
          newBytes =
            startByte > 0 ? response.chunk.subarray(startByte) : new Uint8Array(response.chunk);
        } else {
          newBytes = new Uint8Array(response.chunk);
        }

        if (newBytes.byteLength === 0 && record.bytesDownloaded < record.totalBytes) {
          throw new OfflineMediaError(
            'E_OFFLINE_FETCH_FAILED',
            `Empty range chunk received at offset ${startByte} for ${mediaId}`,
          );
        }

        if (newBytes.byteLength > 0) {
          if (record.policy === 'private') {
            if (!keyMaterial) {
              throw new OfflineMediaError(
                'E_OFFLINE_KEY_REVOKED',
                `Missing encryption key for ${mediaId}`,
              );
            }
            entry.chunks.push(this.cipher.encrypt(newBytes, keyMaterial));
          } else {
            entry.chunks.push(newBytes);
          }
          record.bytesDownloaded += newBytes.byteLength;
          record.updatedAt = this.clock();
        }

        if (record.bytesDownloaded >= record.totalBytes) {
          record.state = 'completed';
          record.updatedAt = this.clock();
          return this.cloneRecord(record);
        }

        if (entry.pauseRequested) {
          record.state = 'paused';
          record.updatedAt = this.clock();
          return this.cloneRecord(record);
        }
      }
    } catch (err) {
      if (!this.isRecordRevoked(record)) {
        record.state = 'failed';
        record.updatedAt = this.clock();
      }
      throw err;
    }
  }

  openForPlayback(mediaId: string, context: OfflinePlaybackContext): Uint8Array {
    const entry = this.entries.get(mediaId);
    if (!entry) {
      throw new OfflineMediaError('E_OFFLINE_NOT_FOUND', `Offline media ${mediaId} not found`);
    }

    const { record } = entry;

    if (record.policy === 'private') {
      if (record.userId !== context.userId) {
        throw new OfflineMediaError(
          'E_OFFLINE_USER_MISMATCH',
          `Offline media ${mediaId} belongs to another user`,
        );
      }

      const scopeKey = makeScopeKey(record.userId, record.sessionEpoch);
      const keyMaterial = this.epochKeys.get(scopeKey);
      if (
        record.state === 'revoked' ||
        this.revokedScopes.has(scopeKey) ||
        !keyMaterial ||
        record.sessionEpoch !== context.sessionEpoch
      ) {
        throw new OfflineMediaError(
          'E_OFFLINE_KEY_REVOKED',
          `Encryption key for offline media ${mediaId} has been revoked`,
        );
      }

      if (record.requiresVip && context.tier !== 'vip') {
        throw new OfflineMediaError(
          'E_OFFLINE_VIP_REQUIRED',
          `VIP entitlement required to play offline media ${mediaId}`,
        );
      }

      if (record.state !== 'completed') {
        throw new OfflineMediaError(
          'E_OFFLINE_INCOMPLETE',
          `Offline media ${mediaId} is not completed (state=${record.state})`,
        );
      }

      const decryptedChunks = entry.chunks.map((chunk) => this.cipher.decrypt(chunk, keyMaterial));
      return concatChunks(decryptedChunks);
    }

    // Public policy
    if (record.requiresVip && context.tier !== 'vip') {
      throw new OfflineMediaError(
        'E_OFFLINE_VIP_REQUIRED',
        `VIP entitlement required to play offline media ${mediaId}`,
      );
    }
    if (record.state !== 'completed') {
      throw new OfflineMediaError(
        'E_OFFLINE_INCOMPLETE',
        `Offline media ${mediaId} is not completed (state=${record.state})`,
      );
    }
    return concatChunks(entry.chunks);
  }

  revokeForUserSwitch(nextUserId: string, nextEpoch: number): number {
    const nextScope = makeScopeKey(nextUserId, nextEpoch);
    for (const scopeKey of [...this.epochKeys.keys()]) {
      if (scopeKey !== nextScope) {
        this.epochKeys.delete(scopeKey);
        this.revokedScopes.add(scopeKey);
      }
    }

    let revokedCount = 0;
    const now = this.clock();
    for (const entry of this.entries.values()) {
      if (entry.record.policy !== 'private') {
        continue;
      }
      const entryScope = makeScopeKey(entry.record.userId, entry.record.sessionEpoch);
      if (entryScope !== nextScope) {
        this.revokedScopes.add(entryScope);
        entry.record.state = 'revoked';
        entry.record.updatedAt = now;
        entry.chunks = [];
        entry.pauseRequested = true;
        revokedCount += 1;
      }
    }
    return revokedCount;
  }

  revokeVipEntitlement(userId: string): number {
    let revokedCount = 0;
    const now = this.clock();
    const touchedScopes = new Set<string>();

    for (const entry of this.entries.values()) {
      if (
        entry.record.policy === 'private' &&
        entry.record.userId === userId &&
        entry.record.requiresVip
      ) {
        const scopeKey = makeScopeKey(entry.record.userId, entry.record.sessionEpoch);
        touchedScopes.add(scopeKey);
        entry.record.state = 'revoked';
        entry.record.updatedAt = now;
        entry.chunks = [];
        entry.pauseRequested = true;
        revokedCount += 1;
      }
    }

    // Destroy key material for touched scopes that no longer have active non-VIP private entries
    for (const scopeKey of touchedScopes) {
      let hasActiveNonVip = false;
      for (const entry of this.entries.values()) {
        if (
          entry.record.policy === 'private' &&
          makeScopeKey(entry.record.userId, entry.record.sessionEpoch) === scopeKey &&
          entry.record.state !== 'revoked'
        ) {
          hasActiveNonVip = true;
          break;
        }
      }
      if (!hasActiveNonVip) {
        this.epochKeys.delete(scopeKey);
        this.revokedScopes.add(scopeKey);
      }
    }

    return revokedCount;
  }

  getRecord(mediaId: string): OfflineMediaRecord | undefined {
    const entry = this.entries.get(mediaId);
    return entry ? this.cloneRecord(entry.record) : undefined;
  }

  listRecords(): OfflineMediaRecord[] {
    return [...this.entries.values()].map((entry) => this.cloneRecord(entry.record));
  }

  getStoredBytes(mediaId: string): Uint8Array | undefined {
    const entry = this.entries.get(mediaId);
    if (!entry) {
      return undefined;
    }
    return concatChunks(entry.chunks);
  }
}
