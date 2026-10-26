import { UITurboModule, UITurboModuleContext } from '@rnoh/react-native-openharmony';
import { HuksStateSeal } from './HuksStateSeal';
import { HuksCredentialStore } from './HuksCredentialStore';
import crypto from '@ohos.security.cryptoFramework';
import fs from '@ohos.file.fs';
import util from '@ohos.util';
import { BusinessError } from '@kit.BasicServicesKit';
import { SecurityErrorFactory, defaultSecurityErrorFactory } from './FoundationSecurityError';
import { FoundationFiles } from '@foundation/native-files';
export interface VerifyInput { algorithm: string; payload: string; signature: string; publicKey: string; }
export interface FileInfo { size: number; sha256: string; }
export class FoundationSecurity extends UITurboModule {
  private errorFactory: SecurityErrorFactory;
  constructor(ctx: UITurboModuleContext, errorFactory: SecurityErrorFactory = defaultSecurityErrorFactory) { super(ctx); this.errorFactory = errorFactory; }
  async seal(scope: string, payload: string): Promise<string> { return new HuksStateSeal(this.ctx.uiAbilityContext.abilityInfo.bundleName, false, this.errorFactory).seal(scope, payload); }
  async verifySeal(scope: string, payload: string, tag: string): Promise<boolean> { return new HuksStateSeal(this.ctx.uiAbilityContext.abilityInfo.bundleName, false, this.errorFactory).verifySeal(scope, payload, tag); }
  async write(namespace: string, key: string, value: string): Promise<void> {
    return new HuksCredentialStore(this.ctx.uiAbilityContext.filesDir, this.errorFactory).write(namespace, key, value);
  }
  async read(namespace: string, key: string): Promise<string | null> {
    return new HuksCredentialStore(this.ctx.uiAbilityContext.filesDir, this.errorFactory).read(namespace, key);
  }
  async delete(namespace: string, key: string): Promise<void> {
    return new HuksCredentialStore(this.ctx.uiAbilityContext.filesDir, this.errorFactory).delete(namespace, key);
  }
  async verify(input: VerifyInput): Promise<boolean> {
    if (input.algorithm !== 'ecdsa-p256-sha256' || input.payload.length > 1048576 || input.publicKey.length > 4096 || input.signature.length > 512) throw this.errorFactory('E_SECURITY', 'Invalid signature input');
    const b64 = new util.Base64Helper();
    try {
      const pair = await crypto.createAsyKeyGenerator('ECC256').convertKey({ data: b64.decodeSync(input.publicKey) }, null);
      const verifier = crypto.createVerify('ECC256|SHA256');
      await verifier.init(pair.pubKey);
      return await verifier.verify({ data: new util.TextEncoder().encodeInto(input.payload) }, { data: b64.decodeSync(input.signature) });
    } catch (error) { throw this.errorFactory('E_SECURITY', 'Signature check failed'); }
  }
  async sha256(payload: string): Promise<string> {
    const bytes = payload.length === 0 ? new Uint8Array(0) : new util.TextEncoder().encodeInto(payload);
    if (bytes.length > 1048576) throw this.errorFactory('E_SECURITY', 'Hash payload limit');
    const md = crypto.createMd('SHA256'); if (bytes.length > 0) await md.update({ data: bytes });
    return Array.from((await md.digest()).data).map((b: number) => b.toString(16).padStart(2, '0')).join('');
  }
  async inspectFile(handle: string): Promise<FileInfo> {
    return new FoundationFiles(this.ctx).inspectFile(handle);
  }
}
