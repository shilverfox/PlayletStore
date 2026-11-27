import type {
  PlayletShareCard,
  PlayletShareCardInput,
  ShareChannel,
  ShareErrorCode,
  ShareNativeBridge,
  SharePayload,
  SharePermissionChecker,
  ShareResult,
} from './types.ts';

const VALID_SHARE_CHANNELS: ReadonlySet<ShareChannel> = new Set([
  'system_sheet',
  'wechat_session',
  'wechat_timeline',
  'copy_link',
  'save_poster',
]);

const ALLOWED_SHARE_PROTOCOLS: ReadonlySet<string> = new Set([
  'https:',
  'http:',
  'playletstore:',
]);

const SENSITIVE_QUERY_PARAMS: ReadonlySet<string> = new Set([
  'token',
  'accesstoken',
  'access_token',
  'refreshtoken',
  'refresh_token',
  'password',
  'passwd',
  'authorization',
  'secret',
  'client_secret',
  'clientsecret',
  'apikey',
  'api_key',
]);

const DEFAULT_LANDING_ORIGIN = 'https://share.playletstore.com';

export class ShareError extends Error {
  readonly errorCode: ShareErrorCode;

  constructor(errorCode: ShareErrorCode, message: string) {
    super(`${errorCode}: ${message}`);
    this.name = 'ShareError';
    this.errorCode = errorCode;
  }
}

/**
 * Validates and sanitizes a URL before it can be shared externally:
 * - Rejects dangerous schemes such as `javascript:` and `file://` (allows only `https:`, `http:`, `playletstore:`).
 * - Strips embedded URL credentials (`user:pass@`).
 * - Strips sensitive query parameters (`token`, `accessToken`, `refreshToken`, `password`, `authorization`, `secret`, etc.).
 */
export function sanitizeShareUrl(rawUrl: string): string {
  if (typeof rawUrl !== 'string') {
    throw new ShareError('E_SHARE_UNSAFE_URL', 'Share URL must be a string');
  }

  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    throw new ShareError('E_SHARE_UNSAFE_URL', 'Share URL must not be empty');
  }

  if (/[\u0000-\u001F\u007F]/.test(trimmed)) {
    throw new ShareError('E_SHARE_UNSAFE_URL', 'Share URL contains control characters');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ShareError('E_SHARE_UNSAFE_URL', `Invalid share URL: ${trimmed}`);
  }

  const protocol = parsed.protocol.toLowerCase();
  if (!ALLOWED_SHARE_PROTOCOLS.has(protocol)) {
    throw new ShareError(
      'E_SHARE_UNSAFE_URL',
      `Disallowed share URL scheme "${protocol}"`,
    );
  }

  // Never leak embedded basic-auth credentials in shared links.
  parsed.username = '';
  parsed.password = '';

  const keysToDelete: string[] = [];
  parsed.searchParams.forEach((_value, key) => {
    if (SENSITIVE_QUERY_PARAMS.has(key.toLowerCase())) {
      keysToDelete.push(key);
    }
  });
  for (const key of keysToDelete) {
    parsed.searchParams.delete(key);
  }

  return parsed.toString();
}

/**
 * Builds a clean PlayletStore referral share card with a `playletstore://playlet/${playletId}?episode=${episode}`
 * DeepLink, an HTTPS landing URL, and optional poster metadata.
 */
export function buildPlayletShareCard(input: PlayletShareCardInput): PlayletShareCard {
  const playletId = input.playletId?.trim();
  if (!playletId) {
    throw new ShareError('E_SHARE_INVALID_PAYLOAD', 'playletId is required');
  }

  const title = input.title?.trim();
  if (!title) {
    throw new ShareError('E_SHARE_INVALID_PAYLOAD', 'title is required');
  }

  if (!Number.isInteger(input.episode) || input.episode < 1) {
    throw new ShareError(
      'E_SHARE_INVALID_PAYLOAD',
      'episode must be a positive integer',
    );
  }

  const inviterTag = input.inviterTag?.trim();
  const channel: ShareChannel = input.channel ?? 'system_sheet';
  if (!VALID_SHARE_CHANNELS.has(channel)) {
    throw new ShareError('E_SHARE_INVALID_PAYLOAD', `Unsupported share channel "${String(channel)}"`);
  }

  const landingOrigin = (input.landingOrigin ?? DEFAULT_LANDING_ORIGIN).replace(/\/+$/, '');
  const encodedId = encodeURIComponent(playletId);

  const deepLinkParams = new URLSearchParams({ episode: String(input.episode) });
  const landingParams = new URLSearchParams({ episode: String(input.episode) });
  if (inviterTag) {
    deepLinkParams.set('inviter', inviterTag);
    landingParams.set('inviter', inviterTag);
  }

  const deepLinkUri = sanitizeShareUrl(
    `playletstore://playlet/${encodedId}?${deepLinkParams.toString()}`,
  );
  const url = sanitizeShareUrl(
    `${landingOrigin}/playlet/${encodedId}?${landingParams.toString()}`,
  );

  const text = inviterTag
    ? `Watch "${title}" Episode ${input.episode} on PlayletStore (invited by ${inviterTag})`
    : `Watch "${title}" Episode ${input.episode} on PlayletStore`;

  const card: PlayletShareCard = {
    playletId,
    episode: input.episode,
    title,
    text,
    url,
    deepLinkUri,
    channel,
  };

  if (inviterTag) {
    card.inviterTag = inviterTag;
  }

  const posterImageUri = input.posterImageUri?.trim();
  if (posterImageUri) {
    card.posterImageUri = posterImageUri;
  }

  return card;
}

export class ShareCoordinator {
  private readonly nativeBridge: ShareNativeBridge;
  private readonly permissionChecker: SharePermissionChecker;

  constructor(
    nativeBridge: ShareNativeBridge,
    permissionChecker: SharePermissionChecker,
  ) {
    this.nativeBridge = nativeBridge;
    this.permissionChecker = permissionChecker;
  }

  async share(payload: SharePayload): Promise<ShareResult> {
    if (!payload || typeof payload !== 'object') {
      return {
        ok: false,
        channel: 'system_sheet',
        completed: false,
        errorCode: 'E_SHARE_INVALID_PAYLOAD',
        message: 'Share payload must be an object',
      };
    }

    const { channel } = payload;
    if (!VALID_SHARE_CHANNELS.has(channel)) {
      return {
        ok: false,
        channel,
        completed: false,
        errorCode: 'E_SHARE_INVALID_PAYLOAD',
        message: `Unsupported share channel: ${String(channel)}`,
      };
    }

    const title = typeof payload.title === 'string' ? payload.title.trim() : '';
    const text = typeof payload.text === 'string' ? payload.text.trim() : '';
    if (!title || !text) {
      return {
        ok: false,
        channel,
        completed: false,
        errorCode: 'E_SHARE_INVALID_PAYLOAD',
        message: 'Share payload requires non-empty title and text',
      };
    }

    const sanitizedPayload: SharePayload = {
      title,
      text,
      channel,
    };

    try {
      if (payload.url !== undefined) {
        sanitizedPayload.url = sanitizeShareUrl(payload.url);
      }
      if (payload.deepLinkUri !== undefined) {
        sanitizedPayload.deepLinkUri = sanitizeShareUrl(payload.deepLinkUri);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unsafe share URL';
      return {
        ok: false,
        channel,
        completed: false,
        errorCode: 'E_SHARE_UNSAFE_URL',
        message,
      };
    }

    if (payload.posterImageUri !== undefined) {
      const trimmedPoster = payload.posterImageUri.trim();
      if (trimmedPoster.length > 0) {
        sanitizedPayload.posterImageUri = trimmedPoster;
      }
    }

    if (channel === 'save_poster') {
      if (!sanitizedPayload.posterImageUri) {
        return {
          ok: false,
          channel,
          completed: false,
          errorCode: 'E_SHARE_INVALID_PAYLOAD',
          message: 'posterImageUri is required for save_poster channel',
        };
      }

      const permission = await this.permissionChecker.checkPhotosPermission();
      if (permission !== 'granted') {
        return {
          ok: false,
          channel,
          completed: false,
          errorCode: 'E_SHARE_PHOTOS_PERMISSION_DENIED',
          message: 'Photos permission is required to save poster to gallery',
        };
      }

      await this.nativeBridge.savePosterToGallery(sanitizedPayload.posterImageUri);
      return {
        ok: true,
        channel,
        completed: true,
      };
    }

    if (channel === 'copy_link') {
      const linkToCopy = sanitizedPayload.url ?? sanitizedPayload.deepLinkUri;
      if (!linkToCopy) {
        return {
          ok: false,
          channel,
          completed: false,
          errorCode: 'E_SHARE_INVALID_PAYLOAD',
          message: 'url or deepLinkUri is required for copy_link channel',
        };
      }

      await this.nativeBridge.copyToClipboard(linkToCopy);
      return {
        ok: true,
        channel,
        completed: true,
      };
    }

    const nativeResult = await this.nativeBridge.share(sanitizedPayload);
    if (nativeResult.cancelled || !nativeResult.completed) {
      return {
        ok: false,
        channel,
        completed: false,
        errorCode: 'E_SHARE_CANCELLED',
        message: 'Share was cancelled by the user',
      };
    }

    return {
      ok: true,
      channel,
      completed: true,
    };
  }
}
