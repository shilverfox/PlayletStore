import type {
  ChunkedUploadOptions,
  ChunkedUploadResult,
  ChunkUploadTransport,
  MediaCompressor,
  MediaErrorCode,
  MediaPermissionChecker,
  MediaPickerAndUploaderOptions,
  MediaPickerDriver,
  PickedMediaAsset,
  PickMediaOptions,
  PickMediaResult,
} from './types.ts';

export const ALLOWED_MEDIA_MIMES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'video/mp4',
] as const;

const DEFAULT_MAX_BYTES = 50 * 1024 * 1024; // 50 MiB
const DEFAULT_CHUNK_SIZE_BYTES = 256 * 1024; // 256 KiB
const DEFAULT_MAX_RETRIES_PER_CHUNK = 3;

interface ActiveUploadHandle {
  uploadId: string;
  userId: string;
  sessionEpoch: number;
  aborted: boolean;
}

function normalizeMime(mimeType: string): string {
  return mimeType.trim().toLowerCase();
}

function resolveAssetSize(asset: PickedMediaAsset): number {
  if (asset.bytes !== undefined) {
    return asset.bytes.byteLength;
  }
  return asset.sizeBytes;
}

export class MediaPickerAndUploader {
  private readonly permissionChecker: MediaPermissionChecker;
  private readonly pickerDriver: MediaPickerDriver;
  private readonly compressor: MediaCompressor | undefined;
  private readonly uploadTransport: ChunkUploadTransport | undefined;
  private readonly allowedMimes: Set<string>;
  private readonly defaultMaxBytes: number;
  private readonly defaultChunkSizeBytes: number;
  private readonly defaultMaxRetriesPerChunk: number;

  private currentSessionEpoch = 0;
  private uploadCounter = 0;
  private readonly activeUploads = new Map<string, ActiveUploadHandle>();
  private readonly resumeOffsets = new Map<string, number>();

  constructor(options: MediaPickerAndUploaderOptions) {
    this.permissionChecker = options.permissionChecker;
    this.pickerDriver = options.pickerDriver;
    this.compressor = options.compressor;
    this.uploadTransport = options.uploadTransport;
    this.allowedMimes = new Set(
      (options.allowedMimes ?? ALLOWED_MEDIA_MIMES).map(normalizeMime),
    );
    this.defaultMaxBytes = options.defaultMaxBytes ?? DEFAULT_MAX_BYTES;
    this.defaultChunkSizeBytes = options.defaultChunkSizeBytes ?? DEFAULT_CHUNK_SIZE_BYTES;
    this.defaultMaxRetriesPerChunk =
      options.defaultMaxRetriesPerChunk ?? DEFAULT_MAX_RETRIES_PER_CHUNK;
  }

  get sessionEpoch(): number {
    return this.currentSessionEpoch;
  }

  isAllowedMime(mimeType: string): boolean {
    return this.allowedMimes.has(normalizeMime(mimeType));
  }

  async pickMedia(options: PickMediaOptions): Promise<PickMediaResult> {
    const permission = await this.permissionChecker.check(options.source);
    if (permission !== 'granted') {
      return {
        ok: false,
        errorCode: 'E_MEDIA_PERMISSION_DENIED',
        message: `Permission denied for media source "${options.source}" (status: ${permission})`,
      };
    }

    const picked = await this.pickerDriver.pick({
      source: options.source,
      kind: options.kind,
    });

    if (picked === null) {
      return {
        ok: false,
        errorCode: 'E_MEDIA_UPLOAD_ABORTED',
        message: 'Media selection was cancelled',
      };
    }

    if (!this.isAllowedMime(picked.mimeType)) {
      return {
        ok: false,
        errorCode: 'E_MEDIA_UNSUPPORTED_MIME',
        message: `Unsupported MIME type "${picked.mimeType}"`,
      };
    }

    let asset: PickedMediaAsset = {
      ...picked,
      mimeType: normalizeMime(picked.mimeType),
    };

    if (options.compress !== undefined && this.compressor !== undefined) {
      const compressed = await this.compressor.compress(asset, options.compress);
      if (!this.isAllowedMime(compressed.mimeType)) {
        return {
          ok: false,
          errorCode: 'E_MEDIA_UNSUPPORTED_MIME',
          message: `Unsupported MIME type after compression "${compressed.mimeType}"`,
        };
      }
      asset = {
        ...compressed,
        mimeType: normalizeMime(compressed.mimeType),
      };
    }

    const maxBytes = options.maxBytes ?? options.compress?.maxBytes ?? this.defaultMaxBytes;
    const effectiveSize = resolveAssetSize(asset);
    if (maxBytes > 0 && effectiveSize > maxBytes) {
      return {
        ok: false,
        errorCode: 'E_MEDIA_TOO_LARGE',
        message: `Media asset size (${effectiveSize} bytes) exceeds maximum allowed (${maxBytes} bytes)`,
      };
    }

    return {
      ok: true,
      asset,
    };
  }

  async uploadChunked(
    asset: PickedMediaAsset,
    options: ChunkedUploadOptions,
  ): Promise<ChunkedUploadResult> {
    const uploadId = options.uploadId ?? `upload-${++this.uploadCounter}`;
    const bytes = asset.bytes ?? new Uint8Array(Math.max(0, asset.sizeBytes));
    const totalBytes = bytes.byteLength;

    if (typeof options.authToken !== 'string' || options.authToken.trim().length === 0) {
      return this.failUpload(
        uploadId,
        0,
        totalBytes,
        'E_MEDIA_AUTH_REQUIRED',
        'Non-empty authToken is required for chunked upload',
      );
    }

    if (!this.isAllowedMime(asset.mimeType)) {
      return this.failUpload(
        uploadId,
        0,
        totalBytes,
        'E_MEDIA_UNSUPPORTED_MIME',
        `Unsupported MIME type "${asset.mimeType}"`,
      );
    }

    if (this.defaultMaxBytes > 0 && totalBytes > this.defaultMaxBytes) {
      return this.failUpload(
        uploadId,
        0,
        totalBytes,
        'E_MEDIA_TOO_LARGE',
        `Media asset size (${totalBytes} bytes) exceeds maximum allowed (${this.defaultMaxBytes} bytes)`,
      );
    }

    if (options.sessionEpoch < this.currentSessionEpoch) {
      return this.failUpload(
        uploadId,
        0,
        totalBytes,
        'E_MEDIA_UPLOAD_ABORTED',
        `Stale session epoch ${options.sessionEpoch} (current: ${this.currentSessionEpoch})`,
      );
    }

    if (options.sessionEpoch > this.currentSessionEpoch) {
      this.currentSessionEpoch = options.sessionEpoch;
    }

    if (this.uploadTransport === undefined) {
      return this.failUpload(
        uploadId,
        0,
        totalBytes,
        'E_MEDIA_CHUNK_FAILED',
        'No uploadTransport configured',
      );
    }

    const handle: ActiveUploadHandle = {
      uploadId,
      userId: options.userId,
      sessionEpoch: options.sessionEpoch,
      aborted: false,
    };
    this.activeUploads.set(uploadId, handle);

    const resumeKey = `${options.userId}::${uploadId}`;
    let offset = this.resumeOffsets.get(resumeKey) ?? 0;

    try {
      if (this.uploadTransport.queryResumeOffset !== undefined) {
        const remoteOffset = await this.uploadTransport.queryResumeOffset(
          uploadId,
          options.userId,
          options.authToken,
        );
        if (this.isUploadAborted(handle)) {
          return this.failUpload(
            uploadId,
            offset,
            totalBytes,
            'E_MEDIA_UPLOAD_ABORTED',
            'Upload aborted due to user/session switch',
          );
        }
        if (Number.isFinite(remoteOffset) && remoteOffset > offset) {
          offset = Math.min(totalBytes, Math.max(0, Math.floor(remoteOffset)));
          this.resumeOffsets.set(resumeKey, offset);
        }
      }

      const chunkSize = Math.max(1, Math.floor(options.chunkSizeBytes ?? this.defaultChunkSizeBytes));
      const maxRetries = Math.max(
        0,
        Math.floor(options.maxRetriesPerChunk ?? this.defaultMaxRetriesPerChunk),
      );
      let remoteUrl: string | undefined;

      while (offset < totalBytes) {
        if (this.isUploadAborted(handle)) {
          return this.failUpload(
            uploadId,
            offset,
            totalBytes,
            'E_MEDIA_UPLOAD_ABORTED',
            'Upload aborted due to user/session switch',
          );
        }

        const end = Math.min(totalBytes, offset + chunkSize);
        const chunkData = bytes.subarray(offset, end);
        const chunkIndex = Math.floor(offset / chunkSize);

        let chunkSucceeded = false;
        let lastErrorMessage = 'Chunk upload failed';

        for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
          if (this.isUploadAborted(handle)) {
            return this.failUpload(
              uploadId,
              offset,
              totalBytes,
              'E_MEDIA_UPLOAD_ABORTED',
              'Upload aborted due to user/session switch',
            );
          }

          try {
            const response = await this.uploadTransport.uploadChunk({
              uploadId,
              userId: options.userId,
              sessionEpoch: options.sessionEpoch,
              authToken: options.authToken,
              assetId: asset.assetId,
              mimeType: normalizeMime(asset.mimeType),
              chunkIndex,
              offsetBytes: offset,
              totalBytes,
              data: chunkData,
            });

            if (this.isUploadAborted(handle)) {
              return this.failUpload(
                uploadId,
                offset,
                totalBytes,
                'E_MEDIA_UPLOAD_ABORTED',
                'Upload aborted due to user/session switch',
              );
            }

            if (response.ok) {
              chunkSucceeded = true;
              if (response.remoteUrl !== undefined) {
                remoteUrl = response.remoteUrl;
              }
              break;
            }

            lastErrorMessage = response.message ?? `Chunk ${chunkIndex} rejected by server`;
            if (response.retryable === false) {
              break;
            }
          } catch (err) {
            if (this.isUploadAborted(handle)) {
              return this.failUpload(
                uploadId,
                offset,
                totalBytes,
                'E_MEDIA_UPLOAD_ABORTED',
                'Upload aborted due to user/session switch',
              );
            }
            lastErrorMessage = err instanceof Error ? err.message : String(err);
          }
        }

        if (!chunkSucceeded) {
          return this.failUpload(
            uploadId,
            offset,
            totalBytes,
            'E_MEDIA_CHUNK_FAILED',
            lastErrorMessage,
          );
        }

        offset = end;
        this.resumeOffsets.set(resumeKey, offset);

        if (options.onProgress !== undefined) {
          const percent =
            totalBytes === 0 ? 100 : Math.min(100, Math.round((offset / totalBytes) * 100));
          options.onProgress({
            uploadedBytes: offset,
            totalBytes,
            percent,
          });
        }
      }

      if (this.isUploadAborted(handle)) {
        return this.failUpload(
          uploadId,
          offset,
          totalBytes,
          'E_MEDIA_UPLOAD_ABORTED',
          'Upload aborted due to user/session switch',
        );
      }

      if (this.uploadTransport.finalizeUpload !== undefined) {
        const finalRes = await this.uploadTransport.finalizeUpload({
          uploadId,
          userId: options.userId,
          sessionEpoch: options.sessionEpoch,
          authToken: options.authToken,
          assetId: asset.assetId,
          mimeType: normalizeMime(asset.mimeType),
          totalBytes,
        });

        if (this.isUploadAborted(handle)) {
          return this.failUpload(
            uploadId,
            offset,
            totalBytes,
            'E_MEDIA_UPLOAD_ABORTED',
            'Upload aborted due to user/session switch',
          );
        }

        if (!finalRes.ok) {
          return this.failUpload(
            uploadId,
            offset,
            totalBytes,
            'E_MEDIA_CHUNK_FAILED',
            finalRes.message ?? 'Upload finalization failed',
          );
        }
        if (finalRes.remoteUrl !== undefined) {
          remoteUrl = finalRes.remoteUrl;
        }
      }

      this.resumeOffsets.delete(resumeKey);
      const result: ChunkedUploadResult = {
        ok: true,
        uploadId,
        uploadedBytes: offset,
        totalBytes,
      };
      if (remoteUrl !== undefined) {
        result.remoteUrl = remoteUrl;
      }
      return result;
    } finally {
      this.activeUploads.delete(uploadId);
    }
  }

  cancelForUserSwitch(nextEpoch: number): number {
    if (nextEpoch > this.currentSessionEpoch) {
      this.currentSessionEpoch = nextEpoch;
    } else {
      this.currentSessionEpoch += 1;
    }

    let cancelledCount = 0;
    for (const handle of this.activeUploads.values()) {
      if (!handle.aborted) {
        handle.aborted = true;
        cancelledCount += 1;
        if (this.uploadTransport?.abortUpload !== undefined) {
          void this.uploadTransport.abortUpload(handle.uploadId);
        }
      }
    }

    this.resumeOffsets.clear();
    return cancelledCount;
  }

  private isUploadAborted(handle: ActiveUploadHandle): boolean {
    return handle.aborted || handle.sessionEpoch !== this.currentSessionEpoch;
  }

  private failUpload(
    uploadId: string,
    uploadedBytes: number,
    totalBytes: number,
    errorCode: MediaErrorCode,
    message: string,
  ): ChunkedUploadResult {
    return {
      ok: false,
      uploadId,
      uploadedBytes,
      totalBytes,
      errorCode,
      message,
    };
  }
}
