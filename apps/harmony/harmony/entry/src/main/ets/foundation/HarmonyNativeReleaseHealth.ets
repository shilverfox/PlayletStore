import * as nativeHealth from 'libfoundation_release_health.so';
import systemDateTime from '@ohos.systemDateTime';
import {
  BootCoordinator,
  NativeReleaseHealthAuthority,
  NativeReleaseHealthInput,
  NativeReleaseHealthPublication
} from '@foundation/native-boot';
import { HealthCommit } from './BootPolicy';
import { NativeRenderPlanBinding } from './HarmonyReleaseRealm';
import { releaseCanonical } from './HarmonyReleasePlan';
export interface NativeHealthModule {
  moduleId: string;
  artifactId: string;
  moduleVersion: string;
  imagePath: string;
  imageSha256: string;
  imageSize: number;
  fontPath: string;
  fontSha256: string;
  fontSize: number;
}
export interface NativeHealthPlan extends NativeRenderPlanBinding {
  stableWindowMs: number;
  validUntilMillis: number;
  modules: NativeHealthModule[];
}
export interface NativeHealthResource {
  planId: string;
  moduleId: string;
  artifactId: string;
  kind: string;
  path: string;
  relativePath: string;
  sha256: string;
  size: number;
}
interface NativeHealthRecord {
  plan: NativeHealthPlan;
  refresh: () => Promise<void>;
  assert: () => void;
  publicationAssert: () => void;
}
interface NativeAckRecord {
  proof: HealthCommit;
  path: string;
  raw: string;
  assert: () => void;
  until: number;
}
interface AckCapture {
  path: string;
  raw: string;
}
interface PreparedNativeHealth {
  bootId: string;
  planId: string;
  until: number;
  publication: NativeReleaseHealthPublication;
}
class NativeHealthPublication implements NativeReleaseHealthPublication {
  private nonce: string;
  private assert: () => void;
  constructor(nonce: string, assert: () => void) {
    this.nonce = nonce;
    this.assert = assert;
  }
  consumeAndCommit(publish: () => void): void {
    this.assert();
    nativeHealth.consume(this.nonce, publish);
  }
}
/** Compiled-host-only owner registry. No TM entry returns a proof or installs a
 * producer. The same native .so is linked by RNOH and imported by ArkTS. */
export class HarmonyNativeReleaseHealth implements NativeReleaseHealthAuthority {
  private static configured: boolean = false;
  private static prepared: Map<string, PreparedNativeHealth> = new Map();
  private static plans: Map<string, NativeHealthRecord> = new Map();
  private static acknowledgements: Map<string, NativeAckRecord> = new Map();
  private static key(value: NativeReleaseHealthInput): string {
    return value.scopeKey + '|' + value.releaseId + '|' + value.launchId + '|' + value.generation;
  }
  private static collect(): void {
    const now = systemDateTime.getUptime(systemDateTime.TimeType.STARTUP);
    for (const entry of HarmonyNativeReleaseHealth.prepared.entries())
      if (now >= entry[1].until) HarmonyNativeReleaseHealth.prepared.delete(entry[0]);
    for (const entry of HarmonyNativeReleaseHealth.acknowledgements.entries())
      if (now >= entry[1].until) HarmonyNativeReleaseHealth.acknowledgements.delete(entry[0]);
  }
  static configureHost(): void {
    if (HarmonyNativeReleaseHealth.configured) return;
    BootCoordinator.configureNativeReleaseHealth(new HarmonyNativeReleaseHealth());
    HarmonyNativeReleaseHealth.configured = true;
  }
  static register(
    plan: NativeHealthPlan,
    refresh: () => Promise<void>,
    assert: () => void,
    publicationAssert: () => void
  ): void {
    assert();
    if (HarmonyNativeReleaseHealth.plans.has(plan.planId))
      throw new Error('E_NATIVE_HEALTH_PLAN_REUSE');
    nativeHealth.install(releaseCanonical(plan));
    const record: NativeHealthRecord = { plan, refresh, assert, publicationAssert };
    HarmonyNativeReleaseHealth.plans.set(plan.planId, record);
  }
  static resource(input: NativeHealthResource): string {
    return nativeHealth.addResource(releaseCanonical(input));
  }
  static imageUri(token: string): string {
    return nativeHealth.imageUri(token);
  }
  static revoke(planId: string): void {
    HarmonyNativeReleaseHealth.plans.delete(planId);
    for (const entry of HarmonyNativeReleaseHealth.prepared.entries())
      if (entry[1].planId === planId) HarmonyNativeReleaseHealth.prepared.delete(entry[0]);
    nativeHealth.revoke(planId);
  }
  static stageAcknowledgement(
    proof: HealthCommit,
    path: string,
    raw: string,
    assert: () => void
  ): void {
    assert();
    HarmonyNativeReleaseHealth.collect();
    if (HarmonyNativeReleaseHealth.acknowledgements.size >= 32)
      throw new Error('E_NATIVE_HEALTH_CAPACITY');
    const input: NativeReleaseHealthInput = {
      bootId: proof.bootId,
      scopeKey: proof.scopeKey,
      releaseId: proof.releaseId,
      launchId: proof.id,
      generation: proof.generation
    };
    const record: NativeAckRecord = {
      proof: JSON.parse(releaseCanonical(proof)) as HealthCommit,
      path,
      raw,
      assert,
      until: systemDateTime.getUptime(systemDateTime.TimeType.STARTUP) + 5000
    };
    HarmonyNativeReleaseHealth.acknowledgements.set(HarmonyNativeReleaseHealth.key(input), record);
  }
  static async waitAndStage(input: NativeReleaseHealthInput): Promise<void> {
    const authority = new HarmonyNativeReleaseHealth();
    const publication = await authority.observe(input);
    HarmonyNativeReleaseHealth.collect();
    if (HarmonyNativeReleaseHealth.prepared.size >= 16) throw new Error('E_NATIVE_HEALTH_CAPACITY');
    let planId = '';
    for (const record of HarmonyNativeReleaseHealth.plans.values())
      if (
        record.plan.bootId === input.bootId &&
        record.plan.ticketId === input.launchId &&
        record.plan.releaseId === input.releaseId &&
        record.plan.scopeKey === input.scopeKey &&
        record.plan.selectionGeneration === input.generation
      )
        planId = record.plan.planId;
    const prepared: PreparedNativeHealth = {
      bootId: input.bootId,
      planId,
      until: systemDateTime.getUptime(systemDateTime.TimeType.STARTUP) + 5000,
      publication
    };
    HarmonyNativeReleaseHealth.prepared.set(HarmonyNativeReleaseHealth.key(input), prepared);
  }
  async prepare(input: NativeReleaseHealthInput): Promise<NativeReleaseHealthPublication> {
    const key = HarmonyNativeReleaseHealth.key(input),
      prepared = HarmonyNativeReleaseHealth.prepared.get(key);
    HarmonyNativeReleaseHealth.prepared.delete(key);
    if (
      !prepared ||
      prepared.bootId !== input.bootId ||
      systemDateTime.getUptime(systemDateTime.TimeType.STARTUP) >= prepared.until
    )
      throw new Error('E_NATIVE_HEALTH_NOT_READY');
    return prepared.publication;
  }
  private async observe(input: NativeReleaseHealthInput): Promise<NativeReleaseHealthPublication> {
    let record: NativeHealthRecord | undefined = undefined;
    for (const candidate of HarmonyNativeReleaseHealth.plans.values()) {
      const p = candidate.plan;
      if (
        p.bootId === input.bootId &&
        p.scopeKey === input.scopeKey &&
        p.ticketId === input.launchId &&
        p.releaseId === input.releaseId &&
        p.selectionGeneration === input.generation
      ) {
        if (record) throw new Error('E_NATIVE_HEALTH_OWNER');
        record = candidate;
      }
    }
    if (!record) throw new Error('E_NATIVE_HEALTH_OWNER');
    const captured = record;
    const deadline = Math.min(
      captured.plan.validUntilMillis,
      systemDateTime.getUptime(systemDateTime.TimeType.STARTUP) + 20000
    );
    while (systemDateTime.getUptime(systemDateTime.TimeType.STARTUP) < deadline) {
      await captured.refresh();
      captured.assert();
      const nonce = nativeHealth.prepare(captured.plan.planId);
      if (nonce) {
        return new NativeHealthPublication(nonce, (): void => captured.publicationAssert());
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('E_NATIVE_HEALTH_NOT_READY');
  }
  async acknowledge(
    input: NativeReleaseHealthInput,
    proof: HealthCommit
  ): Promise<NativeReleaseHealthPublication> {
    const key = HarmonyNativeReleaseHealth.key(input),
      record = HarmonyNativeReleaseHealth.acknowledgements.get(key);
    HarmonyNativeReleaseHealth.acknowledgements.delete(key);
    if (
      !record ||
      releaseCanonical(record.proof) !== releaseCanonical(proof) ||
      systemDateTime.getUptime(systemDateTime.TimeType.STARTUP) >= record.until
    )
      throw new Error('E_NATIVE_HEALTH_SHARED_PROOF');
    record.assert();
    const capture: AckCapture = { path: record.path, raw: record.raw };
    const nonce = nativeHealth.prepareAck(releaseCanonical(capture));
    return new NativeHealthPublication(nonce, (): void => record.assert());
  }
}
