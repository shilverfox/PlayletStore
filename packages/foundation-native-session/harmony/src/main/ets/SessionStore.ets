import common from '@ohos.app.ability.common';
import fs from '@ohos.file.fs';
import huks from '@ohos.security.huks';
import crypto from '@ohos.security.cryptoFramework';
import util from '@ohos.util';
import deviceInfo from '@ohos.deviceInfo';
import systemDateTime from '@ohos.systemDateTime';
import { BusinessError } from '@kit.BasicServicesKit';
import {
  SessionLedger,
  SessionError,
  requireSession,
  integer,
  validateState,
  validateCredentials,
  exact,
  sessionId
} from './SessionProtocol';
interface Envelope {
  formatVersion: number;
  installation: string;
  sequence: number;
  nonce: string;
  ciphertext: string;
}
interface Floor {
  sequence: number;
  digest: string;
  alias: string;
}
const LIMIT = 1048576;
export function digest(text: string): string {
  const md = crypto.createMd('SHA256');
  md.updateSync({ data: new util.TextEncoder().encodeInto(text) });
  return Array.from(md.digestSync().data)
    .map((n: number) => n.toString(16).padStart(2, '0'))
    .join('');
}
/** Private native store. Every call must already hold the canonical Boot gate. */
export class SessionStore {
  private root: string;
  private app: string;
  private appHash: string;
  private installation = '';
  constructor(context: common.UIAbilityContext) {
    this.root = context.filesDir + '/foundation-session-v2';
    this.app = context.abilityInfo.bundleName;
    this.appHash = digest(this.app).slice(0, 16);
  }
  private exists(path: string): boolean {
    try {
      const s = fs.lstatSync(path);
      requireSession(!s.isSymbolicLink(), 'Session symlink');
      return true;
    } catch (e) {
      if ((e as BusinessError).code === 13900002) return false;
      throw new SessionError('Session filesystem unavailable');
    }
  }
  private checkRoot(): void {
    requireSession(
      this.exists(this.root) && fs.lstatSync(this.root).isDirectory(),
      'Session root unavailable'
    );
  }
  private sync(): void {
    this.checkRoot();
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
    this.checkRoot();
    const path = this.root + '/' + name;
    if (!this.exists(path)) return null;
    const s = fs.lstatSync(path);
    requireSession(s.isFile() && s.size >= 0 && s.size <= 2 * LIMIT, 'Session file invalid');
    const f = fs.openSync(
      path,
      fs.OpenMode.READ_ONLY | fs.OpenMode.NOFOLLOW | fs.OpenMode.NONBLOCK
    );
    try {
      const data = new Uint8Array(s.size);
      let offset = 0;
      while (offset < data.length) {
        const part = new ArrayBuffer(data.length - offset);
        const n = fs.readSync(f.fd, part);
        requireSession(n > 0, 'Session short read');
        data.set(new Uint8Array(part, 0, n), offset);
        offset += n;
      }
      return new util.TextDecoder('utf-8', { fatal: true }).decodeToString(data);
    } finally {
      fs.closeSync(f);
    }
  }
  private write(name: string, text: string): void {
    this.checkRoot();
    const bytes = new util.TextEncoder().encodeInto(text);
    requireSession(bytes.length <= 2 * LIMIT, 'Session capacity');
    const target = this.root + '/' + name,
      tmp = this.root + '/' + util.generateRandomUUID(false) + '.part';
    requireSession(!this.exists(tmp), 'Session temporary conflict');
    this.exists(target);
    const f = fs.openSync(tmp, fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY | fs.OpenMode.NOFOLLOW);
    try {
      let offset = 0;
      while (offset < bytes.length) {
        const n = fs.writeSync(f.fd, bytes.slice(offset).buffer);
        requireSession(n > 0);
        offset += n;
      }
      fs.fsyncSync(f.fd);
    } finally {
      fs.closeSync(f);
    }
    this.exists(target);
    fs.renameSync(tmp, target);
    this.sync();
  }
  private remove(name: string): void {
    const path = this.root + '/' + name;
    if (this.exists(path)) {
      requireSession(fs.lstatSync(path).isFile());
      fs.unlinkSync(path);
      this.sync();
    }
  }
  private async aliases(): Promise<string[]> {
    requireSession(
      deviceInfo.sdkApiVersion >= 23,
      'Native Session protected key discovery requires API23'
    );
    return (await huks.listAliases({ properties: [] })).keyAliases;
  }
  private aesAlias(): string {
    return 'fs2.a.' + this.appHash + '.' + this.installation;
  }
  private floorPrefix(): string {
    return 'fs2.f.' + this.installation + '.';
  }
  private properties(purpose: number): huks.HuksParam[] {
    return [
      { tag: huks.HuksTag.HUKS_TAG_ALGORITHM, value: huks.HuksKeyAlg.HUKS_ALG_AES },
      { tag: huks.HuksTag.HUKS_TAG_KEY_SIZE, value: 256 },
      { tag: huks.HuksTag.HUKS_TAG_PURPOSE, value: purpose },
      { tag: huks.HuksTag.HUKS_TAG_BLOCK_MODE, value: huks.HuksCipherMode.HUKS_MODE_GCM },
      { tag: huks.HuksTag.HUKS_TAG_PADDING, value: huks.HuksKeyPadding.HUKS_PADDING_NONE }
    ];
  }
  private async key(create: boolean): Promise<void> {
    const alias = this.aesAlias();
    if (await huks.hasKeyItem(alias, { properties: [] })) return;
    requireSession(create, 'Existing Session key missing');
    const props = this.properties(
      huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_ENCRYPT | huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_DECRYPT
    );
    props.push({
      tag: huks.HuksTag.HUKS_TAG_KEY_STORAGE_FLAG,
      value: huks.HuksKeyStorageType.HUKS_STORAGE_PERSISTENT
    });
    await huks.generateKeyItem(alias, { properties: props });
  }
  private async floor(): Promise<Floor | null> {
    let sequence = 0,
      hash = '',
      selected = '';
    const prefix = this.floorPrefix();
    for (const alias of await this.aliases()) {
      if (!alias.startsWith(prefix)) continue;
      const match = /^([1-9][0-9]{0,15})\.([a-f0-9]{64})$/.exec(alias.slice(prefix.length));
      requireSession(match !== null, 'Invalid Session protected floor');
      const seq = Number(match![1]);
      requireSession(integer(seq) && seq > 0);
      if (sequence === seq) requireSession(hash === match![2], 'Conflicting Session floor');
      if (seq > sequence) {
        sequence = seq;
        hash = match![2];
        selected = alias;
      }
    }
    if (sequence === 0) return null;
    return { sequence, digest: hash, alias: selected };
  }
  private async advance(sequence: number, hash: string): Promise<void> {
    const old = await this.floor();
    if (old?.sequence === sequence) {
      requireSession(old.digest === hash, 'Session floor digest mismatch');
      return;
    }
    requireSession(
      integer(sequence) && sequence === (old?.sequence ?? 0) + 1,
      'Session floor sequence mismatch'
    );
    const alias = this.floorPrefix() + sequence + '.' + hash;
    const props: huks.HuksParam[] = [
      { tag: huks.HuksTag.HUKS_TAG_ALGORITHM, value: huks.HuksKeyAlg.HUKS_ALG_HMAC },
      { tag: huks.HuksTag.HUKS_TAG_KEY_SIZE, value: 256 },
      { tag: huks.HuksTag.HUKS_TAG_PURPOSE, value: huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_MAC },
      { tag: huks.HuksTag.HUKS_TAG_DIGEST, value: huks.HuksKeyDigest.HUKS_DIGEST_SHA256 },
      {
        tag: huks.HuksTag.HUKS_TAG_KEY_STORAGE_FLAG,
        value: huks.HuksKeyStorageType.HUKS_STORAGE_PERSISTENT
      }
    ];
    await huks.generateKeyItem(alias, { properties: props });
    const readback = await this.floor();
    requireSession(
      readback?.sequence === sequence && readback.digest === hash,
      'Protected Session floor publication failed'
    );
  }
  private async crypt(envelope: Envelope, plain: Uint8Array | null): Promise<Uint8Array> {
    const b64 = new util.Base64Helper(),
      decrypt = plain === null,
      data = decrypt ? b64.decodeSync(envelope.ciphertext) : plain!;
    const nonce = b64.decodeSync(envelope.nonce);
    requireSession(nonce.length === 12 && (!decrypt || data.length >= 16));
    const props = this.properties(
      decrypt
        ? huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_DECRYPT
        : huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_ENCRYPT
    );
    props.push(
      { tag: huks.HuksTag.HUKS_TAG_NONCE, value: nonce },
      {
        tag: huks.HuksTag.HUKS_TAG_ASSOCIATED_DATA,
        value: new util.TextEncoder().encodeInto(
          'foundation-session-v2\n' + this.app + '\n' + this.installation + '\n' + envelope.sequence
        )
      }
    );
    if (decrypt)
      props.push({ tag: huks.HuksTag.HUKS_TAG_AE_TAG, value: data.slice(data.length - 16) });
    const body = decrypt ? data.slice(0, data.length - 16) : data;
    const session = await huks.initSession(this.aesAlias(), { properties: props });
    const chunks: Uint8Array[] = [];
    try {
      let offset = 0;
      while (body.length - offset > 4096) {
        const p = await huks.updateSession(session.handle, {
          properties: props,
          inData: body.slice(offset, offset + 4096)
        });
        if (p.outData) chunks.push(p.outData);
        offset += 4096;
      }
      const end = await huks.finishSession(session.handle, {
        properties: props,
        inData: body.slice(offset)
      });
      if (end.outData) chunks.push(end.outData);
      const total = chunks.reduce((n: number, c: Uint8Array) => n + c.length, 0);
      requireSession(total <= LIMIT + 16);
      const result = new Uint8Array(total);
      let cursor = 0;
      for (const c of chunks) {
        result.set(c, cursor);
        cursor += c.length;
        c.fill(0);
      }
      return result;
    } catch (e) {
      for (const c of chunks) c.fill(0);
      try {
        await huks.abortSession(session.handle, { properties: [] });
      } catch (ignore) {}
      throw new SessionError('Session cipher authentication unavailable');
    }
  }
  private validate(l: SessionLedger): void {
    exact(l, [
      'formatVersion',
      'sequence',
      'previousCipherHash',
      'state',
      'credentials',
      'pending',
      'refresh',
      'receipts',
      'retirements'
    ]);
    requireSession(
      l.formatVersion === 2 &&
        integer(l.sequence) &&
        l.sequence > 0 &&
        typeof l.previousCipherHash === 'string' &&
        (l.previousCipherHash === '' || /^[a-f0-9]{64}$/.test(l.previousCipherHash))
    );
    validateState(l.state);
    requireSession(l.state.fence.installation === this.installation);
    if (l.credentials !== null) {
      validateCredentials(l.credentials, false);
      requireSession(
        l.state.phase === 'authenticated' && l.state.expiresAt === l.credentials.expiresAt
      );
    } else requireSession(l.state.phase !== 'authenticated');
    if (l.pending !== null) {
      exact(l.pending, ['ticket', 'intent', 'previous', 'acknowledged', 'bootId', 'realmId']);
      validateState(l.pending.previous);
      requireSession(
        sessionId(l.pending.ticket) &&
          sessionId(l.pending.bootId) &&
          sessionId(l.pending.realmId) &&
          l.pending.previous.fence.installation === this.installation &&
          l.pending.previous.fence.environment === l.state.fence.environment
      );
      requireSession(
        typeof l.pending.acknowledged === 'boolean' &&
          ['restore', 'switch', 'logout', 'expire', 'revoke'].includes(l.pending.intent)
      );
      requireSession(
        ['transitioning', 'blocked'].includes(l.state.phase) &&
          l.state.cleanupPending === !l.pending.acknowledged
      );
    } else requireSession(!['transitioning', 'blocked'].includes(l.state.phase));
    if (l.refresh !== null) {
      exact(l.refresh, ['ticket', 'deadline', 'bootId', 'realmId']);
      requireSession(
        l.pending === null &&
          l.state.phase === 'authenticated' &&
          integer(l.refresh.deadline) &&
          sessionId(l.refresh.ticket) &&
          sessionId(l.refresh.bootId) &&
          sessionId(l.refresh.realmId)
      );
    }
    requireSession(
      Array.isArray(l.receipts) &&
        l.receipts.length <= 256 &&
        Array.isArray(l.retirements) &&
        l.retirements.length <= 12000 &&
        new Set(l.retirements).size === l.retirements.length
    );
    for (const key of l.retirements) requireSession(/^[a-f0-9]{64}$/.test(key));
    const operations = new Set<string>();
    for (const row of l.receipts) {
      exact(
        row,
        row.cleanupPrevious === undefined
          ? ['requestHash', 'receipt']
          : ['requestHash', 'receipt', 'cleanupPrevious']
      );
      exact(row.receipt, ['operationId', 'status', 'code', 'state', 'ticket']);
      requireSession(
        sessionId(row.receipt.operationId) &&
          (row.receipt.ticket === null || sessionId(row.receipt.ticket)) &&
          [
            'OK',
            'STALE_FENCE',
            'STORAGE_UNAVAILABLE',
            'CLEANUP_REQUIRED',
            'EXPIRED',
            'CANCELLED'
          ].includes(row.receipt.code)
      );
      requireSession(
        /^[a-f0-9]{64}$/.test(row.requestHash) && !operations.has(row.receipt.operationId)
      );
      operations.add(row.receipt.operationId);
      validateState(row.receipt.state);
      if (row.cleanupPrevious) validateState(row.cleanupPrevious);
      requireSession(
        ['committed', 'rejected'].includes(row.receipt.status) &&
          (row.receipt.status === 'committed') === (row.receipt.code === 'OK')
      );
    }
  }
  private async open(raw: string): Promise<SessionLedger> {
    const e = JSON.parse(raw) as Envelope;
    exact(e, ['formatVersion', 'installation', 'sequence', 'nonce', 'ciphertext']);
    requireSession(
      e.formatVersion === 1 &&
        e.installation === this.installation &&
        integer(e.sequence) &&
        e.sequence > 0
    );
    const bytes = await this.crypt(e, null);
    try {
      const l = JSON.parse(
        new util.TextDecoder('utf-8', { fatal: true }).decodeToString(bytes)
      ) as SessionLedger;
      this.validate(l);
      requireSession(l.sequence === e.sequence);
      return l;
    } finally {
      bytes.fill(0);
    }
  }
  private inspectNames(): void {
    const owned = [
      'installation.id',
      'bootstrap.marker',
      'session.lock',
      'session.enc',
      'prepare.enc.json'
    ];
    for (const name of fs.listFileSync(this.root)) {
      const path = this.root + '/' + name,
        stat = fs.lstatSync(path);
      requireSession(stat.isFile() && !stat.isSymbolicLink(), 'Session directory entry invalid');
      requireSession(
        owned.includes(name) || /^[a-f0-9-]{36}\.part$/.test(name),
        'Unknown/candidate/schema3 Session state unavailable'
      );
    }
  }
  private async prepareRoot(): Promise<void> {
    const aliases = await this.aliases(),
      prefix = 'fs2.a.' + this.appHash + '.',
      floorPrefix = 'fs2.f.';
    const material = aliases.some((x: string) => x.startsWith(prefix) || x.startsWith(floorPrefix));
    if (!this.exists(this.root)) {
      requireSession(!material, 'Session root missing with protected material');
      fs.mkdirSync(this.root);
    }
    this.checkRoot();
    this.inspectNames();
    const id = this.read('installation.id');
    if (id === null) {
      requireSession(
        !material && fs.listFileSync(this.root).every((n: string) => n === 'session.lock'),
        'Session identity missing'
      );
      this.installation = util.generateRandomUUID(false).replaceAll('-', '');
      this.write('installation.id', this.installation);
      this.write('bootstrap.marker', 'foundation-session-v2-harmony');
    } else {
      requireSession(/^[a-f0-9]{32}$/.test(id));
      this.installation = id;
    }
  }
  /** Root creation is preceded by native key-domain discovery; never freshens lost protected state. */
  async locked<T>(work: () => Promise<T>): Promise<T> {
    await this.prepareRoot();
    const path = this.root + '/session.lock';
    if (this.exists(path)) requireSession(fs.lstatSync(path).isFile());
    const file = fs.openSync(
      path,
      fs.OpenMode.CREATE | fs.OpenMode.READ_WRITE | fs.OpenMode.NOFOLLOW
    );
    let held = false,
      failure: Error | undefined = undefined;
    try {
      let previous = systemDateTime.getUptime(systemDateTime.TimeType.STARTUP);
      requireSession(Number.isFinite(previous) && previous >= 0, 'Session clock unavailable');
      const deadline = previous + 3000;
      while (!held) {
        const now = systemDateTime.getUptime(systemDateTime.TimeType.STARTUP);
        requireSession(
          Number.isFinite(now) && now >= previous && now < deadline,
          'Session lock unavailable'
        );
        previous = now;
        try {
          file.tryLock(true);
          held = true;
        } catch (error) {
          const code = (error as BusinessError).code;
          if (code !== 13900034 && code !== 13900010) throw error as Error;
          const after = systemDateTime.getUptime(systemDateTime.TimeType.STARTUP);
          requireSession(
            Number.isFinite(after) && after >= previous && after < deadline,
            'Session lock unavailable'
          );
          previous = after;
          await new Promise<void>((resolve) => setTimeout(resolve, 10));
        }
      }
      return await work();
    } catch (error) {
      failure = error as Error;
      throw failure;
    } finally {
      let cleanup: Error | undefined = undefined;
      if (held)
        try {
          file.unlock();
        } catch (error) {
          cleanup = error as Error;
        }
      try {
        fs.closeSync(file);
      } catch (error) {
        if (cleanup === undefined) cleanup = error as Error;
      }
      if (failure === undefined && cleanup !== undefined) throw cleanup;
    }
  }
  async load(): Promise<SessionLedger | null> {
    const active = this.read('session.enc'),
      journal = this.read('prepare.enc.json'),
      floor = await this.floor();
    if (active === null && journal === null) {
      requireSession(
        floor === null && this.read('bootstrap.marker') === 'foundation-session-v2-harmony',
        'Existing Session state missing'
      );
      await this.key(true);
      return null;
    }
    await this.key(false);
    let current = active === null ? null : await this.open(active);
    if (journal !== null) {
      const candidate = await this.open(journal),
        hash = digest(journal);
      const same = active !== null && digest(active) === hash;
      requireSession(
        same ||
          (candidate.sequence === (current?.sequence ?? 0) + 1 &&
            candidate.previousCipherHash === (active === null ? '' : digest(active))),
        'Session WAL source mismatch'
      );
      requireSession(
        floor === null ||
          (floor.sequence === candidate.sequence && floor.digest === hash) ||
          (floor.sequence === candidate.sequence - 1 &&
            current !== null &&
            floor.digest === digest(active!)),
        'Session WAL protected floor mismatch'
      );
      await this.advance(candidate.sequence, hash);
      if (!same) this.write('session.enc', journal);
      this.remove('prepare.enc.json');
      current = candidate;
    }
    const final = await this.floor();
    requireSession(
      current !== null &&
        final !== null &&
        current.sequence === final.sequence &&
        digest(this.read('session.enc')!) === final.digest,
      'Session rollback or protected floor mismatch'
    );
    return current;
  }
  async save(l: SessionLedger): Promise<void> {
    const previous = this.read('session.enc');
    l.sequence = (previous === null ? 0 : (await this.open(previous)).sequence) + 1;
    l.previousCipherHash = previous === null ? '' : digest(previous);
    this.validate(l);
    const bytes = new util.TextEncoder().encodeInto(JSON.stringify(l));
    requireSession(bytes.length <= LIMIT);
    const e: Envelope = {
      formatVersion: 1,
      installation: this.installation,
      sequence: l.sequence,
      nonce: new util.Base64Helper().encodeToStringSync(
        (await crypto.createRandom().generateRandom(12)).data
      ),
      ciphertext: ''
    };
    try {
      const encrypted = await this.crypt(e, bytes);
      requireSession(encrypted.length === bytes.length + 16);
      e.ciphertext = new util.Base64Helper().encodeToStringSync(encrypted);
    } finally {
      bytes.fill(0);
    }
    const raw = JSON.stringify(e);
    requireSession(this.read('prepare.enc.json') === null, 'Unrecovered Session journal');
    this.write('prepare.enc.json', raw);
    await this.advance(l.sequence, digest(raw));
    this.write('session.enc', raw);
    this.remove('prepare.enc.json');
    await this.collectOldFloors();
  }
  private async collectOldFloors(): Promise<void> {
    const current = await this.floor();
    requireSession(current !== null && digest(this.read('session.enc')!) === current!.digest);
    for (const alias of await this.aliases()) {
      if (alias.startsWith(this.floorPrefix()) && alias !== current!.alias) {
        try {
          await huks.deleteKeyItem(alias, { properties: [] });
        } catch (e) {
          console.warn('Session old protected marker cleanup deferred');
        }
      }
    }
  }
  async probeProtectedStore(): Promise<void> {
    const aliases = await this.aliases(),
      material = aliases.some(
        (a: string) => a.startsWith('fs2.a.' + this.appHash + '.') || a.startsWith('fs2.f.')
      );
    if (!this.exists(this.root)) {
      requireSession(!material, 'Session root missing with protected material');
      return;
    }
    this.checkRoot();
    this.inspectNames();
    const id = this.read('installation.id');
    if (id === null)
      requireSession(
        !material && fs.listFileSync(this.root).every((name: string) => name === 'session.lock'),
        'Session identity missing'
      );
    else requireSession(/^[a-f0-9]{32}$/.test(id), 'Session installation identity invalid');
  }
  installationId(): string {
    return this.installation;
  }
}
