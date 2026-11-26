import { pushService } from '@kit.PushKit';
import type { Want } from '@kit.AbilityKit';

export type HarmonyPushChannel = 'harmony_push' | 'getui' | 'mock';

export interface HarmonyPushRegistration {
  channel: HarmonyPushChannel;
  deviceToken: string;
  userId: string;
  sessionEpoch: number;
}

export interface HarmonyDeepLinkExtraction {
  deepLinkUri: string | null;
  targetUserId: string | null;
}

export interface HarmonyDeepLinkRouteResult {
  routed: boolean;
  deepLinkUri?: string;
  reason?: 'E_PUSH_USER_MISMATCH' | 'E_PUSH_NO_DEEPLINK';
}

/**
 * HarmonyOS @kit.PushKit ArkTS push bridge.
 * Enforces Privacy Consent Gate (E_CONSENT_REQUIRED), automatic token unbind & badge reset on
 * session change (unbindOnSessionChange), and DeepLink Want extraction with cross-account guard.
 */
export class FoundationPushBridge {
  private readonly channel: HarmonyPushChannel;
  private consentGranted: boolean = false;
  private badgeCount: number = 0;
  private activeRegistration: HarmonyPushRegistration | null = null;
  private currentUserId: string | null = null;

  constructor(channel: HarmonyPushChannel = 'harmony_push') {
    this.channel = channel;
  }

  getChannel(): HarmonyPushChannel {
    return this.channel;
  }

  setConsentGranted(granted: boolean): void {
    this.consentGranted = granted;
  }

  isConsentGranted(): boolean {
    return this.consentGranted;
  }

  getActiveRegistration(): HarmonyPushRegistration | null {
    return this.activeRegistration;
  }

  getBadgeCount(): number {
    return this.badgeCount;
  }

  async fetchDeviceToken(): Promise<string> {
    if (!this.consentGranted) {
      throw new Error('E_CONSENT_REQUIRED');
    }
    if (this.channel === 'harmony_push') {
      return await pushService.getToken();
    }
    return 'harmony_mock_push_token';
  }

  async registerForUser(
    userId: string,
    sessionEpoch: number,
  ): Promise<HarmonyPushRegistration> {
    if (!this.consentGranted) {
      throw new Error('E_CONSENT_REQUIRED');
    }
    const trimmedUser = userId.trim();
    if (!trimmedUser || !Number.isInteger(sessionEpoch) || sessionEpoch <= 0) {
      throw new Error('E_PUSH_INVALID_USER');
    }

    if (
      this.activeRegistration &&
      (this.activeRegistration.userId !== trimmedUser ||
        this.activeRegistration.sessionEpoch !== sessionEpoch)
    ) {
      await this.unbindOnSessionChange(this.activeRegistration.sessionEpoch);
    }

    const deviceToken = await this.fetchDeviceToken();
    const registration: HarmonyPushRegistration = {
      channel: this.channel,
      deviceToken,
      userId: trimmedUser,
      sessionEpoch,
    };
    this.activeRegistration = registration;
    this.currentUserId = trimmedUser;
    return registration;
  }

  /**
   * Unbinds the active PushKit token and resets badge count to 0 on account switch or logout.
   */
  async unbindOnSessionChange(epoch: number): Promise<boolean> {
    this.setBadgeCount(0);
    const previous = this.activeRegistration;
    if (!previous) {
      this.currentUserId = null;
      return false;
    }
    if (epoch <= 0 || previous.sessionEpoch <= epoch) {
      if (this.channel === 'harmony_push') {
        await pushService.deleteToken();
      }
      this.activeRegistration = null;
      this.currentUserId = null;
      return true;
    }
    return false;
  }

  async revokeConsent(): Promise<void> {
    this.consentGranted = false;
    await this.unbindOnSessionChange(0);
  }

  setBadgeCount(count: number): number {
    const clamped = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
    this.badgeCount = clamped;
    return clamped;
  }

  /**
   * Extracts deepLinkUri and targetUserId from an incoming HarmonyOS notification Want.
   */
  extractDeepLinkFromWant(want: Want): HarmonyDeepLinkExtraction {
    const params = want.parameters as Record<string, Object> | undefined;
    const paramUri =
      params && typeof params['deepLinkUri'] === 'string'
        ? (params['deepLinkUri'] as string).trim()
        : '';
    const wantUri = typeof want.uri === 'string' ? want.uri.trim() : '';
    const deepLinkUri = paramUri.length > 0 ? paramUri : wantUri.length > 0 ? wantUri : null;

    const rawTarget =
      params && typeof params['targetUserId'] === 'string'
        ? (params['targetUserId'] as string).trim()
        : '';
    const targetUserId = rawTarget.length > 0 ? rawTarget : null;

    return { deepLinkUri, targetUserId };
  }

  routeNotificationWant(
    want: Want,
    onRouteDeepLink: (uri: string) => void,
  ): HarmonyDeepLinkRouteResult {
    const extracted = this.extractDeepLinkFromWant(want);
    if (extracted.targetUserId !== null && extracted.targetUserId !== this.currentUserId) {
      return {
        routed: false,
        reason: 'E_PUSH_USER_MISMATCH',
      };
    }
    if (extracted.deepLinkUri === null) {
      return {
        routed: false,
        reason: 'E_PUSH_NO_DEEPLINK',
      };
    }
    onRouteDeepLink(extracted.deepLinkUri);
    return {
      routed: true,
      deepLinkUri: extracted.deepLinkUri,
    };
  }
}
