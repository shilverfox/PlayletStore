import common from '@ohos.app.ability.common';
import fs from '@ohos.file.fs';
import huks from '@ohos.security.huks';
import crypto from '@ohos.security.cryptoFramework';
import util from '@ohos.util';
import systemDateTime from '@ohos.systemDateTime';
import { BusinessError } from '@kit.BasicServicesKit';
import { HuksStateSeal } from '@foundation/native-security';
import { FoundationImageError } from './FoundationImageError';

export interface FoundationImageSessionIdentity {
  installation: string;
  appId: string;
  environment: string;
  accountId: string | null;
  generation: number;
}
export interface FoundationImageIdentityAuthority extends FoundationImageSessionIdentity {
  phase: string;
  cleanupPending: boolean;
}
export interface FoundationImageIdentityProvider {
  // Native authority holds Boot -> Session throughout work. Work must not
  // re-enter either authority; Image takes only its own subordinate OS lock.
  withCurrentIdentity<T>(
    work: (identity: FoundationImageIdentityAuthority) => Promise<T>
  ): Promise<T>;
}
export interface ImageIdentity extends FoundationImageSessionIdentity {
  accountId: string;
}
export interface ImageIdentityInput {
  protocolVersion: number;
  identity: ImageIdentity;
}
export interface ImageIdentityReceipt {
  protocolVersion: number;
  identity: ImageIdentity;
  status: string;
}
interface IdentityRecord {
  identity: ImageIdentity;
  status: string;
}
interface IdentityDocument {
  formatVersion: number;
  revision: number;
  previousDigest: string;
  records: IdentityRecord[];
  selection: ImageIdentity | null;
}
interface SealEnvelope {
  formatVersion: number;
  body: string;
  tag: string;
}
interface ProtectedFloor {
  version: number;
  digest: string;
  alias: string;
}
function check(ok: boolean, code: string = 'E_IMAGE_LEDGER_AUTH'): void {
  if (!ok) throw new FoundationImageError(code, 'Image identity unavailable');
}
export function imageIdentityDigest(value: string): string {
  const md = crypto.createMd('SHA256');
  md.updateSync({ data: new util.TextEncoder().encodeInto(value) });
  return Array.from(md.digestSync().data)
    .map((x: number) => x.toString(16).padStart(2, '0'))
    .join('');
}
export function imageIdentityKey(i: FoundationImageSessionIdentity): string {
  return JSON.stringify([i.installation, i.appId, i.environment, i.accountId, i.generation]);
}
export function copyImageIdentity(i: ImageIdentity): ImageIdentity {
  return {
    installation: i.installation,
    appId: i.appId,
    environment: i.environment,
    accountId: i.accountId,
    generation: i.generation
  };
}
export function validateImageIdentity(i: ImageIdentity): void {
  check(
    i !== null &&
      typeof i === 'object' &&
      Object.keys(i).sort().join(',') === 'accountId,appId,environment,generation,installation',
    'E_IMAGE_IDENTITY'
  );
  for (const text of [i.installation, i.appId, i.environment, i.accountId])
    check(
      typeof text === 'string' &&
        text.length > 0 &&
        text.length <= 256 &&
        text.trim() === text &&
        !/[\x00-\x1f\x7f]/.test(text),
      'E_IMAGE_IDENTITY'
    );
  check(
    ['development', 'staging', 'production'].includes(i.environment) &&
      Number.isSafeInteger(i.generation) &&
      i.generation >= 1,
    'E_IMAGE_IDENTITY'
  );
}
/** Authenticated recoverable identity metadata; only exact derived namespaces
 * are removed by the caller. Legacy account caches are never adopted/deleted. */
export class FoundationImageIdentityLedger {
  private readonly root: string;
  private readonly app: string;
  private readonly seal: HuksStateSeal;
  private installation = '';
  private scope = '';
  private prefix = '';
  constructor(context: common.UIAbilityContext) {
    this.root = context.filesDir + '/foundation-image-identities-v2';
    this.app = context.abilityInfo.bundleName;
    this.seal = new HuksStateSeal(this.app, true);
  }
  private exists(path: string): boolean {
    try {
      const s = fs.lstatSync(path);
      check(!s.isSymbolicLink(), 'E_IMAGE_LEDGER_PATH');
      return true;
    } catch (e) {
      if ((e as BusinessError).code === 13900002) return false;
      throw e as Error;
    }
  }
  private directory(): void {
    if (!this.exists(this.root)) fs.mkdirSync(this.root);
    check(fs.lstatSync(this.root).isDirectory(), 'E_IMAGE_LEDGER_PATH');
  }
  private sync(): void {
    const f = fs.openSync(
      this.root,
      fs.OpenMode.READ_ONLY | fs.OpenMode.DIR | fs.OpenMode.NOFOLLOW
    );
    try {
      fs.fsyncSync(f.fd);
    } finally {
      fs.closeSync(f);
    }
  }
  private read(name: string): string | null {
    const path = this.root + '/' + name;
    if (!this.exists(path)) return null;
    const st = fs.lstatSync(path);
    check(st.isFile() && st.size > 0 && st.size <= 400000, 'E_IMAGE_LEDGER_CORRUPT');
    const file = fs.openSync(
      path,
      fs.OpenMode.READ_ONLY | fs.OpenMode.NOFOLLOW | fs.OpenMode.NONBLOCK
    );
    try {
      const bytes = new Uint8Array(st.size);
      let offset = 0;
      while (offset < bytes.length) {
        const part = new ArrayBuffer(bytes.length - offset);
        const n = fs.readSync(file.fd, part);
        check(n > 0);
        bytes.set(new Uint8Array(part, 0, n), offset);
        offset += n;
      }
      return new util.TextDecoder('utf-8', { fatal: true }).decodeToString(bytes);
    } finally {
      fs.closeSync(file);
    }
  }
  private write(name: string, text: string): void {
    const bytes = new util.TextEncoder().encodeInto(text);
    check(bytes.length <= 400000, 'E_IMAGE_LEDGER_CAPACITY');
    const path = this.root + '/' + name,
      tmp = this.root + '/' + util.generateRandomUUID(false) + '.part';
    check(!this.exists(tmp));
    this.exists(path);
    const file = fs.openSync(
      tmp,
      fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY | fs.OpenMode.NOFOLLOW
    );
    try {
      let offset = 0;
      while (offset < bytes.length) {
        const n = fs.writeSync(file.fd, bytes.slice(offset).buffer);
        check(n > 0);
        offset += n;
      }
      fs.fsyncSync(file.fd);
    } finally {
      fs.closeSync(file);
    }
    this.exists(path);
    fs.renameSync(tmp, path);
    this.sync();
  }
  private remove(name: string): void {
    const path = this.root + '/' + name;
    if (this.exists(path)) {
      check(fs.lstatSync(path).isFile());
      fs.unlinkSync(path);
      this.sync();
    }
  }
  private async floor(): Promise<ProtectedFloor | null> {
    let version = 0,
      digest = '',
      selected = '';
    for (const alias of (await huks.listAliases({ properties: [] })).keyAliases) {
      if (!alias.startsWith(this.prefix)) continue;
      const m = /^([1-9][0-9]{0,15})\.([a-f0-9]{64})$/.exec(alias.slice(this.prefix.length));
      check(m !== null);
      const candidate = Number(m![1]);
      check(Number.isSafeInteger(candidate) && candidate > 0);
      if (version === candidate) check(digest === m![2]);
      if (candidate > version) {
        version = candidate;
        digest = m![2];
        selected = alias;
      }
    }
    return version === 0 ? null : { version, digest, alias: selected };
  }
  private async advance(version: number, digest: string): Promise<void> {
    const old = await this.floor();
    if (old?.version === version) {
      check(old.digest === digest);
      return;
    }
    check(version === (old?.version ?? 0) + 1);
    const alias = this.prefix + version + '.' + digest;
    const properties: huks.HuksParam[] = [
      { tag: huks.HuksTag.HUKS_TAG_ALGORITHM, value: huks.HuksKeyAlg.HUKS_ALG_HMAC },
      { tag: huks.HuksTag.HUKS_TAG_KEY_SIZE, value: 256 },
      { tag: huks.HuksTag.HUKS_TAG_PURPOSE, value: huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_MAC },
      { tag: huks.HuksTag.HUKS_TAG_DIGEST, value: huks.HuksKeyDigest.HUKS_DIGEST_SHA256 },
      {
        tag: huks.HuksTag.HUKS_TAG_KEY_STORAGE_FLAG,
        value: huks.HuksKeyStorageType.HUKS_STORAGE_PERSISTENT
      }
    ];
    await huks.generateKeyItem(alias, { properties });
    const found = await this.floor();
    check(found?.version === version && found.digest === digest);
  }
  private async pruneFloor(): Promise<void> {
    const top = await this.floor();
    if (!top) return;
    for (const alias of (await huks.listAliases({ properties: [] })).keyAliases)
      if (alias.startsWith(this.prefix) && alias !== top.alias) {
        const m = /^([1-9][0-9]{0,15})\.([a-f0-9]{64})$/.exec(alias.slice(this.prefix.length));
        check(m !== null);
        if (Number(m![1]) < top.version)
          try {
            await huks.deleteKeyItem(alias, { properties: [] });
          } catch (_error) {
            /* A stale marker is harmless; active authenticated floor remains. */
          }
      }
  }
  private validate(doc: IdentityDocument): void {
    check(
      Object.keys(doc).sort().join(',') ===
        'formatVersion,previousDigest,records,revision,selection' &&
        doc.formatVersion === 2 &&
        Number.isSafeInteger(doc.revision) &&
        doc.revision > 0 &&
        typeof doc.previousDigest === 'string' &&
        (doc.previousDigest === '' || /^[a-f0-9]{64}$/.test(doc.previousDigest)) &&
        Array.isArray(doc.records) &&
        doc.records.length <= 256,
      'E_IMAGE_LEDGER_CORRUPT'
    );
    const seen = new Set<string>();
    for (const r of doc.records) {
      check(
        Object.keys(r).sort().join(',') === 'identity,status' &&
          ['prepared', 'pending', 'completed'].includes(r.status),
        'E_IMAGE_LEDGER_CORRUPT'
      );
      validateImageIdentity(r.identity);
      this.domain(r.identity);
      const key = imageIdentityKey(r.identity);
      check(!seen.has(key), 'E_IMAGE_LEDGER_CORRUPT');
      seen.add(key);
    }
    if (doc.selection !== null) {
      validateImageIdentity(doc.selection);
      this.domain(doc.selection);
    }
  }
  private domain(i: FoundationImageSessionIdentity): void {
    check(i.installation === this.installation && i.appId === this.app, 'E_IMAGE_HOST_IDENTITY');
  }
  private async decode(raw: string): Promise<IdentityDocument> {
    const envelope = JSON.parse(raw) as SealEnvelope;
    check(
      Object.keys(envelope).sort().join(',') === 'body,formatVersion,tag' &&
        envelope.formatVersion === 1 &&
        typeof envelope.body === 'string' &&
        typeof envelope.tag === 'string'
    );
    check(await this.seal.verifySeal(this.scope, envelope.body, envelope.tag));
    const doc = JSON.parse(envelope.body) as IdentityDocument;
    this.validate(doc);
    return doc;
  }
  private async load(): Promise<IdentityDocument> {
    let active = this.read('index.json'),
      pending = this.read('prepare.json');
    let current = active === null ? null : await this.decode(active);
    let floor = await this.floor();
    if (pending !== null) {
      const candidate = await this.decode(pending),
        hash = imageIdentityDigest(pending);
      const same = active !== null && imageIdentityDigest(active) === hash;
      check(
        same ||
          (candidate.revision === (current?.revision ?? 0) + 1 &&
            candidate.previousDigest === (active === null ? '' : imageIdentityDigest(active)))
      );
      check(
        (floor === null && current === null) ||
          (floor !== null &&
            ((floor.version === candidate.revision && floor.digest === hash) ||
              (current !== null &&
                floor.version === current.revision &&
                floor.digest === imageIdentityDigest(active!))))
      );
      await this.advance(candidate.revision, hash);
      if (!same) this.write('index.json', pending);
      if (this.read('bootstrap.marker') === null)
        this.write('bootstrap.marker', 'foundation-image-identities-v2');
      this.remove('prepare.json');
      active = pending;
      current = candidate;
      floor = await this.floor();
    }
    if (current === null) {
      check(
        active === null &&
          floor === null &&
          !(await this.seal.hasKey(this.scope)) &&
          this.read('bootstrap.marker') === null &&
          fs.listFileSync(this.root).every((n: string) => n === 'index.lock'),
        'E_IMAGE_LEDGER_MISSING'
      );
      return { formatVersion: 2, revision: 0, previousDigest: '', records: [], selection: null };
    }
    check(
      floor !== null &&
        floor.version === current.revision &&
        floor.digest === imageIdentityDigest(active!) &&
        this.read('bootstrap.marker') === 'foundation-image-identities-v2',
      'E_IMAGE_LEDGER_AUTH'
    );
    await this.pruneFloor();
    return current;
  }
  private async save(doc: IdentityDocument): Promise<void> {
    const old = this.read('index.json');
    doc.previousDigest = old === null ? '' : imageIdentityDigest(old);
    doc.revision++;
    this.validate(doc);
    const body = JSON.stringify(doc);
    check(new util.TextEncoder().encodeInto(body).length <= 262144, 'E_IMAGE_LEDGER_CAPACITY');
    const tag = await this.seal.seal(this.scope, body);
    const envelope: SealEnvelope = { formatVersion: 1, body, tag };
    const raw = JSON.stringify(envelope);
    check(this.read('prepare.json') === null);
    this.write('prepare.json', raw);
    await this.advance(doc.revision, imageIdentityDigest(raw));
    this.write('index.json', raw);
    if (this.read('bootstrap.marker') === null)
      this.write('bootstrap.marker', 'foundation-image-identities-v2');
    this.remove('prepare.json');
    await this.pruneFloor();
  }
  async exclusive<T>(
    authority: FoundationImageSessionIdentity,
    work: (doc: IdentityDocument) => Promise<T>
  ): Promise<T> {
    check(
      authority.appId === this.app &&
        typeof authority.installation === 'string' &&
        authority.installation.length > 0,
      'E_IMAGE_HOST_IDENTITY'
    );
    if (this.installation !== '')
      check(this.installation === authority.installation, 'E_IMAGE_HOST_IDENTITY');
    this.installation = authority.installation;
    this.scope = imageIdentityDigest(
      'foundation-image-identities-v2\n' + this.app + '\n' + this.installation
    );
    this.prefix = 'fi2.f.' + this.installation + '.';
    if (!this.exists(this.root))
      check(
        !(await this.seal.hasKey(this.scope)) && (await this.floor()) === null,
        'E_IMAGE_LEDGER_MISSING'
      );
    this.directory();
    const path = this.root + '/index.lock';
    if (this.exists(path)) check(fs.lstatSync(path).isFile());
    const file = fs.openSync(
      path,
      fs.OpenMode.CREATE | fs.OpenMode.READ_WRITE | fs.OpenMode.NOFOLLOW
    );
    let held = false;
    const until = systemDateTime.getUptime(systemDateTime.TimeType.STARTUP) + 5000;
    try {
      while (!held) {
        try {
          file.tryLock(true);
          held = true;
        } catch (e) {
          const code = (e as BusinessError).code;
          check(
            (code === 13900034 || code === 13900010) &&
              systemDateTime.getUptime(systemDateTime.TimeType.STARTUP) < until,
            'E_IMAGE_LOCK_TIMEOUT'
          );
          await new Promise<void>((resolve) => setTimeout(resolve, 10));
        }
      }
      return await work(await this.load());
    } finally {
      if (held) file.unlock();
      fs.closeSync(file);
    }
  }
  validateInput(
    input: ImageIdentityInput,
    authority: FoundationImageIdentityAuthority,
    current: boolean,
    candidate: boolean = false
  ): ImageIdentity {
    check(
      input !== null &&
        Object.keys(input).sort().join(',') === 'identity,protocolVersion' &&
        input.protocolVersion === 2,
      'E_IMAGE_IDENTITY'
    );
    validateImageIdentity(input.identity);
    this.domain(input.identity);
    check(input.identity.environment === authority.environment, 'E_IMAGE_HOST_IDENTITY');
    if (current) {
      check(
        input.identity.generation === authority.generation && !authority.cleanupPending,
        'E_IMAGE_IDENTITY_STALE'
      );
      if (candidate && authority.phase === 'transitioning') {
      } else
        check(
          authority.phase === 'authenticated' &&
            imageIdentityKey(input.identity) === imageIdentityKey(authority),
          'E_IMAGE_IDENTITY_STALE'
        );
    }
    return copyImageIdentity(input.identity);
  }
  async prepare(doc: IdentityDocument, id: ImageIdentity): Promise<ImageIdentityReceipt> {
    const key = imageIdentityKey(id),
      old = doc.records.find((r: IdentityRecord) => imageIdentityKey(r.identity) === key);
    if (old) check(old.status === 'prepared', 'E_IMAGE_IDENTITY_RETIRED');
    else {
      check(doc.records.length < 256, 'E_IMAGE_LEDGER_CAPACITY');
      doc.records.push({ identity: id, status: 'prepared' });
      await this.save(doc);
    }
    return { protocolVersion: 2, identity: copyImageIdentity(id), status: 'prepared' };
  }
  async select(doc: IdentityDocument, id: ImageIdentity): Promise<ImageIdentityReceipt> {
    check(
      doc.records.some(
        (r: IdentityRecord) =>
          imageIdentityKey(r.identity) === imageIdentityKey(id) && r.status === 'prepared'
      ),
      'E_IMAGE_IDENTITY_RETIRED'
    );
    if (doc.selection !== null)
      check(
        id.generation > doc.selection.generation ||
          (id.generation === doc.selection.generation &&
            imageIdentityKey(doc.selection) === imageIdentityKey(id)),
        'E_IMAGE_IDENTITY_STALE'
      );
    if (doc.selection === null || imageIdentityKey(doc.selection) !== imageIdentityKey(id)) {
      doc.selection = id;
      await this.save(doc);
    }
    return { protocolVersion: 2, identity: copyImageIdentity(id), status: 'prepared' };
  }
  selected(doc: IdentityDocument, id: ImageIdentity): void {
    check(
      doc.selection !== null &&
        imageIdentityKey(doc.selection) === imageIdentityKey(id) &&
        doc.records.some(
          (r: IdentityRecord) =>
            imageIdentityKey(r.identity) === imageIdentityKey(id) && r.status === 'prepared'
        ),
      'E_IMAGE_IDENTITY_RETIRED'
    );
  }
  async cleanup(
    doc: IdentityDocument,
    id: ImageIdentity,
    retire: () => void,
    remove: () => void
  ): Promise<ImageIdentityReceipt> {
    const row = doc.records.find(
      (r: IdentityRecord) => imageIdentityKey(r.identity) === imageIdentityKey(id)
    );
    check(row !== undefined, 'E_IMAGE_IDENTITY_MIGRATION_REQUIRED');
    if (row!.status === 'prepared') {
      row!.status = 'pending';
      await this.save(doc);
    }
    retire();
    if (row!.status !== 'completed') {
      remove();
      row!.status = 'completed';
      await this.save(doc);
    }
    return { protocolVersion: 2, identity: copyImageIdentity(id), status: 'completed' };
  }
}
