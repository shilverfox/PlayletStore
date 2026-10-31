import { UITurboModule, FileJSBundleProvider } from '@rnoh/react-native-openharmony';
import util from '@ohos.util';
import fs from '@ohos.file.fs';
import image from '@ohos.multimedia.image';
import deviceInfo from '@ohos.deviceInfo';
import systemDateTime from '@ohos.systemDateTime';
import {
  HarmonyNativeReleaseHealth,
  NativeHealthPlan,
  NativeHealthModule,
  NativeHealthResource
} from './HarmonyNativeReleaseHealth';
import { verifySignedReleaseContent } from './HarmonyReleaseSignedContent';
import { FoundationFiles } from './FoundationFiles';
import { FoundationSecurity } from './FoundationSecurity';
import { PolicyCancellation, HealthCommit, FailureCommit } from './BootPolicy';
import { FoundationBoot, BootCoordinator } from './FoundationBoot';
import { NativeReleaseHealthInput } from '@foundation/native-boot';
import { FoundationAppInfo } from './FoundationHostServices';
import { FoundationNetwork } from './FoundationNetwork';
import { FoundationImage } from './FoundationImage';
import {
  HarmonyReleaseAdmission,
  ReleaseControlConfig,
  NativePolicyCrypto,
  NativePolicyVerifyInput
} from './HarmonyReleaseAdmission';
import {
  HarmonyReleaseRealm,
  RealmClaim,
  NativeRenderLease,
  NativeRenderPlanBinding
} from './HarmonyReleaseRealm';
import {
  HARMONY_RELEASE_EXECUTION_READY,
  ReleaseScope,
  ReleaseConfig,
  ReleaseLayout,
  ReleaseEnvelope,
  ReleaseCombo,
  ReleaseArtifact,
  ExecuteInput,
  ReleaseResourceInput,
  ReleaseResourceReceipt,
  releaseCanonical,
  selectReleaseCombo,
  validateReleaseTicket
} from './HarmonyReleasePlan';
interface ScopeInput {
  scopeKey: string;
}
interface HealthIdentity {
  kind: string;
  scopeKey: string;
  releaseId: string;
  id: string;
  generation: number;
  bootId: string;
}
interface AckHealthInput {
  scopeKey: string;
  proof: HealthCommit;
}
interface AckCancellationInput {
  scopeKey: string;
  proof: PolicyCancellation;
}
interface FinishInput extends ExecuteInput {
  outcome: string;
}
interface Started {
  ticketId: string;
  releaseId: string;
  realmId: string;
  generation: number;
  bootId: string;
}
interface ExecutionReceipt {
  realmId: string;
  releaseId: string;
  generation: number;
  phase: string;
}
interface RetireInput {
  ticketId: string;
  reason: string;
}
interface RetireReceipt {
  phase: string;
}
interface IntegrityScope {
  domain: string;
  scope: ReleaseScope;
}
interface Enrolled {
  schemaVersion: number;
  scopeKey: string;
  installationId: string;
}
class FoundationPolicyCrypto implements NativePolicyCrypto {
  private security: FoundationSecurity;
  constructor(security: FoundationSecurity) {
    this.security = security;
  }
  sha256(payload: string): Promise<string> {
    return this.security.sha256(payload);
  }
  verify(input: NativePolicyVerifyInput): Promise<boolean> {
    return this.security.verify({
      algorithm: input.algorithm,
      payload: input.payload,
      signature: input.signature,
      publicKey: input.publicKey
    });
  }
}
/** Native TU-private, deliberately not a TM method or serializable permit.
 * Contents were verified by authority(); channel/generation are still the sealed
 * local installation selection, NOT additional fields in the P256 signature.
 * A plan is one physical evaluation attempt, never health or pixel evidence. */
class NativeExecutionPlan {
  private static sequence: number = 0;
  private readonly binding: NativeRenderPlanBinding;
  private readonly owner: Object;
  private readonly input: string;
  private readonly content: string;
  private readonly scope: string;
  private readonly order: string[];
  private readonly epoch: number;
  private readonly deadline: number;
  private sampled: number;
  private resourceDeadline: number;
  private phase: string = 'captured';
  private next: number = 0;
  constructor(
    owner: Object,
    input: ExecuteInput,
    combo: ReleaseCombo,
    order: string[],
    lease: NativeRenderLease,
    bootId: string,
    contentDigest: string
  ) {
    this.owner = owner;
    this.scope = input.scopeKey;
    this.input = releaseCanonical(input);
    this.content = releaseCanonical(combo);
    this.order = order.slice();
    if (
      this.order.length !== 2 ||
      new Set(this.order).size !== 2 ||
      releaseCanonical(this.order.slice().sort()) !==
        releaseCanonical(input.ticket.moduleIds.slice().sort())
    )
      throw new Error('E_PLAN_MODULES');
    if (
      lease.clockDomain !== 'ohos-startup-boottime-ms-v1' ||
      ![lease.policyEpoch, lease.sampledAtMillis, lease.validUntilMillis].every((v: number) =>
        Number.isSafeInteger(v)
      ) ||
      lease.policyEpoch < 1 ||
      lease.sampledAtMillis < 0 ||
      lease.validUntilMillis <= lease.sampledAtMillis ||
      lease.validUntilMillis - lease.sampledAtMillis > 30000 ||
      lease.scopeKey !== input.scopeKey ||
      lease.mode !== 'formal'
    )
      throw new Error('E_PLAN_LEASE');
    if (
      NativeExecutionPlan.sequence >= Number.MAX_SAFE_INTEGER ||
      !/^[a-f0-9]{64}$/.test(contentDigest) ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(bootId)
    )
      throw new Error('E_PLAN_IDENTITY');
    this.binding = {
      schemaVersion: 1,
      planId: util.generateRandomUUID(false),
      planEpoch: ++NativeExecutionPlan.sequence,
      contentDigest,
      scopeKey: input.scopeKey,
      bootId,
      realmId: input.ticket.realmId,
      ticketId: input.ticket.id,
      releaseId: input.ticket.releaseId,
      selectionGeneration: input.ticket.generation,
      selectionRevision: input.ticket.revision,
      moduleA: this.order[0],
      moduleB: this.order[1]
    };
    this.epoch = lease.policyEpoch;
    this.deadline = lease.validUntilMillis;
    this.sampled = lease.sampledAtMillis;
    this.resourceDeadline = this.deadline;
  }
  private fail(code: string): never {
    this.phase = 'revoked';
    throw new Error(code);
  }
  revoke(): void {
    this.phase = 'revoked';
    HarmonyNativeReleaseHealth.revoke(this.binding.planId);
  }
  nativeIdentity(): NativeRenderPlanBinding {
    return JSON.parse(releaseCanonical(this.binding)) as NativeRenderPlanBinding;
  }
  assert(
    owner: Object,
    input: ExecuteInput,
    combo: ReleaseCombo,
    policyEpoch: number,
    elapsed: number
  ): void {
    if (this.phase === 'revoked') throw new Error('E_PLAN_REVOKED');
    if (
      owner !== this.owner ||
      releaseCanonical(input) !== this.input ||
      releaseCanonical(combo) !== this.content
    )
      this.fail('E_PLAN_OWNER_OR_CONTENT');
    if (policyEpoch !== this.epoch) this.fail('E_PLAN_POLICY_CHANGED');
    if (
      !Number.isSafeInteger(elapsed) ||
      elapsed < this.sampled ||
      elapsed >= (this.phase === 'armed' ? this.resourceDeadline : this.deadline)
    )
      this.fail('E_PLAN_EXPIRED_OR_CLOCK');
    this.sampled = elapsed;
  }
  begin(): void {
    if (this.phase !== 'captured') this.fail('E_PLAN_CONSUMED');
    this.phase = 'started';
  }
  beginModule(moduleId: string): void {
    if (
      !['started', 'evaluated'].includes(this.phase) ||
      this.next >= this.order.length ||
      moduleId !== this.order[this.next]
    )
      this.fail('E_PLAN_ORDER');
    this.phase = 'evaluating';
  }
  completeModule(moduleId: string): void {
    if (this.phase !== 'evaluating' || moduleId !== this.order[this.next])
      this.fail('E_PLAN_ORDER');
    this.next++;
    this.phase = 'evaluated';
  }
  arm(): void {
    if (this.phase !== 'evaluated' || this.next !== this.order.length)
      this.fail('E_PLAN_INCOMPLETE');
    this.phase = 'armed';
  }
  resource(): void {
    if (this.phase !== 'armed') this.fail('E_PLAN_NOT_ARMED');
  }
  lease(lease: NativeRenderLease): NativeRenderLease {
    if (this.phase === 'revoked') throw new Error('E_PLAN_REVOKED');
    if (
      lease.scopeKey !== this.scope ||
      lease.mode !== 'formal' ||
      lease.policyEpoch !== this.epoch ||
      lease.clockDomain !== 'ohos-startup-boottime-ms-v1' ||
      !Number.isSafeInteger(lease.sampledAtMillis) ||
      !Number.isSafeInteger(lease.validUntilMillis) ||
      lease.sampledAtMillis < this.sampled ||
      lease.validUntilMillis <= lease.sampledAtMillis ||
      lease.validUntilMillis - lease.sampledAtMillis > 30000
    )
      this.fail('E_PLAN_EXPIRED_OR_CLOCK');
    // Resource renewal is fresh same-policy authorization only after all modules
    // were evaluated and armed. It cannot extend/reopen evaluation or begin.
    if (this.phase === 'armed') this.resourceDeadline = lease.validUntilMillis;
    else if (lease.sampledAtMillis >= this.deadline) this.fail('E_PLAN_EXPIRED_OR_CLOCK');
    return {
      scopeKey: lease.scopeKey,
      policyEpoch: this.epoch,
      validUntilMillis:
        this.phase === 'armed'
          ? this.resourceDeadline
          : Math.min(lease.validUntilMillis, this.deadline),
      sampledAtMillis: lease.sampledAtMillis,
      clockDomain: lease.clockDomain,
      mode: lease.mode,
      planBinding: JSON.parse(releaseCanonical(this.binding)) as NativeRenderPlanBinding
    };
  }
}
export class FoundationReleaseRuntime extends UITurboModule {
  private disposed: boolean = false;
  private policy: Promise<HarmonyReleaseAdmission> | undefined = undefined;
  private draining: boolean = false;
  private registered: boolean = false;
  private claim: RealmClaim | undefined = undefined;
  private active: ExecuteInput | undefined = undefined;
  private selected: ExecuteInput | undefined = undefined;
  private loadedCombo: ReleaseCombo | undefined = undefined;
  private nativeBegan: boolean = false;
  private executionPlan: NativeExecutionPlan | undefined = undefined;
  private planPolicy: HarmonyReleaseAdmission | undefined = undefined;
  private outcome: string = '';
  private nativePolicyCheckpoint: (() => void) | undefined = undefined;
  private healthCommitFlight: Promise<void> | undefined = undefined;
  private executionFlights: Set<Promise<void>> = new Set();
  private resourceFlights: Set<Promise<void>> = new Set();
  private fonts: Set<string> = new Set();
  private static processFonts: Set<string> = new Set();
  private raw(name: string): string {
    return new util.TextDecoder('utf-8', { fatal: true }).decodeWithStream(
      this.ctx.uiAbilityContext.resourceManager.getRawFileContentSync(name)
    );
  }
  private config(): ReleaseConfig {
    if (!HARMONY_RELEASE_EXECUTION_READY) throw new Error('E_RELEASE_REMAINING_GATES');
    const config = JSON.parse(this.raw('harmony-release-config.json')) as ReleaseConfig;
    if (
      !config ||
      !config.enabled ||
      !config.host ||
      !config.releasePublicKeys ||
      !config.artifactPublicKeys ||
      !/^harmony:sha256:[a-f0-9]{64}$/.test(config.host.runtimeId) ||
      !/^[a-f0-9]{64}$/.test(config.host.basePackageFingerprint) ||
      Object.keys(config.releasePublicKeys).length < 1 ||
      Object.keys(config.artifactPublicKeys).length < 1
    )
      throw new Error('E_RELEASE_DISABLED');
    return config;
  }
  private guard(): void {
    if (this.disposed || this.draining) throw new Error('E_RELEASE_RETIRED');
    this.config();
    HarmonyReleaseRealm.record(this.ctx.rnInstance);
    if (!this.registered) {
      this.registered = true;
      HarmonyReleaseRealm.drainOnRetire(this.ctx.rnInstance, () => this.drain());
    }
  }
  private security(): FoundationSecurity {
    return this.ctx.rnInstance.getTurboModule<FoundationSecurity>('FoundationSecurity');
  }
  private files(): FoundationFiles {
    return this.ctx.rnInstance.getTurboModule<FoundationFiles>('FoundationFiles');
  }
  private boot(): FoundationBoot {
    return this.ctx.rnInstance.getTurboModule<FoundationBoot>('FoundationBoot');
  }
  async claimRealm(): Promise<RealmClaim> {
    this.guard();
    if (this.claim) throw new Error('E_REALM_CONSUMED');
    const claim = await HarmonyReleaseRealm.claim(this.ctx.rnInstance);
    this.guard();
    this.claim = claim;
    return claim;
  }
  private async readEnvelope(
    scope: string,
    allowRetired: boolean = false,
    coldJournal: boolean = false
  ): Promise<ReleaseEnvelope> {
    const assert = (): void => {
      if (coldJournal) this.outcomeOwner();
      else this.owner(allowRetired);
    };
    assert();
    const config = this.config(),
      security = this.security(),
      files = this.files();
    const actualScope = await security.sha256(releaseCanonical(config.scope));
    assert();
    if (!/^[a-f0-9]{64}$/.test(scope) || actualScope !== scope) throw new Error('E_RELEASE_SCOPE');
    const text = await files.readText('pointers/release-combos/' + scope + '.json');
    assert();
    if (!text || new util.TextEncoder().encodeInto(text).length > 1048576)
      throw new Error('E_RELEASE_STATE');
    const envelope = JSON.parse(text) as ReleaseEnvelope;
    if (Object.keys(envelope).sort().join(',') !== 'seal,state') throw new Error('E_RELEASE_STATE');
    const domain: IntegrityScope = { domain: 'harmony-release-combo-v1', scope: config.scope };
    const integrityScope = await security.sha256(releaseCanonical(domain));
    assert();
    const valid = await security.verifySeal(
      integrityScope,
      releaseCanonical(envelope.state),
      envelope.seal
    );
    assert();
    if (valid !== true) throw new Error('E_RELEASE_SEAL');
    const enrolled = await security.read('harmony-release-enroll-v1', scope);
    assert();
    const app = await this.ctx.rnInstance
      .getTurboModule<FoundationAppInfo>('FoundationAppInfo')
      .getInfo({ protocolVersion: 1 });
    assert();
    const marker: Enrolled = {
      schemaVersion: 1,
      scopeKey: scope,
      installationId: app.installationId
    };
    if (enrolled !== releaseCanonical(marker)) throw new Error('E_RELEASE_ENROLLMENT');
    return envelope;
  }
  private owner(allowRetired: boolean): void {
    if (!allowRetired) {
      this.guard();
      return;
    }
    if (this.disposed || !this.claim) throw new Error('E_RELEASE_RETIRED');
    this.config();
    HarmonyReleaseRealm.assertOwned(this.ctx.rnInstance, this.claim.realmId);
  }
  private async authority(
    input: ExecuteInput,
    healthy: boolean = false,
    allowRetired: boolean = false
  ): Promise<ReleaseCombo> {
    this.owner(allowRetired);
    const captured = JSON.parse(releaseCanonical(input)) as ExecuteInput;
    validateReleaseTicket(captured.ticket);
    if (
      !this.claim ||
      captured.ticket.realmId !== this.claim.realmId ||
      !/^[a-f0-9]{64}$/.test(captured.scopeKey)
    )
      throw new Error('E_RELEASE_OWNER');
    if (allowRetired) HarmonyReleaseRealm.assertOwned(this.ctx.rnInstance, captured.ticket.realmId);
    else HarmonyReleaseRealm.assert(this.ctx.rnInstance, captured.ticket.realmId);
    const config = this.config(),
      security = this.security();
    const scope = await security.sha256(releaseCanonical(config.scope));
    this.owner(allowRetired);
    if (scope !== captured.scopeKey) throw new Error('E_RELEASE_SCOPE');
    const boot = await this.boot().getState();
    this.owner(allowRetired);
    if (
      boot.recoveryRequired ||
      boot.bootId !== this.claim.bootId ||
      boot.blockedReleaseIds.includes(captured.ticket.releaseId)
    )
      throw new Error('E_STALE_BOOT');
    const envelope = await this.readEnvelope(scope, allowRetired);
    this.owner(allowRetired);
    const layout = JSON.parse(this.raw('harmony-release-layout.json')) as ReleaseLayout;
    const selected = selectReleaseCombo(envelope, captured, config, layout, healthy);
    this.owner(allowRetired);
    // Raw config describes compiled inputs. OS API is sampled from the native
    // running system, never from its compile SDK level or a caller snapshot.
    const combo = await verifySignedReleaseContent(
      selected,
      config,
      layout,
      deviceInfo.sdkApiVersion,
      new FoundationPolicyCrypto(security),
      (): void => this.owner(allowRetired)
    );
    this.owner(allowRetired);
    const current = await this.boot().getState();
    this.owner(allowRetired);
    if (
      current.bootId !== this.claim.bootId ||
      current.recoveryRequired ||
      current.blockedReleaseIds.includes(captured.ticket.releaseId)
    )
      throw new Error('E_STALE_BOOT');
    return combo;
  }
  private assertExecutionPlan(input: ExecuteInput, combo: ReleaseCombo): void {
    this.guard();
    const plan = this.executionPlan,
      policy = this.planPolicy;
    if (!plan || !policy) throw new Error('E_PLAN_MISSING');
    const renderPhase = HarmonyReleaseRealm.nativeRenderPhase(this.ctx.rnInstance);
    if (
      ['render-refused', 'render-revoked', 'render-physical-unknown', 'render-drained'].includes(
        renderPhase
      )
    ) {
      plan.revoke();
      throw new Error('E_PLAN_RENDER_REVOKED');
    }
    const state = policy.snapshot();
    if (
      state.status !== 'valid' ||
      input.ticket.moduleIds.some((id: string) => state.disabledModules.includes(id))
    ) {
      plan.revoke();
      throw new Error('E_PLAN_POLICY');
    }
    // No await or producer callback after these concrete native samples and before
    // the caller's synchronous boundary. Future revocation still needs drain.
    const record = HarmonyReleaseRealm.record(this.ctx.rnInstance),
      elapsed = systemDateTime.getUptime(systemDateTime.TimeType.STARTUP);
    plan.assert(record, input, combo, state.revision, elapsed);
  }
  private async captureExecutionPlan(input: ExecuteInput, combo: ReleaseCombo): Promise<void> {
    this.guard();
    if (this.executionPlan) throw new Error('E_PLAN_CONSUMED');
    const record = HarmonyReleaseRealm.record(this.ctx.rnInstance);
    const policy = await this.nativePolicy();
    this.guard();
    const contentDigest = await this.security().sha256(releaseCanonical(combo));
    this.guard();
    const lease = await this.renderLease(input);
    this.guard();
    if (HarmonyReleaseRealm.record(this.ctx.rnInstance) !== record)
      throw new Error('E_PLAN_OWNER_OR_CONTENT');
    const layout = JSON.parse(this.raw('harmony-release-layout.json')) as ReleaseLayout;
    this.planPolicy = policy;
    this.executionPlan = new NativeExecutionPlan(
      record,
      input,
      combo,
      layout.modules.map((m) => m.moduleId),
      lease,
      this.claim!.bootId,
      contentDigest
    );
    this.assertExecutionPlan(input, combo);
    const identity = this.executionPlan.nativeIdentity();
    const modules: NativeHealthModule[] = [];
    for (const item of layout.modules) {
      const artifact = combo.artifacts.find(
        (value: ReleaseArtifact) => value.manifest.moduleId === item.moduleId
      )!;
      const manifest = artifact.manifest,
        image = manifest.files.find((file) => file.path === item.imagePath)!,
        font = manifest.files.find((file) => file.path === item.fontPath)!;
      const module: NativeHealthModule = {
        moduleId: item.moduleId,
        artifactId: manifest.artifactId,
        moduleVersion: manifest.moduleVersion,
        imagePath: item.imagePath,
        imageSha256: image.sha256,
        imageSize: image.size,
        fontPath: item.fontPath,
        fontSha256: font.sha256,
        fontSize: font.size
      };
      modules.push(module);
    }
    const control = JSON.parse(
      this.raw('harmony-release-control-config.json')
    ) as ReleaseControlConfig;
    const healthPlan: NativeHealthPlan = {
      schemaVersion: identity.schemaVersion,
      planId: identity.planId,
      planEpoch: identity.planEpoch,
      contentDigest: identity.contentDigest,
      scopeKey: identity.scopeKey,
      bootId: identity.bootId,
      realmId: identity.realmId,
      ticketId: identity.ticketId,
      releaseId: identity.releaseId,
      selectionGeneration: identity.selectionGeneration,
      selectionRevision: identity.selectionRevision,
      moduleA: identity.moduleA,
      moduleB: identity.moduleB,
      modules,
      stableWindowMs: control.minForegroundReadyMs,
      validUntilMillis: lease.validUntilMillis
    };
    HarmonyNativeReleaseHealth.register(
      healthPlan,
      async (): Promise<void> => {
        await policy.admit(input.ticket.moduleIds, false);
        this.assertExecutionPlan(input, combo);
      },
      (): void => this.assertExecutionPlan(input, combo),
      (): void => {
        const assert = this.nativePolicyCheckpoint;
        if (!assert) throw new Error('E_POLICY_CHECKPOINT_REQUIRED');
        assert();
        this.assertExecutionPlan(input, combo);
      }
    );
  }
  private async refreshExecutionPlan(input: ExecuteInput, combo: ReleaseCombo): Promise<void> {
    this.guard();
    await this.renderLease(input);
    this.assertExecutionPlan(input, combo);
  }
  private directory(artifact: ReleaseArtifact): string {
    return (
      'installed/release/' +
      artifact.manifest.moduleId +
      '/' +
      artifact.manifest.artifactId.slice(7)
    );
  }
  private async inventory(combo: ReleaseCombo): Promise<void> {
    const files = this.files();
    for (const artifact of combo.artifacts) {
      const root = this.directory(artifact),
        manifest = artifact.manifest;
      const stored = await files.readText(root + '/signed-artifact.json');
      if (!stored || releaseCanonical(JSON.parse(stored) as Object) !== releaseCanonical(artifact))
        throw new Error('E_RELEASE_MANIFEST');
      const names = (await files.list(root)).map((f) => f.path.slice(root.length + 1)).sort();
      const expected = manifest.files
        .map((f) => f.path)
        .concat(['signed-artifact.json'])
        .sort();
      if (releaseCanonical(names) !== releaseCanonical(expected))
        throw new Error('E_RELEASE_INVENTORY');
      for (const file of manifest.files) {
        const actual = await files.inspectFile(root + '/' + file.path);
        if (actual.size !== file.size || actual.sha256 !== file.sha256)
          throw new Error('E_RELEASE_BYTES');
        this.guard();
      }
    }
  }
  async bindAndExecute(input: ExecuteInput): Promise<ExecutionReceipt> {
    this.guard();
    if (this.executionFlights.size > 0) throw new Error('E_RELEASE_BUSY');
    const work = this.executePhysical(input).catch((error: Error): never => {
        this.executionPlan?.revoke();
        throw error;
      }),
      drain = work.then(
        () => {},
        () => {}
      );
    this.executionFlights.add(drain);
    void drain.finally(() => this.executionFlights.delete(drain));
    return work;
  }
  private async executePhysical(input: ExecuteInput): Promise<ExecutionReceipt> {
    this.guard();
    if (this.active) throw new Error('E_REALM_CONSUMED');
    const captured = JSON.parse(JSON.stringify(input)) as ExecuteInput;
    validateReleaseTicket(captured.ticket);
    if (!/^[a-f0-9]{64}$/.test(captured.scopeKey)) throw new Error('E_RELEASE_SCOPE');
    this.selected = captured;
    const files = this.files();
    const token = await files.acquireModuleLock('rc-' + captured.scopeKey.slice(0, 60), 30000);
    let combo: ReleaseCombo;
    try {
      combo = await this.authority(captured);
      await this.inventory(combo);
      const verified = await this.authority(captured);
      this.guard();
      if (releaseCanonical(verified) !== releaseCanonical(combo))
        throw new Error('E_PLAN_OWNER_OR_CONTENT');
      await this.captureExecutionPlan(captured, combo);
      this.assertExecutionPlan(captured, combo);
      await HarmonyReleaseRealm.reserveNativeRender(this.ctx.rnInstance, () =>
        this.renderLease(captured)
      );
      this.assertExecutionPlan(captured, combo);
      this.executionPlan!.begin();
      HarmonyReleaseRealm.begin(this.ctx.rnInstance, captured.ticket.realmId);
      const fact: Started = {
        ticketId: captured.ticket.id,
        releaseId: captured.ticket.releaseId,
        realmId: captured.ticket.realmId,
        generation: captured.ticket.generation,
        bootId: this.claim!.bootId
      };
      // A durable fact precedes all remote JS. Missing/bad secure key never resets.
      await this.security().write(
        'harmony-release-start-v1',
        captured.scopeKey,
        releaseCanonical(fact)
      );
      this.assertExecutionPlan(captured, combo);
      await this.boot().beginReleaseScoped(
        this.claim!.bootId,
        captured.ticket.releaseId,
        captured.ticket.id,
        captured.ticket.generation,
        captured.scopeKey
      );
      this.nativeBegan = true;
      this.assertExecutionPlan(captured, combo);
      this.active = captured;
      this.loadedCombo = JSON.parse(JSON.stringify(combo!)) as ReleaseCombo;
    } finally {
      await files.releaseModuleLock(token);
    }
    const layout = JSON.parse(this.raw('harmony-release-layout.json')) as ReleaseLayout;
    for (const module of layout.modules) {
      await this.authority(captured);
      const artifact = combo!.artifacts.find(
        (a: ReleaseArtifact) => a.manifest.moduleId === module.moduleId
      )!;
      // Keep ModuleStorage's OS inventory lock while native reads/evaluates the
      // immutable file. Remote resources are async and never bypass this lease.
      const comboLock = await files.acquireModuleLock(
        'rc-' + captured.scopeKey.slice(0, 60),
        30000
      );
      let moduleLock = '';
      try {
        moduleLock = await files.acquireModuleLock('foundation-modules', 30000);
        await this.inventory(combo!);
        const verified = await this.authority(captured);
        await this.refreshExecutionPlan(captured, verified);
        const provider = new FileJSBundleProvider(
          files.target(this.directory(artifact) + '/' + module.entry)
        );
        this.assertExecutionPlan(captured, verified);
        this.executionPlan!.beginModule(module.moduleId);
        await this.ctx.rnInstance.runJSBundle(provider);
        this.assertExecutionPlan(captured, verified);
        this.executionPlan!.completeModule(module.moduleId);
      } finally {
        try {
          if (moduleLock) await files.releaseModuleLock(moduleLock);
        } finally {
          await files.releaseModuleLock(comboLock);
        }
      }
    }
    this.assertExecutionPlan(captured, combo!);
    await this.refreshExecutionPlan(captured, combo!);
    this.assertExecutionPlan(captured, combo!);
    await HarmonyReleaseRealm.armNativeRender(this.ctx.rnInstance);
    this.assertExecutionPlan(captured, combo!);
    this.executionPlan!.arm();
    return {
      realmId: captured.ticket.realmId,
      releaseId: captured.ticket.releaseId,
      generation: captured.ticket.generation,
      phase: 'executed-unhealthy'
    };
  }
  async resolveResource(input: ReleaseResourceInput): Promise<ReleaseResourceReceipt> {
    this.guard();
    if (this.resourceFlights.size >= 8) throw new Error('E_RESOURCE_BUSY');
    const work = this.resource(input),
      drain = work.then(
        () => {},
        () => {}
      );
    this.resourceFlights.add(drain);
    void drain.finally(() => this.resourceFlights.delete(drain));
    return work;
  }
  private async resource(input: ReleaseResourceInput): Promise<ReleaseResourceReceipt> {
    const active = this.active;
    if (
      !active ||
      Object.keys(input).sort().join(',') !==
        'artifactId,generation,kind,moduleId,path,releaseId,ticketId' ||
      input.ticketId !== active.ticket.id ||
      input.releaseId !== active.ticket.releaseId ||
      input.generation !== active.ticket.generation ||
      !['font', 'image'].includes(input.kind)
    )
      throw new Error('E_RESOURCE_OWNER');
    const captured = JSON.parse(JSON.stringify(input)) as ReleaseResourceInput;
    const files = this.files();
    const token = await files.acquireModuleLock('rc-' + active.scopeKey.slice(0, 60), 30000);
    let moduleToken = '';
    let result: ReleaseResourceReceipt | undefined = undefined;
    try {
      moduleToken = await files.acquireModuleLock('foundation-modules', 30000);
      const combo = await this.authority(active, true);
      if (!this.loadedCombo || releaseCanonical(combo) !== releaseCanonical(this.loadedCombo))
        throw new Error('E_RESOURCE_COMBO_CHANGED');
      const artifact = combo.artifacts.find(
        (a: ReleaseArtifact) =>
          a.manifest.moduleId === captured.moduleId && a.manifest.artifactId === captured.artifactId
      );
      if (!artifact) throw new Error('E_RESOURCE_OWNER');
      const file = artifact.manifest.files.find((f) => f.path === captured.path);
      if (
        !file ||
        captured.path === artifact.manifest.entry ||
        file.size < 1 ||
        file.size > (captured.kind === 'image' ? 33554432 : 16777216) ||
        !(captured.kind === 'image' ? /\.(png|jpg|jpeg|gif|webp)$/ : /\.(ttf|otf)$/).test(file.path)
      )
        throw new Error('E_RESOURCE_PATH');
      const handle = this.directory(artifact) + '/' + file.path,
        actual = await files.inspectFile(handle);
      if (actual.size !== file.size || actual.sha256 !== file.sha256)
        throw new Error('E_RELEASE_BYTES');
      const target = files.target(handle);
      await this.refreshExecutionPlan(active, combo);
      this.assertExecutionPlan(active, combo);
      this.executionPlan!.resource();
      let family: string | null = null;
      if (captured.kind === 'image') {
        const source = image.createImageSource(target);
        try {
          const info = await source.getImageInfo(),
            w = info.size.width,
            h = info.size.height;
          if (w < 1 || h < 1 || w > 16384 || h > 16384 || w * h > 32000000)
            throw new Error('E_RESOURCE_IMAGE');
        } finally {
          await source.release();
        }
      } else {
        const fd = fs.openSync(target, fs.OpenMode.READ_ONLY | fs.OpenMode.NOFOLLOW),
          header = new ArrayBuffer(4);
        try {
          if (fs.readSync(fd.fd, header) !== 4) throw new Error('E_RESOURCE_FONT');
        } finally {
          fs.closeSync(fd);
        }
        const b = new Uint8Array(header);
        if (
          !(
            (b[0] === 0 && b[1] === 1 && b[2] === 0 && b[3] === 0) ||
            (b[0] === 79 && b[1] === 84 && b[2] === 84 && b[3] === 79)
          )
        )
          throw new Error('E_RESOURCE_FONT');
        family = 'FoundationRelease_' + captured.artifactId.slice(7) + '_' + file.sha256;
        if (
          !this.fonts.has(family) &&
          (this.fonts.size >= 32 ||
            (!FoundationReleaseRuntime.processFonts.has(family) &&
              FoundationReleaseRuntime.processFonts.size >= 128))
        )
          throw new Error('E_RESOURCE_FONT_BUDGET');
      }
      const uri = await files.fileUrl(handle);
      await this.authority(active, true);
      const finalBytes = await files.inspectFile(handle);
      if (finalBytes.size !== file.size || finalBytes.sha256 !== file.sha256)
        throw new Error('E_RELEASE_BYTES');
      this.assertExecutionPlan(active, combo);
      this.executionPlan!.resource();
      HarmonyReleaseRealm.assert(this.ctx.rnInstance, active.ticket.realmId, true);
      if (family) {
        this.ctx.rnInstance.registerFont(family, target);
        this.fonts.add(family);
        FoundationReleaseRuntime.processFonts.add(family);
      }
      const nativeResource: NativeHealthResource = {
        planId: this.executionPlan!.nativeIdentity().planId,
        moduleId: captured.moduleId,
        artifactId: captured.artifactId,
        kind: captured.kind,
        path: target,
        relativePath: file.path,
        sha256: file.sha256,
        size: file.size
      };
      const healthToken = HarmonyNativeReleaseHealth.resource(nativeResource);
      result = {
        realmId: active.ticket.realmId,
        bootId: this.claim!.bootId,
        moduleId: captured.moduleId,
        artifactId: captured.artifactId,
        path: file.path,
        uri: captured.kind === 'image' ? HarmonyNativeReleaseHealth.imageUri(healthToken) : uri,
        sha256: file.sha256,
        size: file.size,
        fontFamily: family,
        healthToken
      };
    } finally {
      try {
        if (moduleToken) await files.releaseModuleLock(moduleToken);
      } finally {
        await files.releaseModuleLock(token);
      }
    }
    this.assertExecutionPlan(active, this.loadedCombo!);
    this.executionPlan!.resource();
    if (!result) throw new Error('E_RESOURCE_UNAVAILABLE');
    return result;
  }
  async readCancellation(input: ScopeInput): Promise<PolicyCancellation | null> {
    this.owner(true);
    const config = this.config();
    if (!input || (await this.security().sha256(releaseCanonical(config.scope))) !== input.scopeKey)
      throw new Error('E_RELEASE_SCOPE');
    const boot = await this.boot().getState();
    return this.boot().getPolicyCancellation(boot.bootId, input.scopeKey);
  }
  async ackCancellation(input: AckCancellationInput): Promise<void> {
    this.owner(true);
    const files = this.files(),
      lock = await files.acquireModuleLock('rc-' + input.scopeKey.slice(0, 60), 30000);
    try {
      const journal = await this.readCancellation({ scopeKey: input.scopeKey });
      if (
        !journal ||
        !input.proof ||
        journal.scopeKey !== input.proof.scopeKey ||
        journal.releaseId !== input.proof.releaseId ||
        journal.id !== input.proof.id ||
        journal.generation !== input.proof.generation ||
        journal.bootId !== input.proof.bootId ||
        !['pending', 'acknowledged'].includes(input.proof.status)
      )
        throw new Error('E_CANCEL_PROOF');
      const envelope = await this.readEnvelope(input.scopeKey, true),
        marker = envelope.state.policyCancellation as PolicyCancellation | null;
      if (marker) {
        if (
          envelope.state.launching !== null ||
          marker.scopeKey !== journal.scopeKey ||
          marker.releaseId !== journal.releaseId ||
          marker.id !== journal.id ||
          marker.generation !== journal.generation ||
          marker.bootId !== journal.bootId
        )
          throw new Error('E_CANCEL_SHARED_PROOF');
      } else if (journal.status !== 'acknowledged' || envelope.state.launching?.id === journal.id)
        throw new Error('E_CANCEL_SHARED_PROOF');
      const boot = await this.boot().getState();
      await this.boot().ackPolicyCancellation(
        boot.bootId,
        input.scopeKey,
        journal.releaseId,
        journal.id,
        journal.generation,
        journal.bootId
      );
    } finally {
      await files.releaseModuleLock(lock);
    }
  }
  /** A JS request can only ask to consume an existing compiled native proof.
   * Boot's final authority is shared by every old/new healthy entrypoint. */
  prepareHealth(input: ExecuteInput): Promise<void> {
    this.guard();
    if (!this.active || releaseCanonical(this.active) !== releaseCanonical(input))
      return Promise.reject(new Error('E_RELEASE_OWNER'));
    if (this.healthCommitFlight) return this.healthCommitFlight;
    const work = this.prepareHealthWork(input);
    this.healthCommitFlight = work;
    const tracked = work.then(() => {});
    this.executionFlights.add(tracked);
    void tracked.finally(() => this.executionFlights.delete(tracked)).catch(() => {});
    return work;
  }
  private async prepareHealthWork(input: ExecuteInput): Promise<void> {
    this.guard();
    const captured = JSON.parse(releaseCanonical(input)) as ExecuteInput;
    if (!this.active || releaseCanonical(this.active) !== releaseCanonical(captured))
      throw new Error('E_RELEASE_OWNER');
    await HarmonyReleaseRealm.waitNativeDrawn(this.ctx.rnInstance);
    this.guard();
    const combo = await this.authority(captured);
    this.assertExecutionPlan(captured, combo);
    if (
      !this.loadedCombo ||
      releaseCanonical(this.loadedCombo) !== releaseCanonical(combo) ||
      HarmonyReleaseRealm.nativeRenderPhase(this.ctx.rnInstance) !== 'render-drawn'
    )
      throw new Error('E_NATIVE_HEALTH_RENDER');
    const boot = await this.boot().getState();
    this.assertExecutionPlan(captured, combo);
    const nativeInput: NativeReleaseHealthInput = {
      bootId: boot.bootId,
      scopeKey: captured.scopeKey,
      releaseId: captured.ticket.releaseId,
      launchId: captured.ticket.id,
      generation: captured.ticket.generation
    };
    // Observe native resources/window BEFORE taking Boot's queue/OS lock: resource
    // producers themselves consult Boot. Only final proof consumption is locked.
    await HarmonyNativeReleaseHealth.waitAndStage(nativeInput);
    this.assertExecutionPlan(captured, combo);
    const policy = await this.nativePolicy();
    this.assertExecutionPlan(captured, combo);
    await policy.withNativeCheckpoint(
      captured.ticket.moduleIds,
      async (assert: () => void): Promise<void> => {
        this.nativePolicyCheckpoint = assert;
        try {
          await this.boot().prepareReleaseHealth(
            boot.bootId,
            captured.ticket.releaseId,
            captured.ticket.id,
            captured.ticket.generation,
            captured.scopeKey
          );
        } finally {
          this.nativePolicyCheckpoint = undefined;
        }
      }
    );
    this.outcome = 'healthy';
  }
  private healthIdentity(proof: HealthCommit): string {
    if (!proof || !['pending', 'acknowledged'].includes(proof.status))
      throw new Error('E_HEALTH_PROOF');
    const identity: HealthIdentity = {
      kind: proof.kind,
      scopeKey: proof.scopeKey,
      releaseId: proof.releaseId,
      id: proof.id,
      generation: proof.generation,
      bootId: proof.bootId
    };
    return releaseCanonical(identity);
  }
  async readHealth(input: ScopeInput): Promise<HealthCommit | null> {
    this.outcomeOwner();
    const config = this.config();
    if (!input || (await this.security().sha256(releaseCanonical(config.scope))) !== input.scopeKey)
      throw new Error('E_RELEASE_SCOPE');
    this.outcomeOwner();
    const boot = await this.boot().getState();
    this.outcomeOwner();
    return this.boot().getReleaseHealth(boot.bootId, input.scopeKey);
  }
  async ackHealth(input: AckHealthInput): Promise<void> {
    this.outcomeOwner();
    if (!input || !/^[a-f0-9]{64}$/.test(input.scopeKey)) throw new Error('E_HEALTH_PROOF');
    const files = this.files(),
      lock = await files.acquireModuleLock('rc-' + input.scopeKey.slice(0, 60), 30000);
    try {
      const journal = await this.readHealth({ scopeKey: input.scopeKey });
      this.outcomeOwner();
      if (
        !journal ||
        !input.proof ||
        this.healthIdentity(journal) !== this.healthIdentity(input.proof)
      )
        throw new Error('E_HEALTH_PROOF');
      const envelope = await this.readEnvelope(input.scopeKey, true, true),
        state = envelope.state;
      const marker = state.healthCommit as HealthCommit | null;
      const outbox = state.healthOutbox;
      if (
        !marker ||
        this.healthIdentity(marker) !== this.healthIdentity(journal) ||
        state.launching !== null ||
        state.current !== journal.releaseId ||
        !outbox ||
        outbox.scopeKey !== input.scopeKey ||
        releaseCanonical(outbox.scope) !== releaseCanonical(this.config().scope)
      )
        throw new Error('E_HEALTH_SHARED_PROOF');
      const events = outbox.events.filter((event) => event.launchId === journal.id);
      if (
        events.length !== 1 ||
        events[0].releaseId !== journal.releaseId ||
        events[0].generation !== journal.generation ||
        events[0].platform !== 'harmony' ||
        events[0].bootId !== journal.bootId ||
        events[0].status !== 'awaiting-native'
      )
        throw new Error('E_HEALTH_OUTBOX_PROOF');
      const boot = await this.boot().getState();
      this.outcomeOwner();
      // Boot performs its own private, one-shot final native/shared check after
      // its final sealing await; this checked JS-visible marker is not authority.
      const markerPath = 'pointers/release-combos/' + input.scopeKey + '.json';
      const raw = await files.readText(markerPath);
      this.outcomeOwner();
      if (!raw || releaseCanonical(JSON.parse(raw) as Object) !== releaseCanonical(envelope))
        throw new Error('E_HEALTH_SHARED_CHANGED');
      HarmonyNativeReleaseHealth.stageAcknowledgement(
        journal,
        files.target(markerPath),
        raw,
        (): void => this.outcomeOwner()
      );
      await this.boot().ackReleaseHealth(
        boot.bootId,
        input.scopeKey,
        journal.releaseId,
        journal.id,
        journal.generation,
        journal.bootId
      );
    } finally {
      await files.releaseModuleLock(lock);
    }
  }
  private outcomeOwner(): void {
    if (this.claim) this.owner(true);
    else this.guard();
  }
  async readFailure(input: ScopeInput): Promise<FailureCommit | null> {
    this.outcomeOwner();
    const config = this.config();
    if (!input || (await this.security().sha256(releaseCanonical(config.scope))) !== input.scopeKey)
      throw new Error('E_RELEASE_SCOPE');
    const boot = await this.boot().getState();
    this.outcomeOwner();
    return BootCoordinator.getReleaseFailure(boot.bootId, input.scopeKey);
  }
  async prepareFailure(input: ExecuteInput): Promise<void> {
    this.outcomeOwner();
    validateReleaseTicket(input.ticket);
    const proof = await this.readFailure({ scopeKey: input.scopeKey });
    this.outcomeOwner();
    if (
      !proof ||
      proof.kind !== 'failed' ||
      proof.releaseId !== input.ticket.releaseId ||
      proof.id !== input.ticket.id ||
      proof.generation !== input.ticket.generation
    )
      throw new Error('E_NATIVE_FAILURE_PROOF');
  }
  async ackFailure(input: AckHealthInput): Promise<void> {
    this.outcomeOwner();
    if (!input || !/^[a-f0-9]{64}$/.test(input.scopeKey)) throw new Error('E_NATIVE_FAILURE_PROOF');
    const files = this.files(),
      lock = await files.acquireModuleLock('rc-' + input.scopeKey.slice(0, 60), 30000);
    try {
      const journal = await this.readFailure({ scopeKey: input.scopeKey });
      this.outcomeOwner();
      if (
        !journal ||
        journal.kind !== 'failed' ||
        !input.proof ||
        this.healthIdentity(journal) !== this.healthIdentity(input.proof)
      )
        throw new Error('E_NATIVE_FAILURE_PROOF');
      const envelope = await this.readEnvelope(input.scopeKey, true, true),
        state = envelope.state,
        marker = state.failureCommit as FailureCommit | null,
        outbox = state.healthOutbox;
      if (
        !marker ||
        this.healthIdentity(marker) !== this.healthIdentity(journal) ||
        state.launching !== null ||
        !outbox ||
        outbox.scopeKey !== input.scopeKey ||
        releaseCanonical(outbox.scope) !== releaseCanonical(this.config().scope)
      )
        throw new Error('E_FAILURE_SHARED_PROOF');
      const events = outbox.events.filter((event) => event.launchId === journal.id);
      if (
        events.length !== 1 ||
        events[0].outcome !== 'failed' ||
        events[0].releaseId !== journal.releaseId ||
        events[0].generation !== journal.generation ||
        events[0].platform !== 'harmony' ||
        events[0].bootId !== journal.bootId ||
        events[0].status !== 'awaiting-native'
      )
        throw new Error('E_FAILURE_OUTBOX_PROOF');
      const markerPath = 'pointers/release-combos/' + input.scopeKey + '.json',
        raw = await files.readText(markerPath);
      this.outcomeOwner();
      if (!raw || releaseCanonical(JSON.parse(raw) as Object) !== releaseCanonical(envelope))
        throw new Error('E_FAILURE_SHARED_CHANGED');
      HarmonyNativeReleaseHealth.stageAcknowledgement(
        journal,
        files.target(markerPath),
        raw,
        (): void => this.outcomeOwner()
      );
      const boot = await this.boot().getState();
      this.outcomeOwner();
      await BootCoordinator.ackReleaseFailure(
        boot.bootId,
        input.scopeKey,
        journal.releaseId,
        journal.id,
        journal.generation,
        journal.bootId
      );
    } finally {
      await files.releaseModuleLock(lock);
    }
  }
  async finishAttempt(input: FinishInput): Promise<void> {
    this.owner(true);
    if (!input || !['cancel', 'failed'].includes(input.outcome))
      throw new Error('E_RELEASE_OUTCOME');
    this.draining = true;
    this.executionPlan?.revoke();
    HarmonyReleaseRealm.revoke(this.ctx.rnInstance);
    await this.drain();
    const captured: ExecuteInput = { ticket: input.ticket, scopeKey: input.scopeKey };
    if (this.selected && releaseCanonical(this.selected) !== releaseCanonical(captured))
      throw new Error('E_RELEASE_OWNER');
    this.selected = JSON.parse(JSON.stringify(captured)) as ExecuteInput;
    const files = this.files(),
      lock = await files.acquireModuleLock('rc-' + input.scopeKey.slice(0, 60), 30000);
    try {
      await this.authority(captured, false, true);
      const boot = await this.boot().getState();
      // Cancellation before the first remote still uses a real native scoped
      // journal. No JS-authored cancellation proof or clearing of native files.
      if (!this.nativeBegan) {
        await this.boot().beginReleaseScoped(
          boot.bootId,
          input.ticket.releaseId,
          input.ticket.id,
          input.ticket.generation,
          input.scopeKey
        );
        this.nativeBegan = true;
      }
      if (input.outcome === 'cancel') {
        await this.boot().cancelRelease(
          boot.bootId,
          input.ticket.releaseId,
          input.ticket.id,
          input.ticket.generation
        );
        const journal = await this.readCancellation({ scopeKey: input.scopeKey });
        if (
          !journal ||
          journal.releaseId !== input.ticket.releaseId ||
          journal.id !== input.ticket.id ||
          journal.generation !== input.ticket.generation ||
          journal.bootId !== boot.bootId
        )
          throw new Error('E_CANCEL_PROOF');
      } else
        await this.boot().markRelease(
          boot.bootId,
          input.ticket.releaseId,
          input.ticket.id,
          input.ticket.generation,
          false
        );
      this.outcome = input.outcome;
    } finally {
      await files.releaseModuleLock(lock);
    }
  }
  async revoke(input: RetireInput): Promise<RetireReceipt> {
    if (this.disposed) throw new Error('E_RELEASE_RETIRED');
    this.config();
    if (!input || (this.active && input.ticketId !== this.active.ticket.id))
      throw new Error('E_RELEASE_OWNER');
    this.draining = true;
    this.executionPlan?.revoke();
    HarmonyReleaseRealm.revoke(this.ctx.rnInstance);
    return { phase: 'revoked' };
  }
  async retire(input: RetireInput): Promise<RetireReceipt> {
    if (this.disposed) throw new Error('E_RELEASE_RETIRED');
    this.config();
    if (
      !input ||
      !['exit', 'failure', 'policy'].includes(input.reason) ||
      (this.active && input.ticketId !== this.active.ticket.id)
    )
      throw new Error('E_RELEASE_OWNER');
    this.draining = true;
    this.executionPlan?.revoke();
    HarmonyReleaseRealm.revoke(this.ctx.rnInstance);
    if (this.executionFlights.size > 0 || this.resourceFlights.size > 0)
      throw new Error('E_PHYSICAL_FLIGHT_PENDING');
    let recovery = false;
    try {
      if (this.selected) {
        if (input.ticketId !== this.selected.ticket.id || !this.outcome)
          throw new Error('E_RELEASE_UNSETTLED');
        const files = this.files(),
          lock = await files.acquireModuleLock('rc-' + this.selected.scopeKey.slice(0, 60), 30000);
        try {
          const envelope = await this.readEnvelope(this.selected.scopeKey, true);
          if (
            envelope.state.launching !== null ||
            envelope.state.policyCancellation ||
            envelope.state.records[this.selected.ticket.releaseId]?.generation !==
              this.selected.ticket.generation
          )
            throw new Error('E_RELEASE_UNSETTLED');
          if (this.outcome === 'healthy') {
            const journal = await this.boot().getReleaseHealth(
              this.claim!.bootId,
              this.selected.scopeKey
            );
            if (
              envelope.state.healthCommit ||
              !journal ||
              journal.status !== 'acknowledged' ||
              journal.id !== this.selected.ticket.id ||
              envelope.state.current !== journal.releaseId
            )
              throw new Error('E_HEALTH_UNSETTLED');
          }
          if (this.outcome === 'failed') {
            const boot = await this.boot().getState();
            const journal = await BootCoordinator.getReleaseFailure(
              boot.bootId,
              this.selected.scopeKey
            );
            if (
              envelope.state.failureCommit ||
              !journal ||
              journal.status !== 'acknowledged' ||
              journal.id !== this.selected.ticket.id
            )
              throw new Error('E_FAILURE_UNSETTLED');
          }
          if (this.outcome === 'cancel') {
            const journal = await this.readCancellation({ scopeKey: this.selected.scopeKey });
            if (
              !journal ||
              journal.status !== 'acknowledged' ||
              journal.id !== this.selected.ticket.id ||
              journal.releaseId !== this.selected.ticket.releaseId ||
              journal.generation !== this.selected.ticket.generation
            )
              throw new Error('E_CANCEL_UNSETTLED');
          }
        } finally {
          await files.releaseModuleLock(lock);
        }
      } else if (input.ticketId !== 'claim-pending') throw new Error('E_RELEASE_UNSETTLED');
    } catch (error) {
      recovery = true;
    }
    HarmonyReleaseRealm.retire(this.ctx.rnInstance, recovery);
    return { phase: recovery ? 'recovery-required' : 'retiring' };
  }
  private async drain(): Promise<void> {
    this.executionPlan?.revoke();
    this.draining = true;
    if (this.active)
      for (const moduleId of this.active.ticket.moduleIds) {
        await this.ctx.rnInstance
          .getTurboModule<FoundationNetwork>('FoundationNetwork')
          .cancelScope({ moduleId: moduleId, sessionId: this.active.ticket.realmId });
        await this.ctx.rnInstance
          .getTurboModule<FoundationImage>('FoundationImage')
          .cancelScope({ moduleId: moduleId, sessionId: this.active.ticket.realmId });
      }
    while (this.executionFlights.size || this.resourceFlights.size)
      await Promise.all(Array.from(this.executionFlights).concat(Array.from(this.resourceFlights)));
  }
  private nativePolicy(): Promise<HarmonyReleaseAdmission> {
    if (!this.policy)
      this.policy = (async (): Promise<HarmonyReleaseAdmission> => {
        const config = JSON.parse(
          this.raw('harmony-release-control-config.json')
        ) as ReleaseControlConfig;
        const host = JSON.parse(this.raw('harmony-release-config.json')) as ReleaseConfig;
        const app = await this.ctx.rnInstance
          .getTurboModule<FoundationAppInfo>('FoundationAppInfo')
          .getInfo({ protocolVersion: 1 });
        if (
          config.scope.appId !== app.appId ||
          config.scope.appId !== host.scope.appId ||
          config.scope.environment !== host.scope.environment ||
          config.scope.channel !== host.scope.channel
        )
          throw new Error('E_POLICY_SCOPE');
        const policyCrypto: NativePolicyCrypto = new FoundationPolicyCrypto(this.security());
        return HarmonyReleaseAdmission.create(
          config,
          host.host.runtimeId,
          this.ctx.uiAbilityContext.filesDir,
          app.appId,
          app.installationId,
          policyCrypto
        );
      })();
    return this.policy;
  }
  private async renderLease(input: ExecuteInput): Promise<NativeRenderLease> {
    this.guard();
    const policy = await this.nativePolicy();
    this.guard();
    const lease = await policy.nativeRenderLease(input.ticket.moduleIds);
    this.guard();
    const boot = await this.boot().getState();
    this.guard();
    if (
      !this.claim ||
      boot.bootId !== this.claim.bootId ||
      boot.recoveryRequired ||
      boot.blockedReleaseIds.includes(input.ticket.releaseId)
    ) {
      this.executionPlan?.revoke();
      throw new Error('E_STALE_BOOT');
    }
    HarmonyReleaseRealm.assert(this.ctx.rnInstance, input.ticket.realmId);
    const captured: NativeRenderLease = {
      scopeKey: input.scopeKey,
      policyEpoch: lease.policyEpoch,
      validUntilMillis: lease.validUntilMillis,
      sampledAtMillis: lease.sampledAtMillis,
      clockDomain: lease.clockDomain,
      mode: 'formal'
    };
    return this.executionPlan ? this.executionPlan.lease(captured) : captured;
  }
  /** Signed candidate ingress only. Native pinned keys/scope/floor and expiry
   * remain authoritative; this never accepts a ready/healthy caller flag. */
  async acceptPolicy(input: Object): Promise<RetireReceipt> {
    this.guard();
    if (this.claim || this.executionFlights.size) throw new Error('E_RELEASE_BUSY');
    const raw = releaseCanonical(input);
    if (new util.TextEncoder().encodeInto(raw).length > 131072) throw new Error('E_POLICY_SCHEMA');
    const captured = JSON.parse(raw) as Object;
    const work = this.acceptPolicyPhysical(captured),
      drain = work.then(
        () => {},
        () => {}
      );
    this.executionFlights.add(drain);
    void drain.finally(() => this.executionFlights.delete(drain));
    return work;
  }
  private async acceptPolicyPhysical(input: Object): Promise<RetireReceipt> {
    const policy = await this.nativePolicy();
    this.guard();
    if (this.claim) throw new Error('E_RELEASE_BUSY');
    const snapshot = await policy.accept(input);
    this.guard();
    return { phase: snapshot.status };
  }
  async status(): Promise<RetireReceipt> {
    if (this.disposed) return { phase: 'destroyed' };
    const policy = await this.nativePolicy();
    const snapshot = policy.snapshot();
    return {
      phase: HARMONY_RELEASE_EXECUTION_READY ? snapshot.status : 'execution-blocked-h19-b-c'
    };
  }
  override __onDestroy__(): void {
    this.executionPlan?.revoke();
    this.disposed = true;
    this.draining = true;
    this.fonts.clear();
  }
}
