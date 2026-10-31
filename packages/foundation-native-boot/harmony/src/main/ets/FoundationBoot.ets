import { UITurboModule } from '@rnoh/react-native-openharmony';
import common from '@ohos.app.ability.common';
import bundleManager from '@ohos.bundle.bundleManager';
import fs from '@ohos.file.fs';
import util from '@ohos.util';
import systemDateTime from '@ohos.systemDateTime';
import { BusinessError } from '@kit.BasicServicesKit';
import {
  HuksStateSeal,
  SecurityErrorFactory,
  defaultSecurityErrorFactory
} from '@foundation/native-security';
import {
  BootLedger,
  BootState,
  validateLedger,
  rotate,
  publicState,
  assertBoot,
  startRelease,
  finishRelease,
  startScopedRelease,
  cancelRelease,
  prepareHealth,
  ackCancellation,
  ackHealth,
  PolicyCancellation,
  HealthCommit,
  FailureCommit,
  ackFailure
} from './BootPolicy';
/** Trusted compiled-host authority. This is not a TurboModule or a JS proof API.
 * The implementation must own the actual native health registry and perform its
 * final MAIN-thread, one-shot recheck after every asynchronous sealing boundary.
 */
export interface NativeReleaseHealthInput {
  bootId: string;
  scopeKey: string;
  releaseId: string;
  launchId: string;
  generation: number;
}
export interface NativeReleaseHealthPublication {
  consumeAndCommit(publish: () => void): void;
}
export interface NativeReleaseHealthAuthority {
  prepare(input: NativeReleaseHealthInput): Promise<NativeReleaseHealthPublication>;
  acknowledge(
    input: NativeReleaseHealthInput,
    proof: HealthCommit
  ): Promise<NativeReleaseHealthPublication>;
}
interface SealedLedger {
  payload: string;
  tag: string;
}
const scope = '0'.repeat(64);
export class BootCoordinator {
  private static context: common.UIAbilityContext | undefined = undefined;
  private static healthAuthority: NativeReleaseHealthAuthority | undefined = undefined;
  static configureNativeReleaseHealth(authority: NativeReleaseHealthAuthority): void {
    if (!authority || typeof authority.prepare !== 'function')
      throw new Error('E_NATIVE_HEALTH_AUTHORITY');
    if (
      BootCoordinator.initialization ||
      (BootCoordinator.healthAuthority && BootCoordinator.healthAuthority !== authority)
    )
      throw new Error('E_NATIVE_HEALTH_CONFIGURATION_FROZEN');
    BootCoordinator.healthAuthority = authority;
  }
  private static securityErrorFactory: SecurityErrorFactory = defaultSecurityErrorFactory;
  private static binaryId = '';
  private static initialization: Promise<BootState> | undefined = undefined;
  private static attached = false;
  private static unavailable = false;
  private static queue: Promise<void> = Promise.resolve();
  private static fallbackId = util.generateRandomUUID(false);
  static failed(): BootState {
    return {
      schemaVersion: 1,
      revision: 0,
      bootId: BootCoordinator.fallbackId,
      hostFailures: 0,
      hostPending: false,
      recoveryRequired: true,
      blockedReleaseIds: [],
      reason: 'storage-unavailable'
    };
  }
  private static async transaction(
    work: (ledger: BootLedger) => void | Promise<void>,
    fresh: boolean = false,
    readOnly: boolean = false,
    healthPublication?: () => NativeReleaseHealthPublication | undefined
  ): Promise<BootState> {
    const execute = async (): Promise<BootState> => {
      if (!BootCoordinator.context || BootCoordinator.unavailable)
        throw new Error('Boot storage unavailable');
      const root = BootCoordinator.context.filesDir + '/foundation-boot';
      if (!fs.accessSync(root)) fs.mkdirSync(root);
      if (fs.lstatSync(root).isSymbolicLink() || !fs.lstatSync(root).isDirectory())
        throw new Error('Invalid boot root');
      const lock = fs.openSync(
        root + '/ledger.lock',
        fs.OpenMode.CREATE | fs.OpenMode.READ_WRITE | fs.OpenMode.NOFOLLOW
      );
      let held = false;
      const deadline = Date.now() + 3000;
      try {
        while (!held) {
          try {
            lock.tryLock(true);
            held = true;
          } catch (error) {
            if ((error as BusinessError).code !== 13900034 || Date.now() >= deadline)
              throw new Error('Boot lock unavailable');
            await new Promise<void>((resolve) => setTimeout(resolve, 20));
          }
        }
        const path = root + '/ledger.json';
        const seal = new HuksStateSeal(
          BootCoordinator.context.abilityInfo.bundleName,
          true,
          BootCoordinator.securityErrorFactory
        );
        let ledger: BootLedger;
        if (!fs.accessSync(path)) {
          if (!fresh || (await seal.hasKey(scope))) throw new Error('Boot ledger missing');
          ledger = {
            schemaVersion: 1,
            revision: 0,
            binaryId: BootCoordinator.binaryId,
            bootId: util.generateRandomUUID(false),
            hostPending: false,
            hostFailures: 0,
            releasePending: null,
            releaseFailures: {},
            startedAt: Date.now()
          };
        } else {
          const st = fs.lstatSync(path);
          if (!st.isFile() || st.isSymbolicLink() || st.size > 32768)
            throw new Error('Invalid boot file');
          const file = fs.openSync(path, fs.OpenMode.READ_ONLY | fs.OpenMode.NOFOLLOW);
          const bytes = new Uint8Array(st.size);
          try {
            let offset = 0;
            while (offset < bytes.length) {
              const part = new ArrayBuffer(bytes.length - offset);
              const n = fs.readSync(file.fd, part);
              if (n <= 0) throw new Error('Short ledger read');
              bytes.set(new Uint8Array(part, 0, n), offset);
              offset += n;
            }
          } finally {
            fs.closeSync(file);
          }
          const record = JSON.parse(
            new util.TextDecoder('utf-8', { fatal: true }).decodeWithStream(bytes)
          ) as SealedLedger;
          if (
            !record ||
            Object.keys(record).sort().join(',') !== 'payload,tag' ||
            typeof record.payload !== 'string' ||
            typeof record.tag !== 'string' ||
            !(await seal.verifySeal(scope, record.payload, record.tag))
          )
            throw new Error('Boot authentication failed');
          ledger = JSON.parse(record.payload) as BootLedger;
          validateLedger(ledger);
        }
        await work(ledger);
        validateLedger(ledger);
        if (readOnly) return publicState(ledger);
        const payload = JSON.stringify(ledger);
        const record: SealedLedger = { payload, tag: await seal.seal(scope, payload) };
        const encoded = new util.TextEncoder().encodeInto(JSON.stringify(record));
        if (encoded.length > 32768) throw new Error('Boot record too large');
        const temporary = path + '.' + util.generateRandomUUID(false) + '.tmp';
        const publish = (): void => {
          try {
            const output = fs.openSync(
              temporary,
              fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY | fs.OpenMode.NOFOLLOW
            );
            try {
              let offset = 0;
              while (offset < encoded.length) {
                const n = fs.writeSync(output.fd, encoded.slice(offset).buffer);
                if (n <= 0) throw new Error('Short boot write');
                offset += n;
              }
              fs.fsyncSync(output.fd);
            } finally {
              fs.closeSync(output);
            }
            fs.renameSync(temporary, path);
            const dir = fs.openSync(
              root,
              fs.OpenMode.READ_ONLY | fs.OpenMode.DIR | fs.OpenMode.NOFOLLOW
            );
            try {
              fs.fsyncSync(dir.fd);
            } finally {
              fs.closeSync(dir);
            }
          } finally {
            if (fs.accessSync(temporary)) fs.unlinkSync(temporary);
          }
        };
        if (healthPublication) {
          const publication = healthPublication();
          if (!publication) throw new Error('E_NATIVE_HEALTH_AUTHORITY');
          let active = true;
          let commits = 0;
          try {
            publication.consumeAndCommit((): void => {
              if (!active || commits !== 0) throw new Error('E_NATIVE_HEALTH_COMMIT_REPLAY');
              commits++;
              publish();
            });
            if (commits !== 1) throw new Error('E_NATIVE_HEALTH_COMMIT_MISSING');
          } finally {
            active = false;
          }
        } else publish();
        return publicState(ledger);
      } finally {
        if (held) lock.unlock();
        fs.closeSync(lock);
      }
    };
    const result = BootCoordinator.queue.then(execute);
    BootCoordinator.queue = result.then(
      () => {},
      () => {}
    );
    return result;
  }
  static async begin(
    context: common.UIAbilityContext,
    errorFactory: SecurityErrorFactory = defaultSecurityErrorFactory
  ): Promise<BootState> {
    if (BootCoordinator.initialization) {
      await BootCoordinator.initialization;
      return BootCoordinator.state();
    }
    BootCoordinator.context = context;
    BootCoordinator.securityErrorFactory = errorFactory;
    const start = async (): Promise<BootState> => {
      try {
        const info = await bundleManager.getBundleInfoForSelf(
          bundleManager.BundleFlag.GET_BUNDLE_INFO_DEFAULT
        );
        BootCoordinator.binaryId =
          info.name +
          ':' +
          info.versionCode +
          ':' +
          info.versionName +
          ':' +
          info.installTime +
          ':' +
          info.updateTime;
        return await BootCoordinator.transaction(
          (s) => rotate(s, BootCoordinator.binaryId, util.generateRandomUUID(false), Date.now()),
          true
        );
      } catch (error) {
        BootCoordinator.unavailable = true;
        return BootCoordinator.failed();
      }
    };
    BootCoordinator.initialization = start();
    return BootCoordinator.initialization;
  }
  /** Native-only callback: do not reenter Boot; await all protected work before returning.
   * This read-only transaction holds the canonical queue and ledger OS lock across await.
   * No timeout detaches the callback or releases its lock early. No JS bridge metadata.
   */
  static async withSessionGate<T>(bootId: string, nativeCallback: () => Promise<T>): Promise<T> {
    let result: T | undefined = undefined;
    await BootCoordinator.transaction(
      async (ledger: BootLedger): Promise<void> => {
        assertBoot(ledger, bootId);
        result = await nativeCallback();
      },
      false,
      true
    );
    return result as T;
  }
  static async state(): Promise<BootState> {
    try {
      return await BootCoordinator.transaction(() => {}, false, true);
    } catch (error) {
      BootCoordinator.unavailable = true;
      return BootCoordinator.failed();
    }
  }
  static async attach(): Promise<BootState> {
    if (!BootCoordinator.attached) {
      BootCoordinator.attached = true;
      return BootCoordinator.state();
    }
    try {
      return await BootCoordinator.transaction((s) =>
        rotate(s, BootCoordinator.binaryId, util.generateRandomUUID(false), Date.now())
      );
    } catch (error) {
      BootCoordinator.unavailable = true;
      return BootCoordinator.failed();
    }
  }
  static async retry(): Promise<BootState> {
    if (BootCoordinator.unavailable) return BootCoordinator.failed();
    BootCoordinator.attached = false;
    try {
      return await BootCoordinator.transaction((s) =>
        rotate(s, BootCoordinator.binaryId, util.generateRandomUUID(false), Date.now(), true)
      );
    } catch (error) {
      BootCoordinator.unavailable = true;
      return BootCoordinator.failed();
    }
  }
  static ready(id: string): Promise<BootState> {
    return BootCoordinator.transaction((s) => {
      assertBoot(s, id);
      s.hostPending = false;
      s.hostFailures = 0;
      s.revision++;
    });
  }
  static beginRelease(
    id: string,
    releaseId: string,
    launchId: string,
    generation: number
  ): Promise<BootState> {
    return BootCoordinator.transaction((s) =>
      startRelease(
        s,
        id,
        { releaseId, launchId, generation },
        systemDateTime.getUptime(systemDateTime.TimeType.STARTUP)
      )
    );
  }
  static markRelease(
    id: string,
    releaseId: string,
    launchId: string,
    generation: number,
    healthy: boolean
  ): Promise<BootState> {
    if (typeof healthy !== 'boolean') throw new Error('E_NATIVE_HEALTH_ARGUMENT');
    if (healthy)
      return BootCoordinator.prepareNativeReleaseHealth(id, releaseId, launchId, generation);
    return BootCoordinator.transaction((s) =>
      finishRelease(
        s,
        id,
        { releaseId, launchId, generation },
        false,
        Date.now(),
        systemDateTime.getUptime(systemDateTime.TimeType.STARTUP)
      )
    );
  }
  private static prepareNativeReleaseHealth(
    id: string,
    releaseId: string,
    launchId: string,
    generation: number,
    scopeKey?: string
  ): Promise<BootState> {
    const authority = BootCoordinator.healthAuthority;
    if (!authority) return Promise.reject(new Error('E_NATIVE_HEALTH_AUTHORITY'));
    let publication: NativeReleaseHealthPublication | undefined = undefined;
    return BootCoordinator.transaction(
      async (s): Promise<void> => {
        assertBoot(s, id);
        const pending = s.releasePending;
        const actualScope = scopeKey ?? pending?.scopeKey;
        if (
          !actualScope ||
          !pending ||
          pending.scopeKey !== actualScope ||
          pending.releaseId !== releaseId ||
          pending.launchId !== launchId ||
          pending.generation !== generation
        )
          throw new Error('E_NATIVE_HEALTH_ATTEMPT');
        publication = await authority.prepare({
          bootId: id,
          scopeKey: actualScope,
          releaseId,
          launchId,
          generation
        });
        prepareHealth(
          s,
          id,
          { releaseId, launchId, generation },
          actualScope,
          systemDateTime.getUptime(systemDateTime.TimeType.STARTUP)
        );
      },
      false,
      false,
      (): NativeReleaseHealthPublication | undefined => publication
    );
  }

  static beginReleaseScoped(
    id: string,
    releaseId: string,
    launchId: string,
    generation: number,
    scopeKey: string
  ): Promise<BootState> {
    return BootCoordinator.transaction((s) =>
      startScopedRelease(
        s,
        id,
        { releaseId, launchId, generation },
        scopeKey,
        systemDateTime.getUptime(systemDateTime.TimeType.STARTUP)
      )
    );
  }
  static cancelRelease(
    id: string,
    releaseId: string,
    launchId: string,
    generation: number
  ): Promise<BootState> {
    return BootCoordinator.transaction((s) =>
      cancelRelease(s, id, { releaseId, launchId, generation })
    );
  }
  static prepareReleaseHealth(
    id: string,
    releaseId: string,
    launchId: string,
    generation: number,
    scopeKey: string
  ): Promise<BootState> {
    return BootCoordinator.prepareNativeReleaseHealth(
      id,
      releaseId,
      launchId,
      generation,
      scopeKey
    );
  }

  static async getPolicyCancellation(
    id: string,
    scopeKey: string
  ): Promise<PolicyCancellation | null> {
    let result: PolicyCancellation | null = null;
    await BootCoordinator.transaction(
      (s) => {
        assertBoot(s, id);
        if (!/^[a-f0-9]{64}$/.test(scopeKey)) throw new Error('Invalid journal scope');
        if (s.policyCancellation) {
          if (s.policyCancellation.scopeKey !== scopeKey) throw new Error('Journal scope mismatch');
          result = JSON.parse(JSON.stringify(s.policyCancellation)) as PolicyCancellation;
        }
      },
      false,
      true
    );
    return result;
  }
  static async getReleaseHealth(id: string, scopeKey: string): Promise<HealthCommit | null> {
    let result: HealthCommit | null = null;
    await BootCoordinator.transaction(
      (s) => {
        assertBoot(s, id);
        if (!/^[a-f0-9]{64}$/.test(scopeKey)) throw new Error('Invalid journal scope');
        if (s.healthCommit) {
          if (s.healthCommit.scopeKey !== scopeKey) throw new Error('Journal scope mismatch');
          result = JSON.parse(JSON.stringify(s.healthCommit)) as HealthCommit;
        }
      },
      false,
      true
    );
    return result;
  }
  static ackPolicyCancellation(
    id: string,
    scopeKey: string,
    releaseId: string,
    launchId: string,
    generation: number,
    originBootId: string
  ): Promise<BootState> {
    return BootCoordinator.transaction((s) =>
      ackCancellation(s, id, scopeKey, { releaseId, launchId, generation }, originBootId)
    );
  }
  static ackReleaseHealth(
    id: string,
    scopeKey: string,
    releaseId: string,
    launchId: string,
    generation: number,
    originBootId: string
  ): Promise<BootState> {
    const authority = BootCoordinator.healthAuthority;
    if (!authority || typeof authority.acknowledge !== 'function')
      return Promise.reject(new Error('E_NATIVE_HEALTH_AUTHORITY'));
    let publication: NativeReleaseHealthPublication | undefined = undefined;
    return BootCoordinator.transaction(
      async (s): Promise<void> => {
        assertBoot(s, id);
        const proof = s.healthCommit;
        if (
          !proof ||
          proof.scopeKey !== scopeKey ||
          proof.releaseId !== releaseId ||
          proof.id !== launchId ||
          proof.generation !== generation ||
          proof.bootId !== originBootId
        )
          throw new Error('E_NATIVE_HEALTH_ACK');
        publication = await authority.acknowledge(
          { bootId: id, scopeKey, releaseId, launchId, generation },
          JSON.parse(JSON.stringify(proof)) as HealthCommit
        );
        ackHealth(s, id, scopeKey, { releaseId, launchId, generation }, originBootId);
      },
      false,
      false,
      (): NativeReleaseHealthPublication | undefined => publication
    );
  }
  static async getReleaseFailure(id: string, scopeKey: string): Promise<FailureCommit | null> {
    let result: FailureCommit | null = null;
    await BootCoordinator.transaction(
      (s) => {
        assertBoot(s, id);
        if (!/^[a-f0-9]{64}$/.test(scopeKey)) throw new Error('Invalid journal scope');
        if (s.failureCommit) {
          if (s.failureCommit.scopeKey !== scopeKey) throw new Error('Journal scope mismatch');
          result = JSON.parse(JSON.stringify(s.failureCommit)) as FailureCommit;
        }
      },
      false,
      true
    );
    return result;
  }
  static ackReleaseFailure(
    id: string,
    scopeKey: string,
    releaseId: string,
    launchId: string,
    generation: number,
    originBootId: string
  ): Promise<BootState> {
    const authority = BootCoordinator.healthAuthority;
    if (!authority || typeof authority.acknowledge !== 'function')
      return Promise.reject(new Error('E_NATIVE_HEALTH_AUTHORITY'));
    let publication: NativeReleaseHealthPublication | undefined = undefined;
    return BootCoordinator.transaction(
      async (s): Promise<void> => {
        assertBoot(s, id);
        const proof = s.failureCommit;
        if (
          !proof ||
          proof.scopeKey !== scopeKey ||
          proof.releaseId !== releaseId ||
          proof.id !== launchId ||
          proof.generation !== generation ||
          proof.bootId !== originBootId
        )
          throw new Error('E_NATIVE_FAILURE_ACK');
        publication = await authority.acknowledge(
          { bootId: id, scopeKey, releaseId, launchId, generation },
          JSON.parse(JSON.stringify(proof)) as HealthCommit
        );
        ackFailure(s, id, scopeKey, { releaseId, launchId, generation }, originBootId);
      },
      false,
      false,
      (): NativeReleaseHealthPublication | undefined => publication
    );
  }
}
export class FoundationBoot extends UITurboModule {
  private attached: Promise<BootState> | undefined = undefined;
  async getState(): Promise<BootState> {
    if (!this.attached) this.attached = BootCoordinator.attach();
    const attached = await this.attached;
    const current = await BootCoordinator.state();
    if (attached.bootId !== current.bootId) throw new Error('Stale native realm');
    return current;
  }
  markHostReady(bootId: string): Promise<BootState> {
    return BootCoordinator.ready(bootId);
  }
  beginRelease(
    bootId: string,
    releaseId: string,
    launchId: string,
    generation: number
  ): Promise<BootState> {
    return BootCoordinator.beginRelease(bootId, releaseId, launchId, generation);
  }
  markRelease(
    bootId: string,
    releaseId: string,
    launchId: string,
    generation: number,
    healthy: boolean
  ): Promise<BootState> {
    return BootCoordinator.markRelease(bootId, releaseId, launchId, generation, healthy);
  }
  beginReleaseScoped(
    id: string,
    releaseId: string,
    launchId: string,
    generation: number,
    scopeKey: string
  ): Promise<BootState> {
    return BootCoordinator.beginReleaseScoped(id, releaseId, launchId, generation, scopeKey);
  }
  cancelRelease(
    id: string,
    releaseId: string,
    launchId: string,
    generation: number
  ): Promise<BootState> {
    return BootCoordinator.cancelRelease(id, releaseId, launchId, generation);
  }
  prepareReleaseHealth(
    id: string,
    releaseId: string,
    launchId: string,
    generation: number,
    scopeKey: string
  ): Promise<BootState> {
    return BootCoordinator.prepareReleaseHealth(id, releaseId, launchId, generation, scopeKey);
  }
  getPolicyCancellation(id: string, scopeKey: string): Promise<PolicyCancellation | null> {
    return BootCoordinator.getPolicyCancellation(id, scopeKey);
  }
  getReleaseHealth(id: string, scopeKey: string): Promise<HealthCommit | null> {
    return BootCoordinator.getReleaseHealth(id, scopeKey);
  }
  ackPolicyCancellation(
    id: string,
    scopeKey: string,
    releaseId: string,
    launchId: string,
    generation: number,
    originBootId: string
  ): Promise<BootState> {
    return BootCoordinator.ackPolicyCancellation(
      id,
      scopeKey,
      releaseId,
      launchId,
      generation,
      originBootId
    );
  }
  ackReleaseHealth(
    id: string,
    scopeKey: string,
    releaseId: string,
    launchId: string,
    generation: number,
    originBootId: string
  ): Promise<BootState> {
    return BootCoordinator.ackReleaseHealth(
      id,
      scopeKey,
      releaseId,
      launchId,
      generation,
      originBootId
    );
  }
}
