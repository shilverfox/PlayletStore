import huks from '@ohos.security.huks';
import util from '@ohos.util';
import { SecurityErrorFactory, defaultSecurityErrorFactory } from './FoundationSecurityError';
// App-private persistent HUKS keys. This authenticates state, not arbitrary JS isolation.
export class HuksStateSeal {
  private bundleId: string;
  private bootDomain: boolean;
  private errorFactory: SecurityErrorFactory;
  constructor(bundleId: string, bootDomain: boolean = false, errorFactory: SecurityErrorFactory = defaultSecurityErrorFactory) { this.bundleId = bundleId; this.bootDomain = bootDomain; this.errorFactory = errorFactory; }
  private alias(scope: string): string { return (this.bootDomain ? 'foundation.boot.v1.' : 'foundation.state.v1.') + scope; }
  async hasKey(scope: string): Promise<boolean> { return huks.hasKeyItem(this.alias(scope), {properties: []}); }
  private static queue: Promise<void> = Promise.resolve();
  private properties(): huks.HuksParam[] {
    return [
      { tag: huks.HuksTag.HUKS_TAG_ALGORITHM, value: huks.HuksKeyAlg.HUKS_ALG_HMAC },
      { tag: huks.HuksTag.HUKS_TAG_KEY_SIZE, value: huks.HuksKeySize.HUKS_AES_KEY_SIZE_256 },
      { tag: huks.HuksTag.HUKS_TAG_PURPOSE, value: huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_MAC },
      { tag: huks.HuksTag.HUKS_TAG_DIGEST, value: huks.HuksKeyDigest.HUKS_DIGEST_SHA256 }
    ];
  }
  private input(scope: string, payload: string): Uint8Array {
    if (typeof scope !== 'string' || !/^[a-f0-9]{64}$/.test(scope) || typeof payload !== 'string') throw this.errorFactory('E_SECURITY', 'Invalid seal input');
    const bytes = new util.TextEncoder().encodeInto(payload);
    if (bytes.length > 1048576) throw this.errorFactory('E_SECURITY', 'Seal body exceeds 1 MiB UTF-8');
    return new util.TextEncoder().encodeInto(this.bootDomain ? 'foundation-native-boot-v1\u0000' + this.bundleId + '\u0000' + payload : 'foundation-release-state-v1\u0000' + this.bundleId + '\u0000' + scope + '\u0000' + payload);
  }
  private run<T>(work: () => Promise<T>): Promise<T> {
    const result = HuksStateSeal.queue.then(work).catch(() => { throw this.errorFactory('E_SECURITY', 'State authentication unavailable'); });
    HuksStateSeal.queue = result.then(() => {}, () => {}); return result;
  }
  private async mac(alias: string, bytes: Uint8Array): Promise<Uint8Array> {
    const properties = this.properties();
    const session = await huks.initSession(alias, { properties: properties });
    try {
      // Keep each IPC input bounded; every payload byte enters exactly once.
      let offset = 0;
      while (bytes.length - offset > 4096) {
        await huks.updateSession(session.handle, { properties: properties, inData: bytes.slice(offset, offset + 4096) });
        offset += 4096;
      }
      const result = await huks.finishSession(session.handle, { properties: properties, inData: bytes.slice(offset) });
      if (!result.outData || result.outData.length !== 32) throw new Error('Invalid HUKS MAC length');
      return result.outData;
    } catch (error) {
      try { await huks.abortSession(session.handle, { properties: [] }); } catch (abortError) {}
      throw this.errorFactory('E_SECURITY', 'HUKS state MAC operation failed');
    }
  }
  async seal(scope: string, payload: string): Promise<string> {
    const bytes = this.input(scope, payload);
    return this.run<string>(async () => {
      const alias = this.alias(scope);
      if (!(await huks.hasKeyItem(alias, { properties: [] }))) {
        const properties = this.properties();
        properties.push({ tag: huks.HuksTag.HUKS_TAG_KEY_STORAGE_FLAG, value: huks.HuksKeyStorageType.HUKS_STORAGE_PERSISTENT });
        await huks.generateKeyItem(alias, { properties: properties });
      }
      return new util.Base64Helper().encodeToStringSync(await this.mac(alias, bytes));
    });
  }
  async verifySeal(scope: string, payload: string, tag: string): Promise<boolean> {
    const bytes = this.input(scope, payload);
    if (typeof tag !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(tag)) return false;
    const b64 = new util.Base64Helper(); const expected = b64.decodeSync(tag);
    if (expected.length !== 32 || b64.encodeToStringSync(expected) !== tag) return false;
    return this.run<boolean>(async () => {
      const alias = this.alias(scope);
      if (!(await huks.hasKeyItem(alias, { properties: [] }))) return false;
      const actual = await this.mac(alias, bytes);
      // Fixed 32-byte traversal; no content-dependent early return. ArkTS timing is not hardware attested.
      let mismatch = 0;
      for (let i = 0; i < 32; i++) mismatch |= actual[i] ^ expected[i];
      return mismatch === 0;
    });
  }
}
