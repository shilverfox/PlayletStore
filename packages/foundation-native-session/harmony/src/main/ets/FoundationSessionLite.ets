import { UITurboModule } from '@rnoh/react-native-openharmony';
import {
  HarmonyLiteHost,
  HarmonyLiteServices,
  LiteEnvironment,
  LiteError,
  LiteNetworkCallInput,
  LiteNetworkResult,
  LiteRealm,
  LiteScopedDocument,
  LiteSnapshot,
  assertExactKeys,
  assertLiteEnvironment
} from './SessionLite';

export interface LiteCapabilities {
  readonly protocol: number;
  readonly platform: string;
  readonly storeSchema: number;
  readonly singleProcess: boolean;
}

export interface LiteOpenInput {
  readonly environment: LiteEnvironment;
}

export interface LiteRealmInput {
  readonly realm: LiteRealm;
}

export interface LiteLoginInput {
  readonly realm: LiteRealm;
  readonly accountIdHint: string | null;
}

export interface LiteSwitchEnvironmentInput {
  readonly realm: LiteRealm;
  readonly environment: LiteEnvironment;
}

export interface LiteStorageGetInput {
  readonly realm: LiteRealm;
  readonly key: string;
}

export interface LiteStorageSetInput {
  readonly realm: LiteRealm;
  readonly key: string;
  readonly value: string | null;
}

export interface LiteReadScopedInput {
  readonly realm: LiteRealm;
  readonly moduleId: string;
}

export interface LiteCompareAndSetScopedInput {
  readonly realm: LiteRealm;
  readonly moduleId: string;
  readonly version: number;
  readonly data: string;
}

export interface LiteNetworkRequestInput {
  readonly realm: LiteRealm;
  readonly url: string;
  readonly method: string;
  readonly body: string | null;
  readonly headers?: Record<string, string>;
  readonly authenticated: boolean;
  readonly download: boolean;
  readonly requestId?: string;
}

export interface LiteCancelNetworkRequestInput {
  readonly realm: LiteRealm;
  readonly requestId: string;
}

export class FoundationSessionLite extends UITurboModule {
  private closed: boolean = false;
  private host: HarmonyLiteServices | null = null;
  private activeRealm: LiteRealm | null = null;
  private readonly subscriptions: Set<() => void> = new Set();

  async getCapabilities(): Promise<LiteCapabilities> {
    this.requireNotClosed();
    return {
      protocol: 4,
      platform: 'harmony',
      storeSchema: 4,
      singleProcess: true
    };
  }

  async open(input: LiteOpenInput): Promise<LiteSnapshot> {
    this.requireNotClosed();
    assertExactKeys(input, ['environment']);
    const environment = assertLiteEnvironment(input.environment);
    const services = HarmonyLiteHost.services(environment);
    this.host = services;
    const snapshot = await services.open();
    this.requireNotClosed();
    return snapshot;
  }

  async createRealm(): Promise<LiteRealm> {
    const services = this.requireHost();
    const next = await services.createRealm();
    if (this.closed) {
      await services.destroyRealm(next);
      throw new LiteError('E_LITE_UNAVAILABLE', 'Session Lite module destroyed');
    }
    this.activeRealm = next;
    return {
      processNonce: next.processNonce,
      realmId: next.realmId
    };
  }

  async closeRealm(input: LiteRealmInput): Promise<boolean> {
    const services = this.requireHost();
    assertExactKeys(input, ['realm']);
    const realm = this.validateRealm(input.realm);
    if (
      this.activeRealm !== null &&
      this.activeRealm.processNonce === realm.processNonce &&
      this.activeRealm.realmId === realm.realmId
    ) {
      this.activeRealm = null;
    }
    const result = await services.closeRealm(realm);
    this.requireNotClosed();
    return result;
  }

  async getSnapshot(): Promise<LiteSnapshot> {
    const services = this.requireHost();
    const snapshot = await services.getSnapshot();
    this.requireNotClosed();
    return snapshot;
  }

  async login(input: LiteLoginInput): Promise<LiteSnapshot> {
    const services = this.requireHost();
    assertExactKeys(input, ['realm', 'accountIdHint']);
    const realm = this.requireCurrentModuleRealm(input.realm);
    if (input.accountIdHint !== null && typeof input.accountIdHint !== 'string') {
      throw new LiteError('E_LITE_PROTOCOL', 'Invalid accountIdHint');
    }
    const snapshot = await services.login(realm, input.accountIdHint);
    this.requireNotClosed();
    return snapshot;
  }

  async logout(input: LiteRealmInput): Promise<LiteSnapshot> {
    const services = this.requireHost();
    assertExactKeys(input, ['realm']);
    const realm = this.requireCurrentModuleRealm(input.realm);
    const snapshot = await services.logout(realm);
    this.requireNotClosed();
    return snapshot;
  }

  async switchEnvironment(input: LiteSwitchEnvironmentInput): Promise<LiteSnapshot> {
    const services = this.requireHost();
    assertExactKeys(input, ['realm', 'environment']);
    const realm = this.requireCurrentModuleRealm(input.realm);
    const environment = assertLiteEnvironment(input.environment);
    const snapshot = await services.switchEnvironment(realm, environment);
    this.requireNotClosed();
    return snapshot;
  }

  async refresh(input: LiteRealmInput): Promise<LiteSnapshot> {
    const services = this.requireHost();
    assertExactKeys(input, ['realm']);
    const realm = this.requireCurrentModuleRealm(input.realm);
    const snapshot = await services.refresh(realm);
    this.requireNotClosed();
    return snapshot;
  }

  async storageGet(input: LiteStorageGetInput): Promise<string | null> {
    const services = this.requireHost();
    assertExactKeys(input, ['realm', 'key']);
    const realm = this.requireCurrentModuleRealm(input.realm);
    if (typeof input.key !== 'string') {
      throw new LiteError('E_LITE_PROTOCOL', 'Invalid storage key');
    }
    const value = await services.storageGet(realm, input.key);
    this.requireNotClosed();
    return value;
  }

  async storageSet(input: LiteStorageSetInput): Promise<boolean> {
    const services = this.requireHost();
    assertExactKeys(input, ['realm', 'key', 'value']);
    const realm = this.requireCurrentModuleRealm(input.realm);
    if (typeof input.key !== 'string') {
      throw new LiteError('E_LITE_PROTOCOL', 'Invalid storage key');
    }
    if (input.value !== null && typeof input.value !== 'string') {
      throw new LiteError('E_LITE_PROTOCOL', 'Invalid storage value');
    }
    const ok = await services.storageSet(realm, input.key, input.value);
    this.requireNotClosed();
    return ok;
  }

  async readScoped(input: LiteReadScopedInput): Promise<LiteScopedDocument> {
    const services = this.requireHost();
    assertExactKeys(input, ['realm', 'moduleId']);
    const realm = this.requireCurrentModuleRealm(input.realm);
    if (typeof input.moduleId !== 'string') {
      throw new LiteError('E_LITE_PROTOCOL', 'Invalid moduleId');
    }
    const doc = await services.readScoped(realm, input.moduleId);
    this.requireNotClosed();
    return doc;
  }

  async compareAndSetScoped(input: LiteCompareAndSetScopedInput): Promise<boolean> {
    const services = this.requireHost();
    assertExactKeys(input, ['realm', 'moduleId', 'version', 'data']);
    const realm = this.requireCurrentModuleRealm(input.realm);
    if (typeof input.moduleId !== 'string') {
      throw new LiteError('E_LITE_PROTOCOL', 'Invalid moduleId');
    }
    if (
      typeof input.version !== 'number' ||
      !Number.isSafeInteger(input.version) ||
      input.version < 0
    ) {
      throw new LiteError('E_LITE_PROTOCOL', 'Invalid scoped version');
    }
    if (typeof input.data !== 'string') {
      throw new LiteError('E_LITE_PROTOCOL', 'Invalid scoped data');
    }
    const ok = await services.compareAndSetScoped(realm, input.moduleId, input.version, input.data);
    this.requireNotClosed();
    return ok;
  }

  async networkRequest(input: LiteNetworkRequestInput): Promise<LiteNetworkResult> {
    const services = this.requireHost();
    this.validateNetworkKeys(input);
    const realm = this.requireCurrentModuleRealm(input.realm);
    if (typeof input.url !== 'string' || typeof input.method !== 'string') {
      throw new LiteError('E_LITE_PROTOCOL', 'Invalid network url or method');
    }
    if (input.body !== null && typeof input.body !== 'string') {
      throw new LiteError('E_LITE_PROTOCOL', 'Invalid network body');
    }
    if (typeof input.authenticated !== 'boolean' || typeof input.download !== 'boolean') {
      throw new LiteError('E_LITE_PROTOCOL', 'Invalid network flags');
    }
    let validatedHeaders: Record<string, string> | undefined = undefined;
    if (input.headers !== undefined) {
      if (
        input.headers === null ||
        typeof input.headers !== 'object' ||
        Array.isArray(input.headers)
      ) {
        throw new LiteError('E_LITE_PROTOCOL', 'Invalid network headers');
      }
      validatedHeaders = {};
      const headerKeys = Object.keys(input.headers);
      for (let i = 0; i < headerKeys.length; i++) {
        const key = headerKeys[i];
        const value = input.headers[key];
        if (typeof value !== 'string') {
          throw new LiteError('E_LITE_PROTOCOL', 'Invalid header value');
        }
        validatedHeaders[key] = value;
      }
    }
    if (input.requestId !== undefined && typeof input.requestId !== 'string') {
      throw new LiteError('E_LITE_PROTOCOL', 'Invalid requestId');
    }
    const call: LiteNetworkCallInput = {
      realm,
      url: input.url,
      method: input.method,
      body: input.body,
      headers: validatedHeaders,
      authenticated: input.authenticated,
      download: input.download,
      requestId: input.requestId
    };
    const result = await services.networkRequest(call);
    this.requireNotClosed();
    return result;
  }

  async cancelNetworkRequest(input: LiteCancelNetworkRequestInput): Promise<boolean> {
    const services = this.requireHost();
    assertExactKeys(input, ['realm', 'requestId']);
    const realm = this.requireCurrentModuleRealm(input.realm);
    if (typeof input.requestId !== 'string') {
      throw new LiteError('E_LITE_PROTOCOL', 'Invalid requestId');
    }
    const cancelled = await services.cancelNetworkRequest(realm, input.requestId);
    this.requireNotClosed();
    return cancelled;
  }

  subscribe(listener: (snapshot: LiteSnapshot) => void): () => void {
    const services = this.requireHost();
    const unsubscribe = services.subscribe((snapshot: LiteSnapshot): void => {
      if (!this.closed) {
        listener(snapshot);
      }
    });
    this.subscriptions.add(unsubscribe);
    return (): void => {
      this.subscriptions.delete(unsubscribe);
      unsubscribe();
    };
  }

  override __onDestroy__(): void {
    this.closed = true;
    this.subscriptions.forEach((unsubscribe: () => void) => {
      unsubscribe();
    });
    this.subscriptions.clear();
    const previous = this.activeRealm;
    this.activeRealm = null;
    if (this.host !== null && previous !== null) {
      void this.host.destroyRealm(previous).catch((): void => {});
    }
  }

  private requireNotClosed(): void {
    if (this.closed) {
      throw new LiteError('E_LITE_UNAVAILABLE', 'Session Lite module destroyed');
    }
  }

  private requireHost(): HarmonyLiteServices {
    this.requireNotClosed();
    if (this.host === null) {
      throw new LiteError('E_LITE_UNAVAILABLE', 'Session Lite has not been opened');
    }
    return this.host;
  }

  private validateRealm(raw: LiteRealm): LiteRealm {
    assertExactKeys(raw, ['processNonce', 'realmId']);
    if (
      typeof raw.processNonce !== 'string' ||
      raw.processNonce.length === 0 ||
      typeof raw.realmId !== 'string' ||
      raw.realmId.length === 0
    ) {
      throw new LiteError('E_LITE_PROTOCOL', 'Invalid realm fields');
    }
    return {
      processNonce: raw.processNonce,
      realmId: raw.realmId
    };
  }

  private requireCurrentModuleRealm(raw: LiteRealm): LiteRealm {
    const realm = this.validateRealm(raw);
    if (
      this.activeRealm === null ||
      this.activeRealm.processNonce !== realm.processNonce ||
      this.activeRealm.realmId !== realm.realmId
    ) {
      throw new LiteError('E_LITE_STALE', 'Realm does not match active module realm');
    }
    return realm;
  }

  private validateNetworkKeys(input: LiteNetworkRequestInput): void {
    if (
      input === null ||
      input === undefined ||
      typeof input !== 'object' ||
      Array.isArray(input)
    ) {
      throw new LiteError('E_LITE_PROTOCOL', 'Invalid networkRequest input');
    }
    const keys = Object.keys(input);
    const required = ['realm', 'url', 'method', 'body', 'authenticated', 'download'];
    for (let i = 0; i < required.length; i++) {
      if (!keys.includes(required[i])) {
        throw new LiteError('E_LITE_PROTOCOL', `Missing networkRequest field: ${required[i]}`);
      }
    }
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (!required.includes(key) && key !== 'headers' && key !== 'requestId') {
        throw new LiteError('E_LITE_PROTOCOL', `Unexpected networkRequest field: ${key}`);
      }
    }
  }
}
