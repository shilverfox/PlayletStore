import type { HarmonyPushChannel } from './FoundationPushBridge';

export interface GeTuiHarmonyConfig {
  appId: string;
  appKey: string;
  appSecret?: string;
  enableVendorChannels?: boolean;
}

/**
 * Thin SDK driver interface wrapping GeTui (个推) HarmonyOS Push SDK APIs:
 * - initialize(config)
 * - getClientId()
 * - bindAlias(alias, sn)
 * - unbindAlias(alias, sn)
 * - setBadgeNumber(count)
 * - turnOffPush()
 */
export interface GeTuiHarmonySdkDriver {
  initialize(config: GeTuiHarmonyConfig): Promise<void> | void;
  getClientId(): Promise<string> | string;
  bindAlias(alias: string, sn: string): Promise<void> | void;
  unbindAlias(alias: string, sn: string): Promise<void> | void;
  setBadgeNumber(count: number): Promise<void> | void;
  turnOffPush(): Promise<void> | void;
}

/**
 * HarmonyOS GeTui (个推) push provider enforcing strict MIIT Consent Gate compliance:
 * - driver.initialize(config) MUST NOT run before setConsentGranted(true).
 * - fetchDeviceToken() / bindAlias() throw Error('E_CONSENT_REQUIRED') before consent.
 * - revokeConsent() immediately invokes driver.turnOffPush() and resets badge to 0.
 */
export class GeTuiPushProvider {
  private readonly config: GeTuiHarmonyConfig;
  private readonly driver: GeTuiHarmonySdkDriver;
  private consentGranted: boolean = false;
  private initialized: boolean = false;
  private badgeCount: number = 0;
  private seqCounter: number = 0;

  constructor(config: GeTuiHarmonyConfig, driver: GeTuiHarmonySdkDriver) {
    this.config = {
      appId: config.appId,
      appKey: config.appKey,
      appSecret: config.appSecret,
      enableVendorChannels: config.enableVendorChannels,
    };
    this.driver = driver;
  }

  getChannel(): HarmonyPushChannel {
    return 'getui';
  }

  isConsentGranted(): boolean {
    return this.consentGranted;
  }

  isInitialized(): boolean {
    return this.initialized;
  }

  getBadgeCount(): number {
    return this.badgeCount;
  }

  setConsentGranted(granted: boolean): void {
    this.consentGranted = granted;
    if (granted && !this.initialized) {
      this.initialized = true;
      void this.driver.initialize(this.config);
    }
  }

  async fetchDeviceToken(): Promise<string> {
    if (!this.consentGranted) {
      throw new Error('E_CONSENT_REQUIRED');
    }
    await this.ensureInitialized();
    return await this.driver.getClientId();
  }

  async bindAlias(userId: string, sessionEpoch: number): Promise<void> {
    if (!this.consentGranted) {
      throw new Error('E_CONSENT_REQUIRED');
    }
    const trimmed = userId.trim();
    if (!trimmed || !Number.isInteger(sessionEpoch) || sessionEpoch <= 0) {
      throw new Error('E_PUSH_INVALID_USER');
    }
    await this.ensureInitialized();
    const sn = this.nextSequenceNumber('bind', trimmed, sessionEpoch);
    await this.driver.bindAlias(trimmed, sn);
  }

  async unbindAlias(userId: string, sessionEpoch: number): Promise<void> {
    const trimmed = userId.trim();
    if (!trimmed) {
      return;
    }
    const sn = this.nextSequenceNumber('unbind', trimmed, sessionEpoch);
    await this.driver.unbindAlias(trimmed, sn);
  }

  async setBadgeCount(count: number): Promise<number> {
    const clamped = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
    this.badgeCount = clamped;
    await this.driver.setBadgeNumber(clamped);
    return clamped;
  }

  async revokeConsent(): Promise<void> {
    this.consentGranted = false;
    this.initialized = false;
    this.badgeCount = 0;
    await this.driver.turnOffPush();
    await this.driver.setBadgeNumber(0);
  }

  private async ensureInitialized(): Promise<void> {
    if (!this.consentGranted) {
      throw new Error('E_CONSENT_REQUIRED');
    }
    if (!this.initialized) {
      this.initialized = true;
      await this.driver.initialize(this.config);
    }
  }

  private nextSequenceNumber(prefix: string, userId: string, sessionEpoch: number): string {
    this.seqCounter += 1;
    return `${prefix}_${userId}_${sessionEpoch}_${this.seqCounter}`;
  }
}
