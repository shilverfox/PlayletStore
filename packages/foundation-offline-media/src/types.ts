export type OfflineMediaPolicy = 'public' | 'private';

export type OfflineDownloadState =
  | 'queued'
  | 'downloading'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'revoked';

export type OfflinePlaybackTier = 'free' | 'vip';

export type OfflineMediaErrorCode =
  | 'E_OFFLINE_AUTH_REQUIRED'
  | 'E_OFFLINE_USER_MISMATCH'
  | 'E_OFFLINE_KEY_REVOKED'
  | 'E_OFFLINE_VIP_REQUIRED'
  | 'E_OFFLINE_NOT_FOUND'
  | 'E_OFFLINE_INCOMPLETE'
  | 'E_OFFLINE_INVALID_REQUEST'
  | 'E_OFFLINE_FETCH_FAILED';

export interface OfflineDownloadRequest {
  mediaId: string;
  url: string;
  policy: OfflineMediaPolicy;
  userId: string;
  sessionEpoch: number;
  requiresVip?: boolean;
  authToken?: string;
  totalBytes?: number;
}

export interface OfflineMediaRecord {
  mediaId: string;
  policy: OfflineMediaPolicy;
  userId: string;
  sessionEpoch: number;
  requiresVip: boolean;
  state: OfflineDownloadState;
  bytesDownloaded: number;
  totalBytes: number;
  encrypted: boolean;
  updatedAt: string;
}

export interface RangeChunkResponse {
  status: 200 | 206;
  chunk: Uint8Array;
  totalBytes: number;
}

export interface OfflineRangeFetcher {
  fetchRange(
    url: string,
    startByte: number,
    endByte: number,
    headers: Record<string, string>,
  ): Promise<RangeChunkResponse>;
}

export interface OfflineCipherAdapter {
  encrypt(plaintext: Uint8Array, keyMaterial: string): Uint8Array;
  decrypt(ciphertext: Uint8Array, keyMaterial: string): Uint8Array;
}

export interface OfflinePlaybackContext {
  userId: string;
  sessionEpoch: number;
  tier: OfflinePlaybackTier;
}

export interface OfflineMediaManagerOptions {
  fetcher: OfflineRangeFetcher;
  cipher?: OfflineCipherAdapter;
  chunkSizeBytes?: number;
  clock?: () => string;
}

export class OfflineMediaError extends Error {
  readonly errorCode: OfflineMediaErrorCode;

  constructor(errorCode: OfflineMediaErrorCode, message: string) {
    super(message);
    this.name = 'OfflineMediaError';
    this.errorCode = errorCode;
  }
}
