import type {
  PushBackendAdapter,
  PushCoordinatorOptions,
  PushNativeBridge,
  PushNotificationClickResult,
  PushNotificationPayload,
  PushRegistration,
  PushRegistrationResult,
} from './types.ts';

function normalizeNonEmpty(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function clampBadgeCount(count: number): number {
  if (!Number.isFinite(count) || count <= 0) {
    return 0;
  }
  return Math.floor(count);
}

/**
 * Unified push coordinator enforcing:
 * 1. Privacy consent gate before requesting permissions or binding device tokens.
 * 2. Automatic unbind of the previous user's token and badge reset on logout or account switch.
 * 3. Cross-account target guard when routing notification click deep links.
 */
export class PushCoordinator {
  private readonly nativeBridge: PushNativeBridge;
  private readonly backendAdapter: PushBackendAdapter;
  private readonly now: () => string;

  private consentGranted: boolean;
  private activeRegistration: PushRegistration | null = null;
  private currentUserId: string | null = null;
  private currentSessionEpoch = 0;
  private badgeCount = 0;

  constructor(options: PushCoordinatorOptions) {
    this.nativeBridge = options.nativeBridge;
    this.backendAdapter = options.backendAdapter;
    this.consentGranted = options.initialConsentGranted ?? false;
    this.now = options.now ?? (() => new Date().toISOString());
  }

  isConsentGranted(): boolean {
    return this.consentGranted;
  }

  setConsentGranted(granted: boolean): void {
    this.consentGranted = granted;
  }

  getActiveRegistration(): PushRegistration | null {
    return this.activeRegistration ? { ...this.activeRegistration } : null;
  }

  getCurrentUserId(): string | null {
    return this.currentUserId;
  }

  getCurrentSessionEpoch(): number {
    return this.currentSessionEpoch;
  }

  getBadgeCount(): number {
    return this.badgeCount;
  }

  async registerForUser(
    userId: string,
    sessionEpoch: number,
  ): Promise<PushRegistrationResult> {
    if (!this.consentGranted) {
      return {
        ok: false,
        errorCode: 'E_CONSENT_REQUIRED',
        message: 'User privacy consent must be granted before registering for push notifications.',
      };
    }

    const trimmedUser = normalizeNonEmpty(userId);
    if (!trimmedUser || !Number.isInteger(sessionEpoch) || sessionEpoch <= 0) {
      return {
        ok: false,
        errorCode: 'E_PUSH_INVALID_USER',
        message: 'A non-empty userId and positive integer sessionEpoch are required.',
      };
    }

    const permission = await this.nativeBridge.requestPermission();
    if (permission !== 'granted') {
      return {
        ok: false,
        errorCode: 'E_PUSH_PERMISSION_DENIED',
        message: 'Push notification permission was denied by the user.',
      };
    }

    const deviceToken = normalizeNonEmpty(await this.nativeBridge.fetchDeviceToken());
    if (!deviceToken) {
      return {
        ok: false,
        errorCode: 'E_PUSH_INVALID_TOKEN',
        message: 'Native push bridge returned an empty device token.',
      };
    }

    const previous = this.activeRegistration;
    if (
      previous &&
      previous.userId !== null &&
      (previous.userId !== trimmedUser ||
        previous.sessionEpoch !== sessionEpoch ||
        previous.deviceToken !== deviceToken)
    ) {
      await this.backendAdapter.unbindDeviceToken({
        channel: previous.channel,
        deviceToken: previous.deviceToken,
        userId: previous.userId,
        sessionEpoch: previous.sessionEpoch,
      });
      if (previous.userId !== trimmedUser) {
        await this.setBadgeCount(0);
      }
      this.activeRegistration = null;
    }

    const channel = this.nativeBridge.getChannel();
    await this.backendAdapter.bindDeviceToken({
      channel,
      deviceToken,
      userId: trimmedUser,
      sessionEpoch,
    });

    const registration: PushRegistration = {
      channel,
      deviceToken,
      userId: trimmedUser,
      sessionEpoch,
      registeredAt: this.now(),
    };
    this.activeRegistration = registration;
    this.currentUserId = trimmedUser;
    this.currentSessionEpoch = sessionEpoch;

    return {
      ok: true,
      registration: { ...registration },
    };
  }

  async onSessionChanged(
    nextUserId: string | null,
    nextEpoch: number,
  ): Promise<PushRegistrationResult | null> {
    const trimmedNext = normalizeNonEmpty(nextUserId);
    const previous = this.activeRegistration;

    if (previous && previous.userId !== null) {
      await this.backendAdapter.unbindDeviceToken({
        channel: previous.channel,
        deviceToken: previous.deviceToken,
        userId: previous.userId,
        sessionEpoch: previous.sessionEpoch,
      });
      this.activeRegistration = null;
    }

    await this.setBadgeCount(0);

    this.currentUserId = trimmedNext;
    this.currentSessionEpoch =
      trimmedNext !== null && Number.isInteger(nextEpoch) && nextEpoch > 0 ? nextEpoch : 0;

    if (trimmedNext !== null && this.consentGranted) {
      return this.registerForUser(trimmedNext, nextEpoch);
    }

    return null;
  }

  handleNotificationClick(
    payload: PushNotificationPayload,
    onRouteDeepLink: (uri: string) => void,
  ): PushNotificationClickResult {
    const targetUser = normalizeNonEmpty(payload.targetUserId);
    if (targetUser !== null && targetUser !== this.currentUserId) {
      return {
        routed: false,
        reason: 'E_PUSH_USER_MISMATCH',
        notificationId: payload.notificationId,
      };
    }

    const deepLinkUri = normalizeNonEmpty(payload.deepLinkUri);
    if (deepLinkUri === null) {
      return {
        routed: false,
        reason: 'E_PUSH_NO_DEEPLINK',
        notificationId: payload.notificationId,
      };
    }

    onRouteDeepLink(deepLinkUri);
    return {
      routed: true,
      deepLinkUri,
      notificationId: payload.notificationId,
    };
  }

  async setBadgeCount(count: number): Promise<number> {
    const clamped = clampBadgeCount(count);
    this.badgeCount = clamped;
    await this.nativeBridge.setBadgeCount(clamped);
    return clamped;
  }

  async revokeConsent(): Promise<void> {
    this.consentGranted = false;
    const previous = this.activeRegistration;
    this.activeRegistration = null;
    this.currentUserId = null;
    this.currentSessionEpoch = 0;

    if (previous && previous.userId !== null) {
      await this.backendAdapter.unbindDeviceToken({
        channel: previous.channel,
        deviceToken: previous.deviceToken,
        userId: previous.userId,
        sessionEpoch: previous.sessionEpoch,
      });
    }

    await this.setBadgeCount(0);
  }
}
