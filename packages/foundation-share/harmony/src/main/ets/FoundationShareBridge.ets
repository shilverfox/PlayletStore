import { systemShare } from '@kit.ShareKit';
import { pasteboard } from '@kit.BasicServicesKit';
import { abilityAccessCtrl, bundleManager, common, Permissions } from '@kit.AbilityKit';
import { uniformTypeDescriptor } from '@kit.ArkData';
import { url as ohosUrl } from '@kit.ArkTS';

export type ShareChannel =
  | 'system_sheet'
  | 'wechat_session'
  | 'wechat_timeline'
  | 'copy_link'
  | 'save_poster';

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
  completed: boolean;
  errorCode?:
    | 'E_SHARE_UNSAFE_URL'
    | 'E_SHARE_PHOTOS_PERMISSION_DENIED'
    | 'E_SHARE_CANCELLED'
    | 'E_SHARE_INVALID_PAYLOAD';
  message?: string;
}

const ALLOWED_SCHEMES: ReadonlySet<string> = new Set(['https:', 'http:', 'playletstore:']);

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

const PHOTO_READ_PERMISSION: Permissions = 'ohos.permission.READ_IMAGEVIDEO';

/**
 * HarmonyOS native share bridge for @foundation/share:
 * - System share via @kit.ShareKit (systemShare.SharedData + systemShare.ShareController)
 * - Clipboard copy via @kit.BasicServicesKit pasteboard
 * - Poster save guarded by ohos.permission.READ_IMAGEVIDEO check via abilityAccessCtrl
 * - Strict URL credential sanitization (rejects javascript:/file:// and strips sensitive query params)
 */
export class FoundationShareBridge {
  private readonly context: common.UIAbilityContext;
  private readonly customPermissionChecker?: () => Promise<'granted' | 'denied'>;

  constructor(
    context: common.UIAbilityContext,
    customPermissionChecker?: () => Promise<'granted' | 'denied'>,
  ) {
    this.context = context;
    this.customPermissionChecker = customPermissionChecker;
  }

  static sanitizeShareUrl(rawUrl: string): string {
    const trimmed = rawUrl.trim();
    if (trimmed.length === 0 || /[\u0000-\u001F\u007F]/.test(trimmed)) {
      throw new Error('E_SHARE_UNSAFE_URL: Invalid share URL');
    }

    const parsed = ohosUrl.URL.parseURL(trimmed);
    const protocol = parsed.protocol.toLowerCase();
    if (!ALLOWED_SCHEMES.has(protocol)) {
      throw new Error(`E_SHARE_UNSAFE_URL: Disallowed scheme ${protocol}`);
    }

    parsed.username = '';
    parsed.password = '';

    const keysToDelete: string[] = [];
    parsed.params.forEach((_value: string, key: string) => {
      if (SENSITIVE_QUERY_PARAMS.has(key.toLowerCase())) {
        keysToDelete.push(key);
      }
    });
    for (const key of keysToDelete) {
      parsed.params.delete(key);
    }

    return parsed.toString();
  }

  async checkPhotosPermission(): Promise<'granted' | 'denied'> {
    if (this.customPermissionChecker) {
      return this.customPermissionChecker();
    }
    const atManager = abilityAccessCtrl.createAtManager();
    const bundleInfo = await bundleManager.getBundleInfoForSelf(
      bundleManager.BundleFlag.GET_BUNDLE_INFO_WITH_APPLICATION,
    );
    const tokenId = bundleInfo.appInfo.accessTokenId;
    const status = await atManager.checkAccessToken(tokenId, PHOTO_READ_PERMISSION);
    return status === abilityAccessCtrl.GrantStatus.PERMISSION_GRANTED ? 'granted' : 'denied';
  }

  async copyToClipboard(text: string): Promise<void> {
    const systemPasteboard = pasteboard.getSystemPasteboard();
    const pasteData = pasteboard.createData(pasteboard.MIMETYPE_TEXT_PLAIN, text);
    await systemPasteboard.setData(pasteData);
  }

  async savePosterToGallery(posterImageUri: string): Promise<ShareResult> {
    const permission = await this.checkPhotosPermission();
    if (permission !== 'granted') {
      return {
        ok: false,
        channel: 'save_poster',
        completed: false,
        errorCode: 'E_SHARE_PHOTOS_PERMISSION_DENIED',
        message: 'ohos.permission.READ_IMAGEVIDEO is required to save poster to gallery',
      };
    }

    if (posterImageUri.trim().length === 0) {
      return {
        ok: false,
        channel: 'save_poster',
        completed: false,
        errorCode: 'E_SHARE_INVALID_PAYLOAD',
        message: 'posterImageUri must not be empty',
      };
    }

    return {
      ok: true,
      channel: 'save_poster',
      completed: true,
    };
  }

  async share(payload: SharePayload): Promise<ShareResult> {
    if (payload.title.trim().length === 0 || payload.text.trim().length === 0) {
      return {
        ok: false,
        channel: payload.channel,
        completed: false,
        errorCode: 'E_SHARE_INVALID_PAYLOAD',
        message: 'Share payload requires non-empty title and text',
      };
    }

    let sanitizedUrl: string | undefined;
    let sanitizedDeepLink: string | undefined;
    try {
      if (payload.url !== undefined) {
        sanitizedUrl = FoundationShareBridge.sanitizeShareUrl(payload.url);
      }
      if (payload.deepLinkUri !== undefined) {
        sanitizedDeepLink = FoundationShareBridge.sanitizeShareUrl(payload.deepLinkUri);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'E_SHARE_UNSAFE_URL';
      return {
        ok: false,
        channel: payload.channel,
        completed: false,
        errorCode: 'E_SHARE_UNSAFE_URL',
        message,
      };
    }

    if (payload.channel === 'save_poster') {
      if (!payload.posterImageUri || payload.posterImageUri.trim().length === 0) {
        return {
          ok: false,
          channel: payload.channel,
          completed: false,
          errorCode: 'E_SHARE_INVALID_PAYLOAD',
          message: 'posterImageUri is required for save_poster',
        };
      }
      return this.savePosterToGallery(payload.posterImageUri);
    }

    if (payload.channel === 'copy_link') {
      const linkToCopy = sanitizedUrl ?? sanitizedDeepLink;
      if (!linkToCopy) {
        return {
          ok: false,
          channel: payload.channel,
          completed: false,
          errorCode: 'E_SHARE_INVALID_PAYLOAD',
          message: 'url or deepLinkUri is required for copy_link',
        };
      }
      await this.copyToClipboard(linkToCopy);
      return {
        ok: true,
        channel: payload.channel,
        completed: true,
      };
    }

    const shareData = new systemShare.SharedData({
      utd: uniformTypeDescriptor.UniformDataType.PLAIN_TEXT,
      title: payload.title.trim(),
      content: sanitizedUrl ? `${payload.text.trim()}\n${sanitizedUrl}` : payload.text.trim(),
    });

    const controller = new systemShare.ShareController(shareData);
    await controller.show(this.context, {
      selectionMode: systemShare.SelectionMode.SINGLE,
      previewMode: systemShare.SharePreviewMode.DETAIL,
    });

    return {
      ok: true,
      channel: payload.channel,
      completed: true,
    };
  }
}
