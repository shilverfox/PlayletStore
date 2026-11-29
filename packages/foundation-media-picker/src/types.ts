export type MediaPickSource = 'camera' | 'photos';

export type MediaKind = 'image' | 'video';

export type MediaPermissionStatus = 'granted' | 'denied' | 'restricted' | 'undetermined';

export type MediaErrorCode =
  | 'E_MEDIA_PERMISSION_DENIED'
  | 'E_MEDIA_UNSUPPORTED_MIME'
  | 'E_MEDIA_TOO_LARGE'
  | 'E_MEDIA_UPLOAD_ABORTED'
  | 'E_MEDIA_AUTH_REQUIRED'
  | 'E_MEDIA_CHUNK_FAILED';

export interface PickedMediaAsset {
  assetId: string;
  uri: string;
  mimeType: string;
  kind: MediaKind;
  sizeBytes: number;
  width?: number;
  height?: number;
  bytes?: Uint8Array;
}

export interface CompressionOptions {
  maxBytes?: number;
  quality?: number;
  maxWidth?: number;
}

export interface PickMediaOptions {
  source: MediaPickSource;
  kind: MediaKind;
  maxBytes?: number;
  compress?: CompressionOptions;
}

export interface PickMediaResult {
  ok: boolean;
  asset?: PickedMediaAsset;
  errorCode?: MediaErrorCode;
  message?: string;
}

export interface ChunkedUploadProgress {
  uploadedBytes: number;
  totalBytes: number;
  percent: number;
}

export interface ChunkedUploadOptions {
  uploadId?: string;
  userId: string;
  sessionEpoch: number;
  authToken: string;
  chunkSizeBytes?: number;
  maxRetriesPerChunk?: number;
  onProgress?: (p: ChunkedUploadProgress) => void;
}

export interface ChunkedUploadResult {
  ok: boolean;
  uploadId: string;
  remoteUrl?: string;
  uploadedBytes: number;
  totalBytes: number;
  errorCode?: MediaErrorCode;
  message?: string;
}

export interface MediaPermissionChecker {
  check(source: MediaPickSource): MediaPermissionStatus | Promise<MediaPermissionStatus>;
}

export interface MediaPickerDriver {
  pick(request: { source: MediaPickSource; kind: MediaKind }): Promise<PickedMediaAsset | null>;
}

export interface MediaCompressor {
  compress(asset: PickedMediaAsset, options: CompressionOptions): Promise<PickedMediaAsset>;
}

export interface ChunkUploadRequest {
  uploadId: string;
  userId: string;
  sessionEpoch: number;
  authToken: string;
  assetId: string;
  mimeType: string;
  chunkIndex: number;
  offsetBytes: number;
  totalBytes: number;
  data: Uint8Array;
}

export interface ChunkUploadResponse {
  ok: boolean;
  remoteUrl?: string;
  retryable?: boolean;
  message?: string;
}

export interface ChunkUploadTransport {
  queryResumeOffset?(uploadId: string, userId: string, authToken: string): Promise<number>;
  uploadChunk(request: ChunkUploadRequest): Promise<ChunkUploadResponse>;
  finalizeUpload?(request: {
    uploadId: string;
    userId: string;
    sessionEpoch: number;
    authToken: string;
    assetId: string;
    mimeType: string;
    totalBytes: number;
  }): Promise<{ ok: boolean; remoteUrl?: string; message?: string }>;
  abortUpload?(uploadId: string): Promise<void> | void;
}

export interface MediaPickerAndUploaderOptions {
  permissionChecker: MediaPermissionChecker;
  pickerDriver: MediaPickerDriver;
  compressor?: MediaCompressor;
  uploadTransport?: ChunkUploadTransport;
  allowedMimes?: readonly string[];
  defaultMaxBytes?: number;
  defaultChunkSizeBytes?: number;
  defaultMaxRetriesPerChunk?: number;
}
