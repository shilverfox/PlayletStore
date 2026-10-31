import systemDateTime from '@ohos.systemDateTime';
import { HarmonyReleaseAuthorityStore, AuthorityRecord } from './HarmonyReleaseAuthorityStore';
import { releaseCanonical } from './HarmonyReleasePlan';
interface ControlScope {
  appId: string;
  environment: string;
  channel: string;
  platform: string;
  audienceId: string;
}
interface Feature {
  type: string;
  default: Object;
  min?: number;
  max?: number;
  values?: string[];
}
interface Declaration {
  features: Record<string, Feature>;
  modules: string[];
  protectedModules: string[];
}
export interface ReleaseControlConfig {
  schemaVersion: number;
  enabled: boolean;
  scope: ControlScope;
  declaration: Declaration;
  publicKeys: Record<string, string>;
  maxTtlMs: number;
  minForegroundReadyMs: number;
}
interface Signature {
  algorithm: string;
  keyId: string;
  value: string;
}
interface Configuration {
  features: Record<string, Object>;
  disabledModules: string[];
  disableMode: string;
}
interface PolicyPayload extends ControlScope {
  schemaVersion: number;
  runtimeId: string;
  declarationSha256: string;
  revision: number;
  issuedAt: number;
  expiresAt: number;
  config: Configuration;
}
interface SignedPolicy {
  payload: PolicyPayload;
  signature: Signature;
}
export interface NativePolicyVerifyInput {
  algorithm: string;
  payload: string;
  signature: string;
  publicKey: string;
}
export interface NativePolicyCrypto {
  sha256(text: string): Promise<string>;
  verify(input: NativePolicyVerifyInput): Promise<boolean>;
}
interface PolicyIdentityScope extends ControlScope {
  runtimeId: string;
}
interface PolicyIdentity {
  domain: string;
  scope: PolicyIdentityScope;
  declarationSha256: string;
}
export interface PolicyClock {
  wall(): number;
  elapsed(): number;
}
class NativeMonotonicPolicyClock implements PolicyClock {
  wall(): number {
    return Date.now();
  }
  elapsed(): number {
    return systemDateTime.getUptime(systemDateTime.TimeType.STARTUP);
  }
}
export interface NativePolicyRenderLease {
  policyEpoch: number;
  validUntilMillis: number;
  sampledAtMillis: number;
  clockDomain: string;
}
export interface PolicySnapshot {
  status: string;
  revision: number;
  expiresAt: number | null;
  disabledModules: string[];
  candidateRejected: boolean;
}
function exact(value: Object, keys: string[]): void {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).sort().join(',') !== keys.slice().sort().join(',')
  )
    throw new Error('E_POLICY_SCHEMA');
}
function id(value: string): boolean {
  return (
    typeof value === 'string' &&
    /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value) &&
    !['__proto__', 'constructor', 'prototype'].includes(value)
  );
}
function integer(value: number, min: number = 0): void {
  if (!Number.isSafeInteger(value) || value < min) throw new Error('E_POLICY_NUMBER');
}
function ids(values: string[]): void {
  if (
    !Array.isArray(values) ||
    values.length > 128 ||
    new Set(values).size !== values.length ||
    values.some((v) => !id(v))
  )
    throw new Error('E_POLICY_MODULES');
}
/** Receives signed candidates, never an unsigned caller snapshot. Native-private
 * storage isolates ordinary TM callers, not an OS actor replaying valid files. */
export class HarmonyReleaseAdmission {
  private config: ReleaseControlConfig;
  private cached: SignedPolicy | undefined = undefined;
  private prior: AuthorityRecord | null = null;
  private failed: boolean = false;
  private rejected: boolean = false;
  private declarationDigest: string = '';
  private scopeKey: string = '';
  private anchorWall: number;
  private anchorElapsed: number;
  private queue: Promise<void> = Promise.resolve();
  private readonly clock: PolicyClock;
  private runtimeId: string;
  private store: HarmonyReleaseAuthorityStore | undefined;
  private crypto: NativePolicyCrypto;
  constructor(
    config: ReleaseControlConfig,
    runtimeId: string,
    store: HarmonyReleaseAuthorityStore | undefined,
    crypto: NativePolicyCrypto,
    clock?: PolicyClock
  ) {
    this.runtimeId = runtimeId;
    this.store = store;
    this.crypto = crypto;
    this.config = JSON.parse(releaseCanonical(config)) as ReleaseControlConfig;
    this.clock = clock ?? new NativeMonotonicPolicyClock();
    this.anchorWall = this.clock.wall();
    this.anchorElapsed = this.clock.elapsed();
    integer(this.anchorWall);
    integer(this.anchorElapsed);
    this.validateConfig();
  }
  static async create(
    config: ReleaseControlConfig,
    runtimeId: string,
    filesDir: string,
    bundleId: string,
    installationId: string,
    crypto: NativePolicyCrypto
  ): Promise<HarmonyReleaseAdmission> {
    const value = new HarmonyReleaseAdmission(config, runtimeId, undefined, crypto);
    if (!value.config.enabled) return value;
    await value.initialize();
    value.store = new HarmonyReleaseAuthorityStore(
      filesDir,
      bundleId,
      value.scopeKey,
      installationId
    );
    await value.restore();
    return value;
  }
  private validateConfig(): void {
    const c = this.config;
    exact(c, [
      'schemaVersion',
      'enabled',
      'scope',
      'declaration',
      'publicKeys',
      'maxTtlMs',
      'minForegroundReadyMs'
    ]);
    if (c.schemaVersion !== 1 || typeof c.enabled !== 'boolean') throw new Error('E_POLICY_CONFIG');
    exact(c.scope, ['appId', 'environment', 'channel', 'platform', 'audienceId']);
    if (
      !id(c.scope.appId) ||
      !id(c.scope.channel) ||
      !id(c.scope.audienceId) ||
      c.scope.platform !== 'harmony' ||
      !['development', 'staging', 'production'].includes(c.scope.environment)
    )
      throw new Error('E_POLICY_SCOPE');
    exact(c.declaration, ['features', 'modules', 'protectedModules']);
    ids(c.declaration.modules);
    ids(c.declaration.protectedModules);
    if (
      c.declaration.modules.some(
        (m: string) => m.startsWith('foundation-') && !c.declaration.protectedModules.includes(m)
      ) ||
      c.declaration.protectedModules.some((m: string) => !c.declaration.modules.includes(m))
    )
      throw new Error('E_POLICY_PROTECTED');
    if (
      !c.declaration.features ||
      typeof c.declaration.features !== 'object' ||
      Array.isArray(c.declaration.features) ||
      Object.keys(c.declaration.features).length > 128
    )
      throw new Error('E_POLICY_FEATURE');
    for (const name of Object.keys(c.declaration.features)) {
      if (!id(name)) throw new Error('E_POLICY_FEATURE');
      const f = c.declaration.features[name];
      if (f.type === 'boolean') {
        exact(f, ['type', 'default']);
        if (typeof f.default !== 'boolean') throw new Error('E_POLICY_FEATURE');
      } else if (f.type === 'number') {
        exact(f, ['type', 'default', 'min', 'max']);
        if (
          typeof f.default !== 'number' ||
          typeof f.min !== 'number' ||
          typeof f.max !== 'number' ||
          !Number.isFinite(f.default) ||
          !Number.isFinite(f.min) ||
          !Number.isFinite(f.max) ||
          f.min > f.max ||
          f.default < f.min ||
          f.default > f.max
        )
          throw new Error('E_POLICY_FEATURE');
      } else if (f.type === 'string') {
        exact(f, ['type', 'default', 'values']);
        if (
          !Array.isArray(f.values) ||
          f.values.length < 1 ||
          f.values.length > 64 ||
          new Set(f.values).size !== f.values.length ||
          f.values.some((v) => typeof v !== 'string' || v.length > 256 || /[\x00-\x1f]/.test(v)) ||
          typeof f.default !== 'string' ||
          !f.values.includes(f.default as string)
        )
          throw new Error('E_POLICY_FEATURE');
      } else throw new Error('E_POLICY_FEATURE');
    }
    integer(c.maxTtlMs, 1);
    integer(c.minForegroundReadyMs, 1);
    if (c.maxTtlMs > 86400000 || c.minForegroundReadyMs > 10000) throw new Error('E_POLICY_CONFIG');
    if (
      !c.publicKeys ||
      typeof c.publicKeys !== 'object' ||
      Array.isArray(c.publicKeys) ||
      Object.keys(c.publicKeys).length > 16 ||
      Object.keys(c.publicKeys).some(
        (k) => !id(k) || typeof c.publicKeys[k] !== 'string' || c.publicKeys[k].length > 4096
      )
    )
      throw new Error('E_POLICY_KEYS');
    if (
      c.enabled &&
      (!/^harmony:sha256:[a-f0-9]{64}$/.test(this.runtimeId) ||
        Object.keys(c.publicKeys).length < 1)
    )
      throw new Error('E_POLICY_KEYS');
  }
  private now(): number {
    const wall = this.clock.wall(),
      elapsed = this.clock.elapsed();
    integer(wall);
    integer(elapsed);
    if (
      elapsed < this.anchorElapsed ||
      wall < this.anchorWall ||
      wall < (this.prior?.lastWall ?? 0)
    )
      throw new Error('E_POLICY_CLOCK');
    return Math.max(wall, this.anchorWall + (elapsed - this.anchorElapsed));
  }
  private async initialize(): Promise<void> {
    if (this.scopeKey) return;
    this.declarationDigest = await this.crypto.sha256(releaseCanonical(this.config.declaration));
    const c = this.config.scope;
    const scope: PolicyIdentityScope = {
      appId: c.appId,
      environment: c.environment,
      channel: c.channel,
      platform: c.platform,
      audienceId: c.audienceId,
      runtimeId: this.runtimeId
    };
    const identity: PolicyIdentity = {
      domain: 'foundation-config-v1',
      scope: scope,
      declarationSha256: this.declarationDigest
    };
    this.scopeKey = await this.crypto.sha256(releaseCanonical(identity));
    if (!/^[a-f0-9]{64}$/.test(this.scopeKey) || !/^[a-f0-9]{64}$/.test(this.declarationDigest))
      throw new Error('E_POLICY_DIGEST');
  }
  private async verified(input: Object, allowExpired: boolean): Promise<SignedPolicy> {
    if (new utilByteSize().length(releaseCanonical(input)) > 65536)
      throw new Error('E_POLICY_BYTES');
    const s = JSON.parse(releaseCanonical(input)) as SignedPolicy;
    exact(s, ['payload', 'signature']);
    const p = s.payload;
    exact(p, [
      'schemaVersion',
      'appId',
      'environment',
      'channel',
      'platform',
      'runtimeId',
      'audienceId',
      'declarationSha256',
      'revision',
      'issuedAt',
      'expiresAt',
      'config'
    ]);
    if (
      p.schemaVersion !== 1 ||
      p.runtimeId !== this.runtimeId ||
      p.declarationSha256 !== this.declarationDigest
    )
      throw new Error('E_POLICY_SCOPE');
    for (const key of ['appId', 'environment', 'channel', 'platform', 'audienceId'])
      if (
        (p as Object as Record<string, Object>)[key] !==
        (this.config.scope as Object as Record<string, Object>)[key]
      )
        throw new Error('E_POLICY_SCOPE');
    integer(p.revision, 1);
    integer(p.issuedAt);
    integer(p.expiresAt, 1);
    const now = this.now();
    if (
      p.expiresAt <= p.issuedAt ||
      p.expiresAt - p.issuedAt > this.config.maxTtlMs ||
      p.issuedAt > now ||
      (!allowExpired && p.expiresAt <= now)
    )
      throw new Error('E_POLICY_EXPIRED');
    exact(p.config, ['features', 'disabledModules', 'disableMode']);
    if (p.config.disableMode !== 'new-entry-and-next-restart') throw new Error('E_POLICY_MODE');
    ids(p.config.disabledModules);
    if (
      p.config.disabledModules.some(
        (m) =>
          !this.config.declaration.modules.includes(m) ||
          this.config.declaration.protectedModules.includes(m)
      )
    )
      throw new Error('E_POLICY_PROTECTED');
    exact(p.config.features, Object.keys(this.config.declaration.features));
    for (const name of Object.keys(p.config.features)) {
      const value = p.config.features[name],
        f = this.config.declaration.features[name];
      if (
        (f.type === 'boolean' && typeof value !== 'boolean') ||
        (f.type === 'number' &&
          (typeof value !== 'number' ||
            !Number.isFinite(value) ||
            (value as number) < f.min! ||
            (value as number) > f.max!)) ||
        (f.type === 'string' && (typeof value !== 'string' || !f.values!.includes(value as string)))
      )
        throw new Error('E_POLICY_FEATURE');
    }
    exact(s.signature, ['algorithm', 'keyId', 'value']);
    if (
      s.signature.algorithm !== 'ecdsa-p256-sha256' ||
      !id(s.signature.keyId) ||
      !Object.keys(this.config.publicKeys).includes(s.signature.keyId) ||
      typeof s.signature.value !== 'string' ||
      s.signature.value.length > 128 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(s.signature.value)
    )
      throw new Error('E_POLICY_SIGNATURE');
    const verification: NativePolicyVerifyInput = {
      algorithm: s.signature.algorithm,
      payload: releaseCanonical(p),
      signature: s.signature.value,
      publicKey: this.config.publicKeys[s.signature.keyId]
    };
    if (!(await this.crypto.verify(verification))) throw new Error('E_POLICY_SIGNATURE');
    if (!allowExpired && p.expiresAt <= this.now()) throw new Error('E_POLICY_EXPIRED');
    return s;
  }
  restore(): Promise<PolicySnapshot> {
    const work = this.queue.then(async (): Promise<PolicySnapshot> => {
      if (!this.config.enabled) return this.snapshot();
      try {
        await this.initialize();
        const prior = await this.store!.load();
        if (prior) {
          this.prior = prior;
          const signed = await this.verified(prior.signed, true);
          if (
            signed.payload.revision !== prior.revision ||
            (await this.crypto.sha256(releaseCanonical(signed.payload))) !== prior.payloadDigest
          )
            throw new Error('E_POLICY_FLOOR');
          this.cached = signed;
        }
        return this.snapshot();
      } catch (error) {
        this.failed = true;
        throw error as Error;
      }
    });
    this.queue = work.then(
      () => {},
      () => {}
    );
    return work;
  }
  accept(input: Object): Promise<PolicySnapshot> {
    // Capture caller data before the first await; later producer mutation is not authority.
    const captured = JSON.parse(releaseCanonical(input)) as Object;
    const work = this.queue.then(async (): Promise<PolicySnapshot> => {
      if (!this.config.enabled) throw new Error('E_POLICY_DISABLED');
      if (this.failed) throw new Error('E_POLICY_AUTHORITY');
      await this.initialize();
      let signed: SignedPolicy;
      try {
        signed = await this.verified(captured, false);
        const digest = await this.crypto.sha256(releaseCanonical(signed.payload));
        let prior: AuthorityRecord | null;
        try {
          prior = await this.store!.load();
        } catch (error) {
          this.failed = true;
          throw error as Error;
        }
        if (
          prior &&
          (signed.payload.revision < prior.revision ||
            (signed.payload.revision === prior.revision && digest !== prior.payloadDigest))
        )
          throw new Error('E_POLICY_REGRESSION');
        const value: AuthorityRecord = {
          revision: signed.payload.revision,
          payloadDigest: digest,
          lastWall: this.now(),
          signed
        };
        try {
          await this.store!.publish(value);
        } catch (error) {
          this.failed = true;
          throw error as Error;
        }
        this.prior = value;
        this.cached = signed;
        this.rejected = false;
        return this.snapshot();
      } catch (error) {
        this.rejected = true;
        throw error as Error;
      }
    });
    this.queue = work.then(
      () => {},
      () => {}
    );
    return work;
  }
  snapshot(): PolicySnapshot {
    if (!this.config.enabled)
      return {
        status: 'disabled',
        revision: 0,
        expiresAt: null,
        disabledModules: [],
        candidateRejected: this.rejected
      };
    let valid = false;
    try {
      valid = !this.failed && !!this.cached && this.cached.payload.expiresAt > this.now();
    } catch (error) {
      this.failed = true;
    }
    return {
      status: this.failed
        ? 'authority-error'
        : !this.cached
          ? 'unavailable'
          : valid
            ? 'valid'
            : 'expired',
      revision: this.cached?.payload.revision ?? 0,
      expiresAt: this.cached?.payload.expiresAt ?? null,
      disabledModules: this.cached ? this.cached.payload.config.disabledModules.slice() : [],
      candidateRejected: this.rejected
    };
  }
  async nativeRenderLease(moduleIds: string[]): Promise<NativePolicyRenderLease> {
    // Native-only producer; no TM mapping. Floor/signature admission precedes the
    // final synchronous samples. STARTUP milliseconds match native CLOCK_BOOTTIME.
    const captured = moduleIds.slice();
    await this.admit(captured, false);
    const elapsed = this.clock.elapsed(),
      now = this.now(),
      value = this.snapshot();
    integer(elapsed);
    if (
      value.status !== 'valid' ||
      !this.cached ||
      captured.some((id) => value.disabledModules.includes(id))
    )
      throw new Error('E_POLICY_AUTHORITY');
    const remaining = Math.min(30000, this.cached.payload.expiresAt - now);
    integer(remaining, 1);
    const until = elapsed + remaining;
    integer(until, 1);
    return {
      policyEpoch: this.cached.payload.revision,
      validUntilMillis: until,
      sampledAtMillis: elapsed,
      clockDomain: 'ohos-startup-boottime-ms-v1'
    };
  }
  /** Native-only final health critical section; not exposed as a TM lease. */
  async withNativeCheckpoint<T>(
    moduleIds: string[],
    work: (assert: () => void) => Promise<T>
  ): Promise<T> {
    const captured = moduleIds.slice();
    await this.admit(captured, false);
    if (!this.cached || !this.prior) throw new Error('E_POLICY_AUTHORITY');
    const revision = this.cached.payload.revision,
      digest = this.prior.payloadDigest;
    return this.store!.withReadCheckpoint(
      revision,
      digest,
      async (diskAssert: () => void): Promise<T> => {
        const assert = (): void => {
          diskAssert();
          const value = this.snapshot();
          if (
            value.status !== 'valid' ||
            value.revision !== revision ||
            captured.some((id) => value.disabledModules.includes(id))
          )
            throw new Error('E_POLICY_CHECKPOINT_REVOKED');
        };
        assert();
        return work(assert);
      }
    );
  }
  async admit(moduleIds: string[], healthyRunning: boolean = false): Promise<string> {
    const captured = moduleIds.slice();
    ids(captured);
    if (this.snapshot().status !== 'valid') throw new Error('E_POLICY_AUTHORITY');
    try {
      const current = await this.store!.load();
      if (
        !current ||
        !this.prior ||
        current.revision !== this.prior.revision ||
        current.payloadDigest !== this.prior.payloadDigest
      )
        throw new Error('E_POLICY_FLOOR');
    } catch (error) {
      this.failed = true;
      throw error as Error;
    }
    const value = this.snapshot();
    if (value.status !== 'valid') throw new Error('E_POLICY_AUTHORITY');
    if (captured.some((id) => !this.config.declaration.modules.includes(id)))
      throw new Error('E_POLICY_MODULES');
    if (captured.some((id) => value.disabledModules.includes(id))) {
      if (healthyRunning) return 'restart-required';
      throw new Error('E_POLICY_DISABLED');
    }
    return 'admitted';
  }
}
// Bounded UTF-8 size without relying on JS TextEncoder in native ArkTS.
class utilByteSize {
  length(value: string): number {
    let n = 0;
    for (let i = 0; i < value.length; i++) {
      const c = value.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff) {
        const low = value.charCodeAt(++i);
        if (!(low >= 0xdc00 && low <= 0xdfff)) throw new Error('E_POLICY_UTF8');
        n += 4;
      } else if (c >= 0xdc00 && c <= 0xdfff) throw new Error('E_POLICY_UTF8');
      else n += c < 128 ? 1 : c < 2048 ? 2 : 3;
    }
    return n;
  }
}
