import { photoAccessHelper } from '@kit.MediaLibraryKit';

export const ALLOWED_MEDIA_MIMES: readonly string[] = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'video/mp4',
];

export const E_MEDIA_PERMISSION_DENIED = 'E_MEDIA_PERMISSION_DENIED';
export const E_MEDIA_UNSUPPORTED_MIME = 'E_MEDIA_UNSUPPORTED_MIME';
export const E_MEDIA_TOO_LARGE = 'E_MEDIA_TOO_LARGE';
export const E_MEDIA_UPLOAD_ABORTED = 'E_MEDIA_UPLOAD_ABORTED';
export const E_MEDIA_AUTH_REQUIRED = 'E_MEDIA_AUTH_REQUIRED';
export const E_MEDIA_CHUNK_FAILED = 'E_MEDIA_CHUNK_FAILED';

export interface MediaValidationResult {
  ok: boolean;
  errorCode?: string;
  message?: string;
}

export interface MediaPickResult {
  ok: boolean;
  uris?: string[];
  errorCode?: string;
  message?: string;
}

/**
 * HarmonyOS Next unified media picker & upload isolation bridge for @foundation/media-picker.
 *
 * - Uses @kit.MediaLibraryKit PhotoViewPicker for media selection.
 * - Enforces permission gating, MIME allowlist, and maxBytes guard.
 * - Atomically cancels active uploads and clears resume offsets on cancelForUserSwitch(epoch).
 */
export class FoundationMediaPickerBridge {
  private readonly defaultMaxBytes: number;
  private readonly allowedMimes: Set<string>;
  private currentSessionEpoch: number = 0;
  private readonly activeUploads: Map<string, number> = new Map();
  private readonly resumeOffsets: Map<string, number> = new Map();
  private readonly permissionChecker: (source: 'camera' | 'photos') => boolean;

  constructor(
    permissionChecker: (source: 'camera' | 'photos') => boolean = () => true,
    defaultMaxBytes: number = 50 * 1024 * 1024,
  ) {
    this.permissionChecker = permissionChecker;
    this.defaultMaxBytes = defaultMaxBytes;
    this.allowedMimes = new Set(ALLOWED_MEDIA_MIMES);
  }

  getSessionEpoch(): number {
    return this.currentSessionEpoch;
  }

  validateAsset(
    mimeType: string,
    sizeBytes: number,
    maxBytes: number = this.defaultMaxBytes,
  ): MediaValidationResult {
    const normalized = mimeType.trim().toLowerCase();
    if (!this.allowedMimes.has(normalized)) {
      return {
        ok: false,
        errorCode: E_MEDIA_UNSUPPORTED_MIME,
        message: `Unsupported MIME type: ${mimeType}`,
      };
    }
    if (maxBytes > 0 && sizeBytes > maxBytes) {
      return {
        ok: false,
        errorCode: E_MEDIA_TOO_LARGE,
        message: `Asset size (${sizeBytes} bytes) exceeds maxBytes (${maxBytes})`,
      };
    }
    return { ok: true };
  }

  async pickFromPhotos(kind: 'image' | 'video'): Promise<MediaPickResult> {
    if (!this.permissionChecker('photos')) {
      return {
        ok: false,
        errorCode: E_MEDIA_PERMISSION_DENIED,
        message: 'Photos permission denied',
      };
    }

    const selectOptions = new photoAccessHelper.PhotoSelectOptions();
    selectOptions.MIMEType =
      kind === 'video'
        ? photoAccessHelper.PhotoViewMIMETypes.VIDEO_TYPE
        : photoAccessHelper.PhotoViewMIMETypes.IMAGE_TYPE;
    selectOptions.maxSelectNumber = 1;

    const picker = new photoAccessHelper.PhotoViewPicker();
    const result = await picker.select(selectOptions);
    return {
      ok: true,
      uris: result.photoUris,
    };
  }

  registerUpload(uploadId: string, epoch: number): MediaValidationResult {
    if (epoch < this.currentSessionEpoch) {
      return {
        ok: false,
        errorCode: E_MEDIA_UPLOAD_ABORTED,
        message: `Stale session epoch ${epoch} (current: ${this.currentSessionEpoch})`,
      };
    }
    if (epoch > this.currentSessionEpoch) {
      this.currentSessionEpoch = epoch;
    }
    this.activeUploads.set(uploadId, epoch);
    return { ok: true };
  }

  isUploadActive(uploadId: string, epoch: number): boolean {
    return this.activeUploads.get(uploadId) === epoch && this.currentSessionEpoch === epoch;
  }

  cancelForUserSwitch(epoch: number): number {
    this.currentSessionEpoch =
      epoch > this.currentSessionEpoch ? epoch : this.currentSessionEpoch + 1;
    const cancelled = this.activeUploads.size;
    this.activeUploads.clear();
    this.resumeOffsets.clear();
    return cancelled;
  }
}
