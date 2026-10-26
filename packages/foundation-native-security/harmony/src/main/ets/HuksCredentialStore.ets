import huks from '@ohos.security.huks';
import crypto from '@ohos.security.cryptoFramework';
import fs from '@ohos.file.fs';
import util from '@ohos.util';
import { BusinessError } from '@kit.BasicServicesKit';
import { SecurityErrorFactory, defaultSecurityErrorFactory } from './FoundationSecurityError';
interface Envelope { version: number; nonce: string; ciphertext: string; }
export class HuksCredentialStore {
  private static queue: Promise<void> = Promise.resolve();
  private filesDir: string;
  private errorFactory: SecurityErrorFactory;
  constructor(filesDir: string, errorFactory: SecurityErrorFactory = defaultSecurityErrorFactory) { this.filesDir = filesDir; this.errorFactory = errorFactory; }
  private run<T>(work: () => Promise<T>): Promise<T> {
    const result = HuksCredentialStore.queue.then(work).catch(() => { throw this.errorFactory('E_STORAGE', 'Secure storage operation failed'); });
    HuksCredentialStore.queue = result.then(() => {}, () => {});
    return result;
  }
  private identity(namespace: string, key: string): string {
    if (![namespace, key].every((v: string) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(v))) throw this.errorFactory('E_INVALID_REQUEST', 'Invalid secure storage key');
    const md = crypto.createMd('SHA256');
    md.updateSync({ data: new util.TextEncoder().encodeInto('foundation-huks-v1/' + namespace + '/' + key) });
    return Array.from(md.digestSync().data).map((v: number) => v.toString(16).padStart(2, '0')).join('');
  }
  private exists(path: string): boolean {
    try { const info = fs.lstatSync(path); if (info.isSymbolicLink()) throw new Error('Symlink'); return true; }
    catch (error) { if ((error as BusinessError).code === 13900002) return false; throw this.errorFactory('E_STORAGE', 'Secure path invalid'); }
  }
  private root(): string {
    const path = this.filesDir + '/foundation-secure';
    if (!this.exists(path)) fs.mkdirSync(path);
    if (!fs.lstatSync(path).isDirectory()) throw this.errorFactory('E_STORAGE', 'Secure directory invalid');
    return path;
  }
  private syncRoot(): void {
    const fd = fs.openSync(this.root(), fs.OpenMode.READ_ONLY | fs.OpenMode.DIR | fs.OpenMode.NOFOLLOW);
    try { fs.fsyncSync(fd.fd); } finally { fs.closeSync(fd); }
  }
  private properties(purpose: number): huks.HuksParam[] {
    return [
      { tag: huks.HuksTag.HUKS_TAG_ALGORITHM, value: huks.HuksKeyAlg.HUKS_ALG_AES },
      { tag: huks.HuksTag.HUKS_TAG_KEY_SIZE, value: huks.HuksKeySize.HUKS_AES_KEY_SIZE_256 },
      { tag: huks.HuksTag.HUKS_TAG_PURPOSE, value: purpose },
      { tag: huks.HuksTag.HUKS_TAG_BLOCK_MODE, value: huks.HuksCipherMode.HUKS_MODE_GCM },
      { tag: huks.HuksTag.HUKS_TAG_PADDING, value: huks.HuksKeyPadding.HUKS_PADDING_NONE }
    ];
  }
  private async crypt(alias: string, data: Uint8Array, nonce: Uint8Array, decrypt: boolean): Promise<Uint8Array> {
    const props = this.properties(decrypt ? huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_DECRYPT : huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_ENCRYPT);
    props.push({ tag: huks.HuksTag.HUKS_TAG_NONCE, value: nonce });
    props.push({ tag: huks.HuksTag.HUKS_TAG_ASSOCIATED_DATA, value: new util.TextEncoder().encodeInto(alias + '/v1') });
    if (decrypt) props.push({ tag: huks.HuksTag.HUKS_TAG_AE_TAG, value: data.slice(data.length - 16) });
    const options: huks.HuksOptions = { properties: props, inData: decrypt ? data.slice(0, data.length - 16) : data };
    const session = await huks.initSession(alias, options);
    try {
      const result = await huks.finishSession(session.handle, options);
      if (!result.outData) throw new Error('HUKS output absent');
      return result.outData;
    } catch (error) {
      try { await huks.abortSession(session.handle, { properties: [] }); } catch (abortError) {}
      throw this.errorFactory('E_STORAGE', 'HUKS operation or authentication failed');
    }
  }
  async write(namespace: string, key: string, value: string): Promise<void> {
    // Empty UTF-8 has an exact representation; do not depend on platform empty codec output.
    const id = this.identity(namespace, key); const bytes = value.length === 0 ? new Uint8Array(0) : new util.TextEncoder().encodeInto(value);
    if (bytes.length > 65536) { bytes.fill(0); throw this.errorFactory('E_STORAGE', 'Credential exceeds 64 KiB UTF-8'); }
    try {
    return await this.run<void>(async () => {
      const alias = 'foundation.' + id;
      // Query errors must not create a directory, record or replacement key.
      const keyExists = await huks.hasKeyItem(alias, { properties: [] });
      const path = this.root() + '/' + id + '.json';
      if (!keyExists) {
        if (this.exists(path)) throw this.errorFactory('E_STORAGE', 'Existing record key missing');
        const props = this.properties(huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_ENCRYPT | huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_DECRYPT);
        props.push({ tag: huks.HuksTag.HUKS_TAG_KEY_STORAGE_FLAG, value: huks.HuksKeyStorageType.HUKS_STORAGE_PERSISTENT });
        await huks.generateKeyItem(alias, { properties: props });
      }
      const nonce = (await crypto.createRandom().generateRandom(12)).data;
      // One-byte version marker permits empty strings without zero-length HUKS input.
      const plaintext = new Uint8Array(bytes.length + 1); plaintext[0] = 1; plaintext.set(bytes, 1);
      let encrypted: Uint8Array;
      try { encrypted = await this.crypt(alias, plaintext, nonce, false); }
      finally { plaintext.fill(0); }
      if (encrypted.length !== plaintext.length + 16) throw this.errorFactory('E_STORAGE', 'Invalid encrypted result');
      const b64 = new util.Base64Helper();
      const envelope: Envelope = { version: 1, nonce: b64.encodeToStringSync(nonce), ciphertext: b64.encodeToStringSync(encrypted) };
      const temp = path + '.' + util.generateRandomUUID(true) + '.tmp';
      this.exists(path); if (this.exists(temp)) throw this.errorFactory('E_STORAGE', 'Temporary conflict');
      try {
      const file = fs.openSync(temp, fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY | fs.OpenMode.NOFOLLOW);
      try {
        const encoded = new util.TextEncoder().encodeInto(JSON.stringify(envelope)); let offset = 0;
        while (offset < encoded.length) { const n = fs.writeSync(file.fd, encoded.slice(offset).buffer); if (n <= 0) throw new Error('Short write'); offset += n; }
        fs.fsyncSync(file.fd);
      } finally { fs.closeSync(file); }
      this.exists(path); fs.renameSync(temp, path); this.syncRoot();
      } finally { if (this.exists(temp)) fs.unlinkSync(temp); }
    });
    } finally { bytes.fill(0); }
  }
  async read(namespace: string, key: string): Promise<string | null> {
    const id = this.identity(namespace, key);
    return this.run<string | null>(async () => {
      const path = this.root() + '/' + id + '.json'; if (!this.exists(path)) return null;
      const info = fs.lstatSync(path); if (!info.isFile() || info.size > 100000) throw this.errorFactory('E_STORAGE', 'Secure record invalid');
      const file = fs.openSync(path, fs.OpenMode.READ_ONLY | fs.OpenMode.NOFOLLOW); const raw = new Uint8Array(info.size);
      try { let offset = 0; while (offset < raw.length) { const part = new ArrayBuffer(raw.length - offset); const n = fs.readSync(file.fd, part); if (n <= 0) throw new Error('Short read'); raw.set(new Uint8Array(part, 0, n), offset); offset += n; } }
      finally { fs.closeSync(file); }
      try {
        const record = JSON.parse(new util.TextDecoder('utf-8', { fatal: true }).decodeWithStream(raw)) as Envelope;
        if (record.version !== 1 || typeof record.nonce !== 'string' || typeof record.ciphertext !== 'string') throw new Error('Envelope invalid');
        const b64 = new util.Base64Helper(); const nonce = b64.decodeSync(record.nonce); const ciphertext = b64.decodeSync(record.ciphertext);
        if (nonce.length !== 12 || ciphertext.length < 17 || ciphertext.length > 65553) throw new Error('Cipher length invalid');
        const plaintext = await this.crypt('foundation.' + id, ciphertext, nonce, true);
        try {
          if (plaintext.length < 1 || plaintext[0] !== 1 || plaintext.length > 65537) throw new Error('Plaintext format invalid');
          return plaintext.length === 1 ? '' : new util.TextDecoder('utf-8', { fatal: true }).decodeToString(plaintext.subarray(1));
        } finally { plaintext.fill(0); }
      } catch (error) { throw this.errorFactory('E_STORAGE', 'Secure record authentication or decoding failed'); }
    });
  }
  async delete(namespace: string, key: string): Promise<void> {
    const id = this.identity(namespace, key);
    return this.run<void>(async () => {
      const alias = 'foundation.' + id;
      // A failed existence query is not permission to delete a readable record.
      const keyExists = await huks.hasKeyItem(alias, { properties: [] });
      const path = this.root() + '/' + id + '.json';
      if (this.exists(path)) { fs.unlinkSync(path); this.syncRoot(); }
      if (keyExists) await huks.deleteKeyItem(alias, { properties: [] });
    });
  }
}
