import type { createNativeBoot } from "@foundation/boot";
import type {
  ModulePolicyGate,
  MountLease,
  EntryPermit,
} from "@foundation/module-policy";
import type { NetworkTransport } from "@foundation/network";
import { canonicalJson } from "@foundation/module-runtime";
import type {
  ArtifactManifest,
  HostCompatibility,
  ModuleStorage,
  SignatureVerifier,
  SignedArtifact,
} from "@foundation/module-runtime";
import {
  validateHostModuleDeclarations,
  selectReleaseHostModules,
  assertReleaseHostArtifact,
  assertReleaseHostModuleSet,
} from "@foundation/module-runtime/host-declarations";
import type { HostModuleDeclarations } from "@foundation/module-runtime/host-declarations";
import { createPortableManifestValidator } from "@foundation/module-runtime/portable-validator";
import {
  ReleaseRuntime,
  createReleaseValidator,
  validateHealthReportAck,
} from "./index.ts";
import type {
  CacheIntegrity,
  CachedCombo,
  HealthCommitAuthority,
  PolicyCancellationAuthority,
  FailureCommitAuthority,
  LaunchTicket,
} from "./index.ts";
import { NativeComboStorage } from "./native-storage.ts";
import type { NativeComboFiles } from "./native-storage.ts";
import { createNativeReleaseInstaller } from "./native-installer.ts";
import type { ReleaseDownloaderFactory } from "./native-installer.ts";
import type { Scope } from "./validator.ts";

export type ReleaseHostLaunch = NonNullable<
  Awaited<ReturnType<ReleaseRuntime["beginLaunch"]>>
>;
export type ReleaseHostConfiguration = Readonly<{
  enabled: boolean;
  scope: Scope;
  origin: string;
  host: HostCompatibility;
  declarations: HostModuleDeclarations;
  expectedIdentities: Readonly<Record<string, string>>;
  /** Explicit internal development only; production remains HTTPS. */
  allowHttp?: boolean;
}>;
export type ReleaseHostAdmission = Readonly<{
  checkpoint(): void;
  subscribe(onInvalidated: () => void): () => void;
  signal?: AbortSignal;
}>;
export type ReleaseHostLocalRuntime<Component> = Readonly<{
  /** Bind only the verified beginLaunch artifact and its actual installed handle. */
  bind(manifest: ArtifactManifest, installedHandle: string): Promise<void>;
  load(
    specifier: string,
  ): Promise<{ default: Component; foundationModuleIdentity: string } | null>;
  dispose?(): void | Promise<void>;
}>;
export type ReleaseHostBoot = ReturnType<typeof createNativeBoot>;
export type ReleaseHostPorts<Component> = Readonly<{
  /** Exact installed binary protocol; V3 never selects any legacy transport. */
  protocolVersion: 2 | 3;
  /** Actual native capability, used only to permit internal observers/HTTP. */
  internalHost: boolean;
  admission: ReleaseHostAdmission;
  configuration: {
    scope(): Readonly<{
      appId: string;
      environment: string;
      channel: string;
      platform?: string;
      runtimeId?: string;
    }>;
    refresh(): Promise<unknown>;
    isModuleEnabled(moduleId: string): boolean;
    policy: ModulePolicyGate;
  };
  upgrade?: {
    canEnterModules(): boolean;
    subscribe(listener: () => void): () => void;
  };
  /** Dedicated owned transport: disposing must settle only this consumer's work. */
  network: NetworkTransport & { dispose(): Promise<void> };
  credentials(
    signal: AbortSignal,
  ): Promise<{ token: string; expiresAt: number }>;
  /** Actual installation identity; the controller creates no identities or credentials. */
  installationId: string;
  id(): string;
  digest(text: string): Promise<string>;
  integrity: CacheIntegrity;
  artifactVerifier: SignatureVerifier;
  releaseVerifier: SignatureVerifier;
  moduleStorage: ModuleStorage;
  comboFiles: NativeComboFiles;
  createDownloader: ReleaseDownloaderFactory;
  boot: ReleaseHostBoot;
  /** Native single-realm claim; invoked once by ReleaseRuntime, never probed a second time. */
  claimFreshRealm(): Promise<string>;
  failureCommit?: FailureCommitAuthority;
  /** Actual native file/script ports for this ticket. No Debug privilege or remote fallback. */
  forLaunch(
    launch: ReleaseHostLaunch,
    context: Readonly<{ signal: AbortSignal; checkpoint(): void }>,
  ):
    | ReleaseHostLocalRuntime<Component>
    | Promise<ReleaseHostLocalRuntime<Component>>;
}>;
/** Optional internal observation only. The host checks actual native internalHost
 * before injecting these; production neither imports nor supplies probe code. */
export type ReleaseHostObservers = Readonly<{
  wrapHealthAuthority?(authority: HealthCommitAuthority): HealthCommitAuthority;
  wrapCancellationAuthority?(
    authority: PolicyCancellationAuthority,
  ): PolicyCancellationAuthority;
  cancelImmediatelyAfterBegin?: boolean;
  afterNativeCancel?(ticket: LaunchTicket): Promise<void>;
  afterCancelled?(ticket: LaunchTicket): Promise<void>;
  afterHealthCommitted?(ticket: LaunchTicket): Promise<void>;
}>;
export type ReleaseHostView<Component> = Readonly<{
  moduleId: string;
  Component: Component;
  handleReady(identity: string): Promise<void>;
}>;
export type ReleaseHostSnapshot<Component> = Readonly<{
  status:
    | "idle"
    | "disabled"
    | "preparing"
    | "rendering"
    | "healthy"
    | "blocked"
    | "failed"
    | "disposed";
  message: string;
  views: readonly ReleaseHostView<Component>[];
  lease?: MountLease | undefined;
  restartRequired: boolean;
  recoveryRequired: boolean;
}>;
export type ReleaseHostController<Component> = Readonly<{
  start(): Promise<void>;
  snapshot(): ReleaseHostSnapshot<Component>;
  subscribe(
    listener: (snapshot: ReleaseHostSnapshot<Component>) => void,
  ): () => void;
  fail(error?: unknown): Promise<void>;
  canRender(): boolean;
  /** Abort, cancel the exact original ticket if unconsumed, and await physical work. */
  dispose(): Promise<void>;
}>;
export type ReleaseHostControllerOptions<Component> = Readonly<{
  configuration: ReleaseHostConfiguration;
  ports: ReleaseHostPorts<Component>;
  observers?: ReleaseHostObservers;
  healthTimeoutMs?: number;
  reportTimeoutMs?: number;
  reportRetryMs?: number;
}>;

/** Orchestration only: signed decisions, installation transactions and durable
 * native outcome journals remain implemented by the existing SDKs. */
export function createReleaseHostController<Component>(
  options: ReleaseHostControllerOptions<Component>,
): ReleaseHostController<Component> {
  const config: ReleaseHostConfiguration = JSON.parse(
    JSON.stringify(options.configuration),
  );
  const ports = options.ports;
  const observers = options.observers;
  if (
    ![2, 3].includes(ports.protocolVersion) ||
    typeof ports.internalHost !== "boolean"
  )
    throw Error("release-native-protocol-unavailable");
  if (observers && !ports.internalHost)
    throw Error("release-observers-not-internal");
  if (ports.protocolVersion === 3 && !ports.failureCommit)
    throw Error("release-native-failure-authority-unavailable");
  const origin = new URL(config.origin);
  if (
    origin.origin !== config.origin ||
    origin.username ||
    origin.password ||
    (!["https:"].includes(origin.protocol) &&
      !(config.allowHttp && ports.internalHost && origin.protocol === "http:"))
  )
    throw Error("release-origin-rejected");
  const scope = config.scope;
  if (
    !scope ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(scope.appId) ||
    !["development", "staging", "production"].includes(scope.environment) ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(scope.channel)
  )
    throw Error("release-scope-rejected");
  const declarations = validateHostModuleDeclarations(config.declarations);
  const selected = selectReleaseHostModules(
    declarations,
    config.expectedIdentities,
  );
  const expectedIds = [...selected.moduleIds];
  for (const name of [
    "credentials",
    "id",
    "digest",
    "createDownloader",
    "claimFreshRealm",
    "forLaunch",
  ] as const)
    if (typeof ports[name] !== "function")
      throw Error("release-native-port-unavailable");
  if (
    typeof ports.network !== "function" ||
    typeof ports.network.dispose !== "function"
  )
    throw Error("release-owned-transport-unavailable");
  const milliseconds = (value: number | undefined, fallback: number) => {
    const n = value ?? fallback;
    if (!Number.isSafeInteger(n) || n < 1 || n > 60_000)
      throw Error("release-invalid-budget");
    return n;
  };
  const healthMs = milliseconds(options.healthTimeoutMs, 15_000);
  const reportMs = milliseconds(options.reportTimeoutMs, 8_000);
  const retryMs = milliseconds(options.reportRetryMs, 30_000);
  const gate = ports.configuration.policy;
  const abort = new AbortController();
  const listeners = new Set<
    (snapshot: ReleaseHostSnapshot<Component>) => void
  >();
  const pending = new Set<Promise<unknown>>();
  let state: ReleaseHostSnapshot<Component> = Object.freeze({
    status: "idle",
    message: "idle",
    views: Object.freeze([]),
    restartRequired: false,
    recoveryRequired: false,
  });
  let started: Promise<void> | undefined;
  let disposal: Promise<void> | undefined;
  let closing = false,
    revoked = false,
    disposed = false,
    reserving = false,
    policyArmed = false;
  let runtime: ReleaseRuntime | undefined;
  let nativeCancellationAuthority: PolicyCancellationAuthority | undefined;
  let originBootId: string | undefined;
  let installer: ReturnType<typeof createNativeReleaseInstaller> | undefined;
  let localRuntime: ReleaseHostLocalRuntime<Component> | undefined;
  let launch: ReleaseHostLaunch | undefined;
  let nativeBeginConfirmed = false;
  let nativeBeginFlight: Promise<unknown> | undefined;
  let realmClaimAttempted = false;
  let permit: EntryPermit | undefined;
  let lease: MountLease | undefined;
  let outcome: "healthy" | "failed" | "cancelled" | undefined;
  let closeReason: string | undefined;
  let outcomeFlight: Promise<void> | undefined;
  let reportFlight:
    | Promise<Awaited<ReturnType<ReleaseRuntime["flushHealthReports"]>>>
    | undefined;
  let healthTimer: ReturnType<typeof setTimeout> | undefined;
  let reportTimer: ReturnType<typeof setTimeout> | undefined;
  let deadline = 0,
    monotonicDeadline = 0;
  const monotonic = () => globalThis.performance?.now() ?? Date.now();
  const detach: (() => void)[] = [];
  const ready = new Set<string>();
  let phase = 0,
    failureLogged = false;
  function diagnostic(error: unknown) {
    if (failureLogged) return;
    failureLogged = true;
    let cause = "unknown";
    try {
      const code =
        error && Object.getOwnPropertyDescriptor(error, "code")?.value;
      if (
        typeof code === "string" &&
        [
          "timeout",
          "cancelled",
          "disposed",
          "invalid-permit",
          "entry-work-in-progress",
          "work-limit",
          "entry-work-failed",
          "policy-disabled",
          "policy-unavailable",
          "scope-mismatch",
          "policy-regression",
          "native-unavailable",
          "invalid-native-state",
          "stale-boot",
        ].includes(code)
      )
        cause = code;
      // Fixed phase and finite codes only. Never inspect arbitrary messages or payloads.
      console.warn(
        `[foundation-release] failure phase=${phase} cause=${cause}`,
      );
    } catch {
      /* Diagnostics cannot change transaction handling. */
    }
  }
  function track<T>(work: Promise<T>): Promise<T> {
    pending.add(work);
    void work.then(
      () => pending.delete(work),
      () => pending.delete(work),
    );
    return work;
  }
  function publish(next: Partial<ReleaseHostSnapshot<Component>>) {
    state = Object.freeze({ ...state, ...next });
    for (const listener of [...listeners]) {
      try {
        listener(state);
      } catch {
        /* Renderer failure cannot forge a native transaction outcome. */
      }
    }
  }
  function emptyViews() {
    return Object.freeze([]) as readonly ReleaseHostView<Component>[];
  }
  function clearHealthTimer() {
    if (healthTimer !== undefined) clearTimeout(healthTimer);
    healthTimer = undefined;
  }
  function clearReportTimer() {
    if (reportTimer !== undefined) clearTimeout(reportTimer);
    reportTimer = undefined;
  }
  function check() {
    if (closing || revoked || abort.signal.aborted)
      throw Error("release-consumer-cancelled");
    ports.admission.checkpoint();
    if (
      policyArmed &&
      expectedIds.some((id) => !ports.configuration.isModuleEnabled(id))
    )
      throw Error("release-policy-disabled");
    if (ports.upgrade && !ports.upgrade.canEnterModules())
      throw Error("host-upgrade-required");
  }
  function configurationScope() {
    const actual = ports.configuration.scope();
    if (
      actual.appId !== scope.appId ||
      actual.environment !== scope.environment ||
      actual.channel !== scope.channel ||
      (actual.platform !== undefined &&
        actual.platform !== config.host.platform) ||
      (actual.runtimeId !== undefined &&
        actual.runtimeId !== config.host.runtimeId)
    )
      throw Error("release-policy-scope-mismatch");
  }
  function denied(): boolean {
    try {
      check();
      configurationScope();
      const value = gate.snapshot();
      return (
        value.closed ||
        value.reason === "scope-mismatch" ||
        value.reason === "policy-regression" ||
        expectedIds.some((id) => value.disabledModules.includes(id))
      );
    } catch {
      return true;
    }
  }
  function canRender(): boolean {
    if (
      !lease ||
      !state.views.length ||
      state.status === "failed" ||
      state.status === "disposed"
    )
      return false;
    try {
      check();
      const renderable = gate.canRender(lease);
      const phase = gate.leaseSnapshot(lease).phase;
      return renderable && (phase === "reserved" || phase === "running");
    } catch {
      return false;
    }
  }
  function expired() {
    return Date.now() >= deadline || monotonic() >= monotonicDeadline;
  }
  async function json(
    url: string,
    method: string,
    body: unknown,
    token: string,
    signal: AbortSignal,
    exactStatus?: number,
  ): Promise<unknown> {
    check();
    const response = await track(
      ports.network(
        {
          requestId: ports.id(),
          url,
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            ...(body === undefined
              ? {}
              : { "Content-Type": "application/json" }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
        signal,
      ),
    );
    check();
    if (
      response.status < 200 ||
      response.status >= 300 ||
      (exactStatus !== undefined && response.status !== exactStatus)
    )
      throw Error("release-request-rejected");
    // Count without allocating an extra response buffer or requiring a browser
    // TextEncoder global in the host's Hermes runtime.
    let size = 0;
    for (const char of response.bodyText) {
      const point = char.codePointAt(0)!;
      if (point >= 0xd800 && point <= 0xdfff)
        throw Error("release-response-unicode");
      size += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
      if (size > 1_048_576) throw Error("release-response-too-large");
    }
    return JSON.parse(response.bodyText);
  }
  async function credential(signal: AbortSignal) {
    check();
    const value = await track(ports.credentials(signal));
    check();
    if (
      !value ||
      !/^[\w-]{32,256}$/.test(value.token) ||
      !Number.isSafeInteger(value.expiresAt) ||
      value.expiresAt <= Date.now()
    )
      throw Error("release-credential-rejected");
    return value.token;
  }
  function scheduleReports() {
    if (closing || revoked || abort.signal.aborted || reportTimer !== undefined)
      return;
    reportTimer = setTimeout(() => {
      reportTimer = undefined;
      void flushReports().then((result) => {
        if (result.pending || result.deferred) scheduleReports();
      }, scheduleReports);
    }, retryMs);
  }
  function flushReports() {
    if (!runtime) return Promise.reject(Error("release-runtime-not-started"));
    if (reportFlight) return reportFlight;
    const reportAbort = new AbortController();
    const stopped = () => reportAbort.abort();
    abort.signal.addEventListener("abort", stopped, { once: true });
    if (abort.signal.aborted) stopped();
    const timer = setTimeout(stopped, reportMs);
    reportingSignal = reportAbort.signal;
    const work = runtime.flushHealthReports().finally(() => {
      clearTimeout(timer);
      abort.signal.removeEventListener("abort", stopped);
      if (reportFlight === work) reportFlight = undefined;
    });
    reportFlight = work;
    return track(work);
  }
  let reportingSignal = abort.signal;
  function settleRevokedConsumer() {
    if (!closing) void dispose().catch(() => {});
  }
  function stop(message: string): Promise<void> {
    if (message !== "release-disposing") closeReason ??= message;
    revoked = true;
    abort.abort();
    clearHealthTimer();
    clearReportTimer();
    if (outcomeFlight) {
      publish({
        status: "blocked",
        message,
        views: emptyViews(),
        restartRequired: Boolean(launch) || realmClaimAttempted,
      });
      settleRevokedConsumer();
      return outcomeFlight;
    }
    if (!launch || !runtime) {
      publish({
        status: "blocked",
        message,
        views: emptyViews(),
        restartRequired: Boolean(launch) || realmClaimAttempted,
      });
      settleRevokedConsumer();
      return Promise.resolve();
    }
    const ticket = launch.ticket;
    outcome = "cancelled";
    const work = (async () => {
      // A late/unknown native begin still uses this exact ticket, never a new id.
      await nativeBeginFlight?.catch(() => {});
      await ports.boot.cancelRelease(ticket);
      const nativeProof = await nativeCancellationAuthority?.read();
      if (
        !nativeProof ||
        nativeProof.id !== ticket.id ||
        nativeProof.releaseId !== ticket.releaseId ||
        nativeProof.generation !== ticket.generation ||
        nativeProof.bootId !== originBootId
      )
        throw Error("release-native-cancellation-unconfirmed");
      await observers?.afterNativeCancel?.(ticket);
      await runtime!.cancelLaunch(ticket);
      await observers?.afterCancelled?.(ticket);
      publish({ message: "release-cancelled-reload-required" });
    })().catch((error: unknown) => {
      diagnostic(error);
      publish({
        message: "release-cancellation-recovery-required",
        recoveryRequired: true,
      });
      throw error;
    });
    outcomeFlight = track(work);
    publish({
      status: "blocked",
      message,
      views: emptyViews(),
      restartRequired: true,
    });
    settleRevokedConsumer();
    return work;
  }
  function fail(error?: unknown): Promise<void> {
    diagnostic(error);
    if (disposed) return disposal ?? Promise.resolve();
    if (denied()) return stop("release-policy-stopped");
    if (outcomeFlight) {
      return stop("release-reload-required");
    }
    if (!launch || !runtime) {
      return stop("release-not-launched");
    }
    if (!nativeBeginConfirmed)
      return stop("release-native-begin-recovery-required");
    outcome = "failed";
    closeReason ??= "release-failed-reload-required";
    clearHealthTimer();
    const ticket = launch.ticket;
    const work = (async () => {
      await runtime!.markFailed(ticket);
      // Protocol 2 without a native failure journal retains its explicit legacy
      // accounting path. Protocol 3 cannot be constructed without that authority.
      if (!ports.failureCommit) await ports.boot.markRelease(ticket, false);
      publish({ status: "failed", message: "release-failed-reload-required" });
      try {
        const result = await flushReports();
        if (result.pending || result.deferred) scheduleReports();
      } catch {
        scheduleReports();
      }
    })().catch((error: unknown) => {
      diagnostic(error);
      publish({
        status: "blocked",
        message: "release-failure-recovery-required",
        recoveryRequired: true,
      });
      throw error;
    });
    outcomeFlight = track(work);
    publish({
      status: "failed",
      message: "release-failing",
      views: emptyViews(),
      restartRequired: true,
    });
    abort.abort();
    settleRevokedConsumer();
    return work;
  }
  async function onReady(moduleId: string, identity: string): Promise<void> {
    if (outcomeFlight) return outcomeFlight;
    if (closing || revoked || disposed || !launch || !lease) return;
    if (identity !== selected.identities[moduleId]) return;
    if (!canRender() || denied()) return stop("release-policy-stopped");
    if (expired()) return fail(Error("module-health-timeout"));
    ready.add(moduleId);
    if (ready.size !== expectedIds.length) return;
    try {
      gate.confirmMounted(lease);
    } catch {
      return stop("release-mount-revoked");
    }
    if (!canRender() || denied()) return stop("release-policy-stopped");
    outcome = "healthy";
    clearHealthTimer();
    const ticket = launch.ticket;
    const work = (async () => {
      await runtime!.markHealthy(ticket, [...ready]);
      await observers?.afterHealthCommitted?.(ticket);
      if (!closing && !revoked)
        publish({ status: "healthy", message: "release-healthy" });
      try {
        const result = await flushReports();
        if (result.pending || result.deferred) scheduleReports();
      } catch {
        scheduleReports();
      }
    })().catch((error: unknown) => {
      diagnostic(error);
      revoked = true;
      abort.abort();
      clearReportTimer();
      publish({
        status: "blocked",
        message: "release-health-recovery-required",
        recoveryRequired: true,
        restartRequired: true,
        views: emptyViews(),
      });
      settleRevokedConsumer();
      throw error;
    });
    outcomeFlight = track(work);
    return work;
  }
  async function run(): Promise<void> {
    if (!config.enabled) {
      publish({ status: "disabled", message: "disabled" });
      return;
    }
    check();
    configurationScope();
    publish({ status: "preparing", message: "release-preparing" });
    const invalidated = () => {
      void stop("release-identity-stopped").catch(() => {});
    };
    detach.push(ports.admission.subscribe(invalidated));
    if (ports.admission.signal) {
      ports.admission.signal.addEventListener("abort", invalidated, {
        once: true,
      });
      detach.push(() =>
        ports.admission.signal?.removeEventListener("abort", invalidated),
      );
      if (ports.admission.signal.aborted) invalidated();
    }
    if (ports.upgrade)
      detach.push(
        ports.upgrade.subscribe(() => {
          if (!ports.upgrade!.canEnterModules()) invalidated();
        }),
      );
    check();
    try {
      await track(ports.configuration.refresh());
    } catch {
      /* Signed cached policy is checked below. */
    }
    check();
    configurationScope();
    if (expectedIds.some((id) => !ports.configuration.isModuleEnabled(id)))
      throw Error("release-policy-disabled");
    policyArmed = true;
    let policyCallback = false;
    detach.push(
      gate.subscribe(() => {
        if (reserving || policyCallback || closing || revoked) return;
        policyCallback = true;
        try {
          if (denied()) void stop("release-policy-stopped").catch(() => {});
        } finally {
          policyCallback = false;
        }
      }),
    );
    if (denied()) throw Error("release-policy-disabled");
    const bootState = await track(ports.boot.attach());
    originBootId = bootState.bootId;
    check();
    if (bootState.recoveryRequired) throw Error("native-recovery-required");
    const scopeKey = await track(ports.digest(canonicalJson(scope)));
    check();
    let healthAuthority = ports.boot.healthAuthority(scopeKey);
    nativeCancellationAuthority = ports.boot.policyAuthority(scopeKey);
    let cancellationAuthority = nativeCancellationAuthority;
    healthAuthority =
      observers?.wrapHealthAuthority?.(healthAuthority) ?? healthAuthority;
    cancellationAuthority =
      observers?.wrapCancellationAuthority?.(cancellationAuthority) ??
      cancellationAuthority;
    const validate = createPortableManifestValidator(ports.digest);
    const makeValidator = (host: HostCompatibility) =>
      createReleaseValidator({
        allowHttp: config.allowHttp === true && ports.internalHost,
        scope,
        host,
        trustedOrigins: [config.origin],
        artifactVerifier: ports.artifactVerifier,
        releaseVerifier: ports.releaseVerifier,
        digest: ports.digest,
        validateManifest: validate,
      });
    const validator = makeValidator(config.host);
    const comboStorage = await track(
      NativeComboStorage.create(ports.comboFiles, {
        scope,
        digest: ports.digest,
        integrity: ports.integrity,
      }),
    );
    check();
    let installerReleaseId: string | undefined;
    let installedArtifacts = new Set<string>();
    async function selectInstaller(combo: CachedCombo) {
      if (installerReleaseId === combo.releaseId && installer) return;
      // The complete graph is supplied by the cryptographically verified combo,
      // never guessed from a component's identity or remote loader exports.
      const next = createNativeReleaseInstaller({
        host: {
          ...config.host,
          modules: Object.fromEntries(
            combo.artifacts.map((artifact) => [
              artifact.manifest.moduleId,
              artifact.manifest.moduleVersion,
            ]),
          ),
        },
        storage: ports.moduleStorage,
        verifier: ports.artifactVerifier,
        validate,
        createDownloader: ports.createDownloader,
      });
      await installer?.dispose();
      installer = next;
      installerReleaseId = combo.releaseId;
      installedArtifacts = new Set(
        combo.artifacts.map((artifact) => artifact.manifest.artifactId),
      );
    }
    function currentInstaller(artifact: SignedArtifact) {
      if (!installer || !installedArtifacts.has(artifact.manifest.artifactId))
        throw Error("release-unverified-install-context");
      return installer;
    }
    function compiledCombo(combo: CachedCombo) {
      assertReleaseHostModuleSet(
        selected,
        combo.artifacts.map((artifact) => artifact.manifest.moduleId),
      );
      for (const artifact of combo.artifacts)
        assertReleaseHostArtifact(declarations, selected, artifact.manifest);
    }
    const historicalHealth = async (combo: CachedCombo) => {
      // Finishing an already accepted native fact is accounting, not execution.
      // Child cancellation must not prevent its journal ACK. The actual Host
      // admission/native file ports still reject an obsolete identity/realm.
      ports.admission.checkpoint();
      if (combo.platform !== config.host.platform)
        throw Error("release-history-platform");
      const previousHost = combo.spec.variants[config.host.platform]?.host;
      if (!previousHost || previousHost.runtimeId !== combo.runtimeId)
        throw Error("release-history-runtime");
      await makeValidator(previousHost).verifyCached(combo);
      const previous = createNativeReleaseInstaller({
        host: {
          ...previousHost,
          modules: Object.fromEntries(
            combo.artifacts.map((artifact) => [
              artifact.manifest.moduleId,
              artifact.manifest.moduleVersion,
            ]),
          ),
        },
        storage: ports.moduleStorage,
        verifier: ports.artifactVerifier,
        validate,
        createDownloader: ports.createDownloader,
      });
      try {
        for (const artifact of combo.artifacts)
          await previous.verifyInstalled(artifact);
      } finally {
        await previous.dispose();
      }
      ports.admission.checkpoint();
    };
    runtime = new ReleaseRuntime({
      validator: {
        ...validator,
        validate: async (input, minimumGeneration) => {
          const verified = await validator.validate(input, minimumGeneration);
          compiledCombo(verified.combo);
          await selectInstaller(verified.combo);
          return verified;
        },
        verifyCached: async (combo) => {
          const state = await ports.boot.attach();
          if (
            state.recoveryRequired ||
            state.blockedReleaseIds.includes(combo.releaseId)
          )
            throw Error("native-release-blocked");
          const verified = await validator.verifyCached(combo);
          compiledCombo(verified);
          await selectInstaller(verified);
          return verified;
        },
      },
      storage: comboStorage,
      integrity: ports.integrity,
      id: ports.id,
      healthCommit: healthAuthority,
      policyCancellation: cancellationAuthority,
      ...(ports.failureCommit ? { failureCommit: ports.failureCommit } : {}),
      verifyHistoricalHealth: historicalHealth,
      healthReporting: {
        scope,
        installationId: ports.installationId,
        send: async (report) => {
          if (
            report.installationId !== ports.installationId ||
            canonicalJson(report.scope) !== canonicalJson(scope)
          )
            throw Error("release-report-scope-mismatch");
          const token = await credential(reportingSignal);
          const ack = await json(
            `${config.origin}/v1/apps/${scope.appId}/environments/${scope.environment}/health`,
            "POST",
            {
              channel: scope.channel,
              generation: report.event.generation,
              installationId: ports.installationId,
              launchId: report.event.launchId,
              outcome: report.event.outcome ?? "healthy",
              platform: report.event.platform,
              releaseId: report.event.releaseId,
            },
            token,
            reportingSignal,
            200,
          );
          validateHealthReportAck(ack);
          return ack;
        },
      },
      claimFreshRealm: async () => {
        check();
        realmClaimAttempted = true;
        return ports.claimFreshRealm();
      },
      installArtifact: (artifact, context) =>
        currentInstaller(artifact).installArtifact(artifact, context),
      verifyInstalled: (artifact) =>
        currentInstaller(artifact).verifyInstalled(artifact),
    });
    const snapshot = await track(runtime.snapshot());
    check();
    try {
      const reports = await flushReports();
      if (reports.pending || reports.deferred) scheduleReports();
    } catch {
      scheduleReports();
    }
    try {
      const token = await credential(abort.signal);
      const decision = await json(
        `${config.origin}/v1/apps/${scope.appId}/environments/${scope.environment}/resolve`,
        "POST",
        {
          channel: scope.channel,
          host: config.host,
          installationId: ports.installationId,
          minimumGeneration: snapshot.maxGeneration,
        },
        token,
        abort.signal,
      );
      check();
      await track(runtime.prepare(decision, abort.signal));
    } catch {
      check();
      publish({ message: "release-checking-local-combo" });
    }
    check();
    phase = 1;
    launch = (await track(runtime.beginLaunch())) ?? undefined;
    if (!launch) throw Error("release-no-valid-combo");
    // Even if the consumer changed while beginLaunch was awaited, establish
    // native accounting for its exact late ticket, then obtain native cancel proof.
    phase = 2;
    const ticket = launch.ticket;
    nativeBeginFlight = track(
      Promise.resolve().then(() =>
        ports.boot.beginReleaseScoped(ticket, scopeKey),
      ),
    );
    await nativeBeginFlight;
    nativeBeginConfirmed = true;
    if (
      closing ||
      revoked ||
      abort.signal.aborted ||
      observers?.cancelImmediatelyAfterBegin
    ) {
      await stop("release-cancelled-before-execution");
      return;
    }
    if (denied()) {
      await stop("release-policy-stopped");
      return;
    }
    // Preparation and native metadata do not consume the JS execution window.
    // NativeBoot's independently persisted deadline remains authoritative.
    permit = gate.begin(expectedIds, {
      generation: gate.generation,
      kind: "release",
      signal: abort.signal,
    });
    deadline = Date.now() + healthMs;
    monotonicDeadline = monotonic() + healthMs;
    healthTimer = setTimeout(
      () => {
        void fail(Error("module-health-timeout")).catch(() => {});
      },
      Math.max(0, deadline - Date.now()),
    );
    assertReleaseHostModuleSet(selected, launch.ticket.moduleIds);
    assertReleaseHostModuleSet(
      selected,
      launch.combo.artifacts.map((artifact) => artifact.manifest.moduleId),
    );
    for (const artifact of launch.combo.artifacts)
      assertReleaseHostArtifact(declarations, selected, artifact.manifest);
    const executionCheckpoint = () => {
      check();
      if (outcome !== "healthy" && (expired() || outcome))
        throw Error("module-health-timeout");
    };
    executionCheckpoint();
    phase = 3;
    const local = await track(
      Promise.resolve(
        ports.forLaunch(launch, {
          signal: abort.signal,
          checkpoint: executionCheckpoint,
        }),
      ),
    );
    localRuntime = local;
    check();
    const views: ReleaseHostView<Component>[] = [];
    for (const artifact of launch.combo.artifacts) {
      const handle = await track(
        ports.moduleStorage.installedHandle(
          `release/${artifact.manifest.moduleId}`,
          artifact.manifest.artifactId,
        ),
      );
      check();
      if (expired() || outcome) throw Error("module-health-timeout");
      await gate.run(permit, () => {
        executionCheckpoint();
        return track(local.bind(artifact.manifest, handle));
      });
      executionCheckpoint();
    }
    phase = 4;
    for (const artifact of launch.combo.artifacts) {
      const id = artifact.manifest.moduleId;
      const module = await gate.run(permit, () => {
        executionCheckpoint();
        return track(
          local.load(`${id}/${declarations.modules[id]!.expose.slice(2)}`),
        );
      });
      check();
      if (expired() || outcome) throw Error("module-health-timeout");
      if (
        !module ||
        module.default == null ||
        module.foundationModuleIdentity !== selected.identities[id]
      )
        throw Error("module-identity-rejected");
      views.push(
        Object.freeze({
          moduleId: id,
          Component: module.default,
          handleReady: (identity: string) => onReady(id, identity),
        }),
      );
    }
    reserving = true;
    try {
      lease = gate.reserveMount(permit);
      permit = undefined;
    } finally {
      reserving = false;
    }
    if (denied()) {
      await stop("release-policy-stopped");
      return;
    }
    phase = 5;
    publish({
      status: "rendering",
      message: "release-rendering",
      views: Object.freeze(views),
      lease,
    });
  }
  function start(): Promise<void> {
    if (started) return started;
    if (closing || disposed)
      return Promise.reject(Error("release-consumer-disposed"));
    started = track(
      run().catch(async (error: unknown) => {
        diagnostic(error);
        if (launch && !outcome) {
          if (!nativeBeginConfirmed || denied())
            await stop("release-start-cancelled");
          else await fail(error);
        } else if (!closing && !revoked && !outcome) {
          closeReason ??= "release-start-blocked";
          publish({
            status: "blocked",
            message: "release-start-blocked",
            views: emptyViews(),
            restartRequired: realmClaimAttempted,
          });
          settleRevokedConsumer();
        }
        throw error;
      }),
    );
    return started;
  }
  function dispose(): Promise<void> {
    if (disposal) return disposal;
    closing = true;
    revoked = true;
    abort.abort();
    clearHealthTimer();
    clearReportTimer();
    publish({
      views: emptyViews(),
      restartRequired: Boolean(launch) || realmClaimAttempted,
    });
    for (const remove of detach.splice(0)) {
      try {
        remove();
      } catch {}
    }
    const work = (async () => {
      const results = await Promise.allSettled([
        stop("release-disposing"),
        // Installer disposal cancels only its transfers; it does not close the
        // shared NativeIO owner still needed for outcome/CAS accounting.
        Promise.resolve().then(() => installer?.dispose()),
      ]);
      // Gate.run can stop logically before a load/bind worker settles. Keep its
      // actual promises and wait, including work created by a late beginLaunch.
      if (started) await started.catch(() => {});
      await stop("release-disposing").catch(() => {});
      while (pending.size) await Promise.allSettled([...pending]);
      const finalDisposal = await Promise.allSettled([
        Promise.resolve().then(() => installer?.dispose()),
        Promise.resolve().then(() => localRuntime?.dispose?.()),
      ]);
      const networkDisposal = await Promise.allSettled([
        Promise.resolve().then(() => ports.network.dispose()),
      ]);
      if (lease) {
        try {
          gate.release(lease);
        } catch {}
        lease = undefined;
      }
      if (permit) {
        try {
          gate.cancel(permit);
        } catch {}
        permit = undefined;
      }
      disposed = true;
      publish({
        status: "disposed",
        message: state.recoveryRequired
          ? "release-disposed-recovery-required"
          : (closeReason ?? "release-disposed"),
        views: emptyViews(),
        lease: undefined,
      });
      listeners.clear();
      const rejected = results.find(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected",
      );
      if (
        rejected ||
        finalDisposal.some((result) => result.status === "rejected") ||
        networkDisposal.some((result) => result.status === "rejected") ||
        state.recoveryRequired
      )
        throw Error("release-disposal-recovery-required");
    })();
    // Do not track disposal in the very set it must drain.
    disposal = work;
    return work;
  }
  return Object.freeze({
    start,
    snapshot: () => state,
    canRender,
    fail,
    dispose,
    subscribe(listener: (value: ReleaseHostSnapshot<Component>) => void) {
      if (disposed || listeners.size >= 64)
        throw Error("release-listener-unavailable");
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  });
}
