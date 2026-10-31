import huks from '@ohos.security.huks';
import crypto from '@ohos.security.cryptoFramework';
import fs from '@ohos.file.fs';
import util from '@ohos.util';
import systemDateTime from '@ohos.systemDateTime';
import { BusinessError } from '@kit.BasicServicesKit';
import { releaseCanonical } from './HarmonyReleasePlan';
export interface AuthorityRecord {
  revision: number;
  payloadDigest: string;
  lastWall: number;
  signed: Object;
}
interface Floor {
  identity: string;
  revision: number;
  payloadDigest: string;
  lastWall: number;
}
interface Cache {
  identity: string;
  revision: number;
  payloadDigest: string;
  signed: Object;
}
interface Authenticated {
  body: string;
  tag: string;
}
interface AuthorityIdentity {
  domain: string;
  bundleId: string;
  scopeKey: string;
  installationId: string;
}
/** Native-only domain/root. Generic FoundationSecurity cannot construct this alias.
 * Authenticity is NOT protection against replay by an actor able to roll back
 * valid old private files; strict rollback protection needs an external floor. */
export class HarmonyReleaseAuthorityStore {
  private root: string;
  private identity: string;
  private alias: string;
  private static queue: Promise<void> = Promise.resolve();
  constructor(filesDir: string, bundleId: string, scopeKey: string, installationId: string) {
    if (!/^[a-f0-9]{64}$/.test(scopeKey) || !/^[a-f0-9]{32}$/.test(installationId) || !bundleId)
      throw new Error('E_AUTHORITY_IDENTITY');
    const identity: AuthorityIdentity = {
      domain: 'foundation-h19-authority-v1',
      bundleId: bundleId,
      scopeKey: scopeKey,
      installationId: installationId
    };
    const digest = crypto.createMd('SHA256');
    digest.updateSync({ data: new util.TextEncoder().encodeInto(releaseCanonical(identity)) });
    this.identity = Array.from(digest.digestSync().data)
      .map((v: number) => v.toString(16).padStart(2, '0'))
      .join('');
    this.alias = 'foundation.h19.authority.v1.' + this.identity;
    this.root = filesDir + '/foundation-h19-authority';
  }
  private exists(path: string): boolean {
    try {
      const s = fs.lstatSync(path);
      if (s.isSymbolicLink()) throw new Error('E_AUTHORITY_SYMLINK');
      return true;
    } catch (error) {
      if ((error as BusinessError).code === 13900002) return false;
      throw error as Error;
    }
  }
  private rootExists(): boolean {
    if (!this.exists(this.root)) return false;
    if (!fs.lstatSync(this.root).isDirectory()) throw new Error('E_AUTHORITY_ROOT');
    return true;
  }
  private path(kind: string): string {
    return this.root + '/' + this.identity + '.' + kind;
  }
  private properties(): huks.HuksParam[] {
    return [
      { tag: huks.HuksTag.HUKS_TAG_ALGORITHM, value: huks.HuksKeyAlg.HUKS_ALG_HMAC },
      { tag: huks.HuksTag.HUKS_TAG_KEY_SIZE, value: huks.HuksKeySize.HUKS_AES_KEY_SIZE_256 },
      { tag: huks.HuksTag.HUKS_TAG_PURPOSE, value: huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_MAC },
      { tag: huks.HuksTag.HUKS_TAG_DIGEST, value: huks.HuksKeyDigest.HUKS_DIGEST_SHA256 }
    ];
  }
  private async mac(kind: string, body: string): Promise<string> {
    const data = new util.TextEncoder().encodeInto(
      'foundation-h19-private-authority-v1\u0000' +
        this.identity +
        '\u0000' +
        kind +
        '\u0000' +
        body
    );
    if (data.length > 131072) throw new Error('E_AUTHORITY_BYTES');
    const properties = this.properties(),
      session = await huks.initSession(this.alias, { properties });
    try {
      let offset = 0;
      while (data.length - offset > 4096) {
        await huks.updateSession(session.handle, {
          properties,
          inData: data.slice(offset, offset + 4096)
        });
        offset += 4096;
      }
      const result = await huks.finishSession(session.handle, {
        properties,
        inData: data.slice(offset)
      });
      if (!result.outData || result.outData.length !== 32) throw new Error('E_AUTHORITY_MAC');
      return new util.Base64Helper().encodeToStringSync(result.outData);
    } catch (error) {
      try {
        await huks.abortSession(session.handle, { properties: [] });
      } catch (abortError) {}
      throw error as Error;
    }
  }
  private text(path: string): string {
    const stat = fs.lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 131072)
      throw new Error('E_AUTHORITY_FILE');
    const f = fs.openSync(path, fs.OpenMode.READ_ONLY | fs.OpenMode.NOFOLLOW);
    const bytes = new Uint8Array(stat.size);
    try {
      let offset = 0;
      while (offset < bytes.length) {
        const part = new ArrayBuffer(bytes.length - offset),
          n = fs.readSync(f.fd, part);
        if (n <= 0) throw new Error('E_AUTHORITY_SHORT_READ');
        bytes.set(new Uint8Array(part, 0, n), offset);
        offset += n;
      }
    } finally {
      fs.closeSync(f);
    }
    return new util.TextDecoder('utf-8', { fatal: true }).decodeWithStream(bytes);
  }
  private async decoded(kind: string): Promise<Object> {
    const raw = JSON.parse(this.text(this.path(kind))) as Authenticated;
    if (
      !raw ||
      Object.keys(raw).sort().join(',') !== 'body,tag' ||
      typeof raw.body !== 'string' ||
      typeof raw.tag !== 'string'
    )
      throw new Error('E_AUTHORITY_RECORD');
    const expected = await this.mac(kind, raw.body);
    if (raw.tag.length !== expected.length) throw new Error('E_AUTHORITY_MAC');
    let mismatch = 0;
    for (let i = 0; i < expected.length; i++)
      mismatch |= expected.charCodeAt(i) ^ raw.tag.charCodeAt(i);
    if (mismatch !== 0) throw new Error('E_AUTHORITY_MAC');
    return JSON.parse(raw.body) as Object;
  }
  private atomic(kind: string, text: string): void {
    const path = this.path(kind);
    this.exists(path);
    const temporary = path + '.' + util.generateRandomUUID(false) + '.tmp';
    const bytes = new util.TextEncoder().encodeInto(text);
    if (bytes.length > 131072) throw new Error('E_AUTHORITY_BYTES');
    try {
      const f = fs.openSync(
        temporary,
        fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY | fs.OpenMode.NOFOLLOW
      );
      try {
        let offset = 0;
        while (offset < bytes.length) {
          const n = fs.writeSync(f.fd, bytes.slice(offset).buffer);
          if (n <= 0) throw new Error('E_AUTHORITY_SHORT_WRITE');
          offset += n;
        }
        fs.fsyncSync(f.fd);
      } finally {
        fs.closeSync(f);
      }
      this.exists(path);
      fs.renameSync(temporary, path);
      const dir = fs.openSync(
        this.root,
        fs.OpenMode.READ_ONLY | fs.OpenMode.DIR | fs.OpenMode.NOFOLLOW
      );
      try {
        fs.fsyncSync(dir.fd);
      } finally {
        fs.closeSync(dir);
      }
    } finally {
      if (this.exists(temporary)) fs.unlinkSync(temporary);
    }
  }
  private async disk(keyExists: boolean): Promise<AuthorityRecord | null> {
    const used = this.exists(this.path('used')),
      floor = this.exists(this.path('floor.json')),
      cache = this.exists(this.path('cache.json'));
    if (!used && !floor && !cache && !keyExists) return null;
    if (!used || !floor || !cache || !keyExists) throw new Error('E_AUTHORITY_INCOMPLETE');
    if (this.text(this.path('used')) !== this.identity) throw new Error('E_AUTHORITY_ENROLLMENT');
    const f = (await this.decoded('floor.json')) as Floor,
      v = (await this.decoded('cache.json')) as Cache;
    if (
      Object.keys(f).sort().join(',') !== 'identity,lastWall,payloadDigest,revision' ||
      Object.keys(v).sort().join(',') !== 'identity,payloadDigest,revision,signed' ||
      f.identity !== this.identity ||
      v.identity !== this.identity ||
      f.revision !== v.revision ||
      f.payloadDigest !== v.payloadDigest ||
      !Number.isSafeInteger(f.revision) ||
      f.revision < 1 ||
      !Number.isSafeInteger(f.lastWall) ||
      f.lastWall < 0 ||
      !/^[a-f0-9]{64}$/.test(f.payloadDigest) ||
      !v.signed
    )
      throw new Error('E_AUTHORITY_FLOOR');
    return {
      revision: f.revision,
      payloadDigest: f.payloadDigest,
      lastWall: f.lastWall,
      signed: v.signed
    };
  }
  private async locked<T>(write: boolean, work: (keyExists: boolean) => Promise<T>): Promise<T> {
    // Query rejection is not "key absent"; do not create files or replacement keys.
    const first = await huks.hasKeyItem(this.alias, { properties: [] });
    const exists = this.rootExists();
    if (!exists) {
      if (first) throw new Error('E_AUTHORITY_MISSING_ROOT');
      if (!write) return work(false);
      fs.mkdirSync(this.root);
    }
    if (!fs.lstatSync(this.root).isDirectory()) throw new Error('E_AUTHORITY_ROOT');
    const lock = fs.openSync(
      this.path('lock'),
      fs.OpenMode.CREATE | fs.OpenMode.READ_WRITE | fs.OpenMode.NOFOLLOW
    );
    let held = false;
    let result: T | undefined = undefined;
    let failed = false;
    let failure: Error | undefined = undefined;
    try {
      const deadline = systemDateTime.getUptime(systemDateTime.TimeType.STARTUP) + 3000;
      while (!held) {
        try {
          lock.tryLock(true);
          held = true;
        } catch (error) {
          const code = (error as BusinessError).code;
          if (
            (code !== 13900010 && code !== 13900034) ||
            systemDateTime.getUptime(systemDateTime.TimeType.STARTUP) >= deadline
          )
            throw new Error('E_AUTHORITY_LOCK');
          await new Promise<void>((resolve) => setTimeout(resolve, 20));
        }
      }
      result = await work(await huks.hasKeyItem(this.alias, { properties: [] }));
    } catch (error) {
      failed = true;
      failure = error as Error;
    }
    // Every cleanup is attempted once. Keep the work error, otherwise the first
    // cleanup error. A rejected close leaves physical fd state unknown; no retry.
    if (held) {
      try {
        lock.unlock();
      } catch (error) {
        if (!failed) {
          failed = true;
          failure = error as Error;
        }
      }
    }
    try {
      fs.closeSync(lock);
    } catch (error) {
      if (!failed) {
        failed = true;
        failure = error as Error;
      }
    }
    if (failed) throw failure as Error;
    return result as T;
  }
  private run<T>(write: boolean, work: (keyExists: boolean) => Promise<T>): Promise<T> {
    const result = HarmonyReleaseAuthorityStore.queue.then(() => this.locked(write, work));
    HarmonyReleaseAuthorityStore.queue = result.then(
      () => {},
      () => {}
    );
    return result;
  }
  load(): Promise<AuthorityRecord | null> {
    return this.run(false, async (keyExists: boolean): Promise<AuthorityRecord | null> => {
      if (!this.rootExists()) return null;
      return this.disk(keyExists);
    });
  }
  /** Holds the actual policy OS lock across the caller's final Boot seal and
   * synchronous publication. Cooperating writers cannot change floor/cache in
   * that interval; the callback still rechecks exact native files on MAIN. */
  withReadCheckpoint<T>(
    revision: number,
    payloadDigest: string,
    work: (assert: () => void) => Promise<T>
  ): Promise<T> {
    return this.run(false, async (keyExists: boolean): Promise<T> => {
      const value = await this.disk(keyExists);
      if (!value || value.revision !== revision || value.payloadDigest !== payloadDigest)
        throw new Error('E_POLICY_FLOOR');
      const used = this.text(this.path('used')),
        floor = this.text(this.path('floor.json')),
        cache = this.text(this.path('cache.json'));
      let active = true;
      const assert = (): void => {
        if (
          !active ||
          !this.rootExists() ||
          this.text(this.path('used')) !== used ||
          this.text(this.path('floor.json')) !== floor ||
          this.text(this.path('cache.json')) !== cache
        )
          throw new Error('E_POLICY_CHECKPOINT_REVOKED');
      };
      try {
        assert();
        return await work(assert);
      } finally {
        active = false;
      }
    });
  }
  publish(value: AuthorityRecord): Promise<void> {
    const captured = JSON.parse(releaseCanonical(value)) as AuthorityRecord;
    if (
      !Number.isSafeInteger(captured.revision) ||
      captured.revision < 1 ||
      !Number.isSafeInteger(captured.lastWall) ||
      captured.lastWall < 0 ||
      !/^[a-f0-9]{64}$/.test(captured.payloadDigest) ||
      !captured.signed
    )
      throw new Error('E_AUTHORITY_RECORD');
    return this.run(true, async (keyExists: boolean): Promise<void> => {
      const prior = await this.disk(keyExists);
      if (
        prior &&
        (captured.revision < prior.revision ||
          captured.lastWall < prior.lastWall ||
          (captured.revision === prior.revision && captured.payloadDigest !== prior.payloadDigest))
      )
        throw new Error('E_AUTHORITY_REGRESSION');
      if (!prior) {
        this.atomic('used', this.identity);
        const properties = this.properties();
        properties.push({
          tag: huks.HuksTag.HUKS_TAG_KEY_STORAGE_FLAG,
          value: huks.HuksKeyStorageType.HUKS_STORAGE_PERSISTENT
        });
        await huks.generateKeyItem(this.alias, { properties });
      }
      const floor: Floor = {
        identity: this.identity,
        revision: captured.revision,
        payloadDigest: captured.payloadDigest,
        lastWall: captured.lastWall
      };
      const cache: Cache = {
        identity: this.identity,
        revision: captured.revision,
        payloadDigest: captured.payloadDigest,
        signed: captured.signed
      };
      const fbody = releaseCanonical(floor),
        ftag = await this.mac('floor.json', fbody);
      this.atomic('floor.json', JSON.stringify({ body: fbody, tag: ftag }));
      const cbody = releaseCanonical(cache),
        ctag = await this.mac('cache.json', cbody);
      this.atomic('cache.json', JSON.stringify({ body: cbody, tag: ctag }));
    });
  }
}
