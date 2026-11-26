import type {
  PushBackendAdapter,
  PushDeviceBindingInput,
  PushNativeBridge,
  PushPermissionStatus,
} from './types.ts';

export interface GeTuiConfig {
  appId: string;
  appKey: string;
  appSecret?: string;
  enableVendorChannels?: boolean;
}

export interface GeTuiSdkDriver {
  initialize(config: GeTuiConfig): Promise<void> | void;
  getClientId(): Promise<string> | string;
  bindAlias(alias: string, sn: string): Promise<void> | void;
  unbindAlias(alias: string, sn: string): Promise<void> | void;
  setBadgeCount(count: number): Promise<void> | void;
  turnOffPush(): Promise<void> | void;
  requestPermission(): Promise<PushPermissionStatus> | PushPermissionStatus;
}

export interface GeTuiAliasOperation {
  alias: string;
  sn: string;
}

export interface InMemoryGeTuiDriverOptions {
  clientId?: string;
  initialPermission?: PushPermissionStatus;
}

export interface InMemoryGeTuiDriver extends GeTuiSdkDriver {
  isInitialized(): boolean;
  getInitializeCount(): number;
  getLastConfig(): GeTuiConfig | null;
  getBindHistory(): GeTuiAliasOperation[];
  getUnbindHistory(): GeTuiAliasOperation[];
  getActiveAliases(): string[];
  getBadgeHistory(): number[];
  getBadgeCount(): number;
  getTurnOffCount(): number;
  isPushTurnedOff(): boolean;
  setPermissionStatus(status: PushPermissionStatus): void;
  setClientId(clientId: string): void;
}

export interface GeTuiPushBridge {
  nativeBridge: PushNativeBridge;
  backendAdapter: PushBackendAdapter;
  setConsentGranted(granted: boolean): void;
  isInitialized(): boolean;
  revokeConsent(): Promise<void>;
}

function clampBadgeCount(count: number): number {
  if (!Number.isFinite(count) || count <= 0) {
    return 0;
  }
  return Math.floor(count);
}

/**
 * In-memory GeTui SDK driver for unit tests and local development without native binaries.
 */
export function createInMemoryGeTuiDriver(
  options: InMemoryGeTuiDriverOptions = {},
): InMemoryGeTuiDriver {
  let initialized = false;
  let initializeCount = 0;
  let lastConfig: GeTuiConfig | null = null;
  let clientId = options.clientId ?? 'getui_cid_in_memory_001';
  let permissionStatus: PushPermissionStatus = options.initialPermission ?? 'granted';
  let badgeCount = 0;
  let turnOffCount = 0;
  let pushTurnedOff = false;

  const activeAliases = new Set<string>();
  const bindHistory: GeTuiAliasOperation[] = [];
  const unbindHistory: GeTuiAliasOperation[] = [];
  const badgeHistory: number[] = [];

  return {
    initialize(config: GeTuiConfig): void {
      initialized = true;
      pushTurnedOff = false;
      initializeCount += 1;
      lastConfig = { ...config };
    },
    getClientId(): string {
      if (!initialized) {
        throw new Error('E_CONSENT_REQUIRED');
      }
      return clientId;
    },
    bindAlias(alias: string, sn: string): void {
      activeAliases.add(alias);
      bindHistory.push({ alias, sn });
    },
    unbindAlias(alias: string, sn: string): void {
      activeAliases.delete(alias);
      unbindHistory.push({ alias, sn });
    },
    setBadgeCount(count: number): void {
      const clamped = clampBadgeCount(count);
      badgeCount = clamped;
      badgeHistory.push(clamped);
    },
    turnOffPush(): void {
      pushTurnedOff = true;
      initialized = false;
      turnOffCount += 1;
    },
    requestPermission(): PushPermissionStatus {
      return permissionStatus;
    },
    isInitialized(): boolean {
      return initialized;
    },
    getInitializeCount(): number {
      return initializeCount;
    },
    getLastConfig(): GeTuiConfig | null {
      return lastConfig ? { ...lastConfig } : null;
    },
    getBindHistory(): GeTuiAliasOperation[] {
      return bindHistory.map((op) => ({ ...op }));
    },
    getUnbindHistory(): GeTuiAliasOperation[] {
      return unbindHistory.map((op) => ({ ...op }));
    },
    getActiveAliases(): string[] {
      return Array.from(activeAliases);
    },
    getBadgeHistory(): number[] {
      return [...badgeHistory];
    },
    getBadgeCount(): number {
      return badgeCount;
    },
    getTurnOffCount(): number {
      return turnOffCount;
    },
    isPushTurnedOff(): boolean {
      return pushTurnedOff;
    },
    setPermissionStatus(status: PushPermissionStatus): void {
      permissionStatus = status;
    },
    setClientId(nextClientId: string): void {
      clientId = nextClientId;
    },
  };
}

/**
 * Creates a GeTui push bridge (nativeBridge + backendAdapter) enforcing MIIT privacy compliance:
 * - driver.initialize(config) is strictly deferred until setConsentGranted(true).
 * - fetchDeviceToken() before consent throws E_CONSENT_REQUIRED.
 * - backendAdapter.bindDeviceToken / unbindDeviceToken map directly to GeTui alias bind / unbind.
 * - revokeConsent() immediately calls driver.turnOffPush() and resets badge count to 0.
 */
export function createGeTuiPushBridge(
  config: GeTuiConfig,
  driver: GeTuiSdkDriver = createInMemoryGeTuiDriver(),
): GeTuiPushBridge {
  const frozenConfig: GeTuiConfig = { ...config };
  let consentGranted = false;
  let initialized = false;
  let initPromise: Promise<void> | null = null;
  let seqCounter = 0;

  function nextSequenceNumber(prefix: string, input: PushDeviceBindingInput): string {
    seqCounter += 1;
    return `${prefix}_${input.userId}_${input.sessionEpoch}_${seqCounter}`;
  }

  function triggerInitialize(): void {
    if (!consentGranted || initialized) {
      return;
    }
    initialized = true;
    const maybePromise = driver.initialize(frozenConfig);
    if (maybePromise && typeof (maybePromise as Promise<void>).then === 'function') {
      initPromise = (maybePromise as Promise<void>).then(() => {
        initPromise = null;
      });
    }
  }

  async function ensureInitialized(): Promise<void> {
    if (!consentGranted) {
      throw new Error('E_CONSENT_REQUIRED');
    }
    if (!initialized) {
      triggerInitialize();
    }
    if (initPromise) {
      await initPromise;
    }
  }

  const nativeBridge: PushNativeBridge = {
    getChannel() {
      return 'getui';
    },
    async requestPermission(): Promise<PushPermissionStatus> {
      if (!consentGranted) {
        return 'denied';
      }
      await ensureInitialized();
      return await driver.requestPermission();
    },
    async fetchDeviceToken(): Promise<string> {
      if (!consentGranted) {
        throw new Error('E_CONSENT_REQUIRED');
      }
      await ensureInitialized();
      return await driver.getClientId();
    },
    async setBadgeCount(count: number): Promise<void> {
      const clamped = clampBadgeCount(count);
      await driver.setBadgeCount(clamped);
    },
  };

  const backendAdapter: PushBackendAdapter = {
    async bindDeviceToken(input: PushDeviceBindingInput): Promise<void> {
      if (!consentGranted) {
        throw new Error('E_CONSENT_REQUIRED');
      }
      await ensureInitialized();
      const sn = nextSequenceNumber('bind', input);
      await driver.bindAlias(input.userId, sn);
    },
    async unbindDeviceToken(input: PushDeviceBindingInput): Promise<void> {
      const sn = nextSequenceNumber('unbind', input);
      await driver.unbindAlias(input.userId, sn);
    },
  };

  return {
    nativeBridge,
    backendAdapter,
    setConsentGranted(granted: boolean): void {
      consentGranted = granted;
      if (granted) {
        triggerInitialize();
      }
    },
    isInitialized(): boolean {
      return initialized;
    },
    async revokeConsent(): Promise<void> {
      consentGranted = false;
      initialized = false;
      initPromise = null;
      await driver.turnOffPush();
      await driver.setBadgeCount(0);
    },
  };
}
