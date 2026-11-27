export type ShareChannel =
  | 'system_sheet'
  | 'wechat_session'
  | 'wechat_timeline'
  | 'copy_link'
  | 'save_poster';

export type ShareErrorCode =
  | 'E_SHARE_UNSAFE_URL'
  | 'E_SHARE_PHOTOS_PERMISSION_DENIED'
  | 'E_SHARE_CANCELLED'
  | 'E_SHARE_INVALID_PAYLOAD';

export interface SharePayload {
  title: string;
  text: string;
  url?: string;
  deepLinkUri?: string;
  posterImageUri?: string;
  channel: ShareChannel;
}

export interface ShareResult {
  ok: boolean;
  channel: ShareChannel;
  completed?: boolean;
  errorCode?: ShareErrorCode;
  message?: string;
}

export interface SharePermissionChecker {
  checkPhotosPermission(): Promise<'granted' | 'denied'>;
}

export interface ShareNativeBridge {
  share(payload: SharePayload): Promise<{ completed: boolean; cancelled?: boolean }>;
  copyToClipboard(text: string): Promise<void>;
  savePosterToGallery(posterImageUri: string): Promise<void>;
}

export interface PlayletShareCardInput {
  playletId: string;
  title: string;
  episode: number;
  inviterTag?: string;
  posterImageUri?: string;
  landingOrigin?: string;
  channel?: ShareChannel;
}

export interface PlayletShareCard extends SharePayload {
  playletId: string;
  episode: number;
  url: string;
  deepLinkUri: string;
  inviterTag?: string;
}
