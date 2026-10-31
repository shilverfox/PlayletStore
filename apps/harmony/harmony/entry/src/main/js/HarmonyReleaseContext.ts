import {
  canonicalJson,
  type HostCompatibility,
} from "@foundation/module-runtime";
import {
  NativeModuleStorage,
  type NativeModuleFileBinding,
} from "@foundation/module-runtime/native-storage";
import { createPortableManifestValidator } from "@foundation/module-runtime/portable-validator";
import {
  ReleaseRuntime,
  createReleaseValidator,
  type ComboStorage,
  type PolicyCancellationAuthority,
  type HealthCommitAuthority,
  type FailureCommitAuthority,
  type HealthReporting,
  type HealthReport,
  type HealthReportAck,
  validateHealthReportAck,
} from "@foundation/release-runtime";
import { NativeComboStorage } from "@foundation/release-runtime/native-storage";
import { createNativeReleaseInstaller } from "@foundation/release-runtime/native-installer";
import {
  createNativeNetworkTransport,
  type NativeNetworkBinding,
} from "@foundation/native-network";
import type { NativeDownloadBinding } from "@foundation/native-network";
import {
  createNativeDigest,
  createNativeIntegrity,
  createNativeSignatureVerifier,
  createSecureStore,
  type NativeSecurityBinding,
  type NativeIntegrityBinding,
} from "@foundation/security";
import {
  parseHarmonyReleasePolicy,
  PreparationError,
  need,
  freeze,
} from "./HarmonyReleasePolicy.ts";
export type PreparationState = Readonly<{
  status:
    | "disabled"
    | "idle"
    | "resolving"
    | "installing"
    | "checking-cache"
    | "prepared"
    | "cache-verified"
    | "empty"
    | "recovery-required"
    | "rejected"
    | "disposed";
  executionReady: false;
  releaseId?: string;
  generation?: number;
  records?: readonly Readonly<{ releaseId: string; generation: number }>[];
  code?: string;
}>;
export interface HarmonyReleasePreparation {
  snapshot(): PreparationState;
  synchronize(signal: AbortSignal): Promise<PreparationState>;
  inspectCached(signal: AbortSignal): Promise<PreparationState>;
  dispose(): Promise<void>;
}
export type CredentialRequest = Readonly<{
  purpose?: "resolve" | "health";
  audienceId: string;
  scope: Readonly<{ appId: string; environment: string; channel: string }>;
  signal: AbortSignal;
}>;
export type PreparationOptions = {
  policy: unknown;
  installationId?: string;
  credentials?: (request: CredentialRequest) => Promise<unknown>;
  /** Trusted embedded consumer captures the native execution gate; preparation alone has no execution authority. */
  executionAdmission?: () => Promise<void>;
  files?: NativeModuleFileBinding;
  security?: NativeSecurityBinding & NativeIntegrityBinding;
  network?: NativeNetworkBinding & NativeDownloadBinding;
  createId?: () => string;
  operationTimeoutMs?: number;
  /** Captured trusted host transport; receives metadata only, never persisted credentials. */
  healthReportSender?: HealthReporting["send"];
  testOnlyLoopback?: boolean;
};
/** First-party host service. Deliberately exposes no launch, ready or health API. */
export async function createHarmonyReleaseContext(
  input: PreparationOptions,
  claimFreshRealm?: () => Promise<string>,
  cancellationAuthority?: (scopeHash: string) => PolicyCancellationAuthority,
  healthAuthority?: (scopeHash: string) => HealthCommitAuthority,
  failureAuthority?: (scopeHash: string) => FailureCommitAuthority,
): Promise<
  HarmonyReleasePreparation & {
    execution?: { runtime: ReleaseRuntime; scopeHash: string };
  }
> {
  const testOnlyLoopback = input.testOnlyLoopback === true;
  const policy = parseHarmonyReleasePolicy(input.policy, testOnlyLoopback);
  let disposed = false,
    state: PreparationState = freeze({
      status: policy.enabled ? "idle" : "disabled",
      executionReady: false,
    });
  const publish = (next: Omit<PreparationState, "executionReady">) => {
    if (!disposed) state = freeze({ ...next, executionReady: false });
    return state;
  };
  if (!policy.enabled)
    return Object.freeze({
      snapshot: () => state,
      synchronize: async () => state,
      inspectCached: async () => state,
      dispose: async () => {
        disposed = true;
        state = freeze({ status: "disposed", executionReady: false });
      },
    });
  const executionAdmission = input.executionAdmission;
  const reportControllers = new Set<AbortController>();
  const reportFlights = new Set<Promise<void>>();
  const healthReportSender = input.healthReportSender;
  const credentials = input.credentials,
    installationId = input.installationId,
    createId = input.createId;
  need(
    (typeof credentials === "function" ||
      typeof claimFreshRealm === "function") &&
      typeof createId === "function" &&
      typeof installationId === "string" &&
      /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(installationId),
    "release-host-unconfigured",
  );
  const timeout = input.operationTimeoutMs ?? 60000;
  need(
    Number.isSafeInteger(timeout) && timeout >= 1 && timeout <= 120000,
    "release-operation-timeout",
  );
  const f = input.files!,
    s = input.security!,
    n = input.network!;
  function capture<T extends object>(
    binding: T,
    names: readonly string[],
  ): any {
    need(
      binding && names.every((k) => typeof (binding as any)[k] === "function"),
      "release-native-capability",
    );
    return Object.fromEntries(
      names.map((k) => [k, (binding as any)[k].bind(binding)]),
    );
  }
  const file = capture(f, [
    "listChildren",
    "acquireModuleLock",
    "releaseModuleLock",
    "mkdir",
    "removeTree",
    "moveDirectory",
    "readText",
    "writeTextAtomic",
    "inspectFile",
  ]);
  const security = capture(s, [
    "read",
    "write",
    "delete",
    "verify",
    "sha256",
    "inspectFile",
    "seal",
    "verifySeal",
  ]);
  const network = capture(n, ["request", "download", "cancel", "cancelScope"]);
  const flights = new Set<Promise<unknown>>(),
    downloads = new Set<Promise<unknown>>();
  function physical(
    method: (...args: any[]) => Promise<any>,
    args: any[],
    download = false,
  ) {
    const work = Promise.resolve().then(() => method(...args));
    flights.add(work);
    if (download) downloads.add(work);
    void work
      .finally(() => {
        flights.delete(work);
        downloads.delete(work);
      })
      .catch(() => {});
    return work;
  }
  const drain = async (set: Set<Promise<unknown>>) => {
    while (set.size) await Promise.allSettled([...set]);
  };
  const binding = {
    request: (v: any) => physical(network.request, [v]),
    download: (v: any) => physical(network.download, [v], true),
    cancel: (v: any) => physical(network.cancel, [v]),
    cancelScope: (v: any) => physical(network.cancelScope, [v]),
  };
  const files = {
    ...file,
    removeTree: async (path: string) => {
      await drain(downloads);
      return file.removeTree(path);
    },
  } as NativeModuleFileBinding;
  const digest = createNativeDigest(security),
    scopeHash = await digest(canonicalJson(policy.scope));
  const integrity = createNativeIntegrity(
    security,
    await digest(
      canonicalJson({
        domain: "harmony-release-combo-v1",
        scope: policy.scope,
      }),
    ),
  );
  const secure = createSecureStore(security, "harmony-release-enroll-v1");
  const expectedMarker = canonicalJson({
    schemaVersion: 1,
    scopeKey: scopeHash,
    installationId,
  });
  const marker = async () => {
    const raw = await secure.read(scopeHash);
    if (raw !== null)
      need(raw === expectedMarker, "release-enrollment-mismatch");
    return raw;
  };
  let comboPath = "";
  const combo = await NativeComboStorage.create(
    {
      ...files,
      readText: async (path: string) => {
        const text = await file.readText(path);
        if (path === comboPath) {
          const enrolled = await marker();
          need(
            (text === null) === (enrolled === null),
            "release-enrollment-inconsistent",
          );
        }
        return text;
      },
      writeTextAtomic: async (path: string, text: string) => {
        if (path === comboPath) {
          if ((await marker()) === null)
            await secure.write(scopeHash, expectedMarker);
        }
        await file.writeTextAtomic(path, text);
      },
    },
    { scope: policy.scope, digest, integrity },
  );
  comboPath = combo.path;
  const storage = new NativeModuleStorage(files, createId);
  const validate = createPortableManifestValidator(digest),
    artifactVerifier = createNativeSignatureVerifier(
      security,
      policy.artifactPublicKeys,
    );
  const baseValidator = createReleaseValidator({
    scope: policy.scope,
    host: policy.host as HostCompatibility,
    releaseVerifier: createNativeSignatureVerifier(
      security,
      policy.releasePublicKeys,
    ),
    artifactVerifier,
    validateManifest: validate,
    digest,
    trustedOrigins: [...policy.trustedArtifactOrigins],
    allowHttp: testOnlyLoopback,
  });
  const owner = Object.freeze({
    moduleId: "harmony-release-preparation",
    sessionId: createId(),
  });
  let selected: ReturnType<typeof createNativeReleaseInstaller> | undefined;
  let authorized = new Set<string>();
  async function authorize(combo: any) {
    await selected?.dispose();
    const modules = Object.fromEntries(
      combo.artifacts.map((a: any) => [
        a.manifest.moduleId,
        a.manifest.moduleVersion,
      ]),
    );
    authorized = new Set(combo.artifacts.map((a: any) => canonicalJson(a)));
    selected = createNativeReleaseInstaller({
      host: { ...policy.host, modules } as HostCompatibility,
      storage,
      verifier: artifactVerifier,
      validate,
      nativeDownloadBinding: binding,
      owner: () => owner,
    });
  }
  const validator = {
    ...baseValidator,
    validate: async (...args: Parameters<typeof baseValidator.validate>) => {
      const result = await baseValidator.validate(...args);
      await authorize(result.combo);
      return result;
    },
    verifyCached: async (
      combo: Parameters<typeof baseValidator.verifyCached>[0],
    ) => {
      const result = await baseValidator.verifyCached(combo);
      await authorize(combo);
      return result;
    },
  };
  const hooks = {
    installArtifact: async (
      ...args: Parameters<
        ReturnType<typeof createNativeReleaseInstaller>["installArtifact"]
      >
    ) => {
      need(
        selected && authorized.has(canonicalJson(args[0])),
        "release-artifact-unverified",
      );
      await selected.installArtifact(...args);
    },
    verifyInstalled: async (
      ...args: Parameters<
        ReturnType<typeof createNativeReleaseInstaller>["verifyInstalled"]
      >
    ) => {
      need(
        selected && authorized.has(canonicalJson(args[0])),
        "release-artifact-unverified",
      );
      await selected.verifyInstalled(...args);
    },
    dispose: async () => {
      await selected?.dispose();
    },
  };
  // This is a preparation-only boundary assertion, not a native realm capability.
  const runtime = new ReleaseRuntime({
    ...(healthAuthority
      ? {
          healthCommit: healthAuthority(scopeHash),
          healthReporting: {
            scope: { ...policy.scope },
            installationId,
            send: healthReportSender ?? sendHealthReport,
          },
        }
      : {}),
    ...(failureAuthority ? { failureCommit: failureAuthority(scopeHash) } : {}),
    ...(cancellationAuthority
      ? { policyCancellation: cancellationAuthority(scopeHash) }
      : {}),
    // Outcome accounting may concern a prior native runtime after a binary
    // upgrade. Verify its signed host/artifact set without granting installation
    // or execution under today's host compatibility projection.
    verifyHistoricalHealth: async (record) => {
      const historicalHost =
        record.spec?.variants?.[policy.host.platform]?.host;
      need(
        historicalHost &&
          historicalHost.platform === policy.host.platform &&
          historicalHost.runtimeId === record.runtimeId,
        "release-history-host",
      );
      const history = createReleaseValidator({
        scope: policy.scope,
        host: historicalHost,
        releaseVerifier: createNativeSignatureVerifier(
          security,
          policy.releasePublicKeys,
        ),
        artifactVerifier,
        validateManifest: validate,
        digest,
        trustedOrigins: [...policy.trustedArtifactOrigins],
        allowHttp: testOnlyLoopback,
      });
      await history.verifyCached(record);
    },
    storage: combo as ComboStorage,
    integrity,
    validator,
    id: createId,
    claimFreshRealm:
      claimFreshRealm ??
      (async () => {
        throw new PreparationError("release-execution-boundary");
      }),
    ...hooks,
  });
  async function sendHealthReport(
    report: HealthReport,
  ): Promise<HealthReportAck> {
    need(
      !disposed &&
        report.scopeKey === scopeHash &&
        report.installationId === installationId &&
        canonicalJson(report.scope) === canonicalJson(policy.scope) &&
        report.event.status === "ready",
      "health-report-context",
    );
    need(typeof credentials === "function", "release-host-unconfigured");
    let completed: () => void = () => {};
    const completion = new Promise<void>((resolve) => {
      completed = resolve;
    });
    reportFlights.add(completion);
    const controller = new AbortController(),
      timer = setTimeout(() => controller.abort(), Math.min(timeout, 15000));
    reportControllers.add(controller);
    try {
      const candidate = await credentials!(
        Object.freeze({
          purpose: "health" as const,
          audienceId: policy.audienceId,
          scope: policy.scope,
          signal: controller.signal,
        }),
      );
      need(!disposed && !controller.signal.aborted, "health-report-cancelled");
      const grant = candidate as {
        audienceId: string;
        expiresAt: number;
        token: string;
      };
      need(
        grant &&
          Object.keys(grant).sort().join(",") ===
            "audienceId,expiresAt,token" &&
          grant.audienceId === policy.audienceId &&
          Number.isSafeInteger(grant.expiresAt) &&
          grant.expiresAt > Date.now() &&
          typeof grant.token === "string" &&
          /^[A-Za-z0-9._~-]{16,1024}$/.test(grant.token),
        "release-credential-rejected",
      );
      const response = await transport(
        {
          requestId: createId!(),
          url: `${policy.releaseOrigin}/v1/apps/${encodeURIComponent(policy.scope.appId)}/environments/${policy.scope.environment}/health`,
          method: "POST",
          headers: {
            Authorization: `Bearer ${grant.token}`,
            "Content-Type": "application/json",
          },
          body: canonicalJson({
            channel: report.scope.channel,
            releaseId: report.event.releaseId,
            platform: report.event.platform,
            generation: report.event.generation,
            installationId: report.installationId,
            launchId: report.event.launchId,
            outcome: report.event.outcome ?? "healthy",
          }),
        },
        controller.signal,
      );
      need(
        !disposed && !controller.signal.aborted && response.status === 200,
        "health-report-http-rejected",
      );
      need(
        response.bodyText.length <= 4096 &&
          /^[\x00-\x7f]*$/.test(response.bodyText),
        "health-report-response-too-large",
      );
      const ack: unknown = JSON.parse(response.bodyText);
      validateHealthReportAck(ack);
      return ack;
    } finally {
      clearTimeout(timer);
      reportControllers.delete(controller);
      reportFlights.delete(completion);
      completed();
    }
  }
  const transport = createNativeNetworkTransport(binding, {
    owner: () => owner,
    maxResponseBytes: 1048576,
  });
  let active: AbortController | undefined,
    running: Promise<PreparationState> | undefined,
    disposal: Promise<void> | undefined;
  const check = (signal: AbortSignal) => {
    need(!disposed && !signal.aborted, "release-operation-cancelled");
  };
  async function cached(signal: AbortSignal) {
    check(signal);
    await executionAdmission?.();
    check(signal);
    if (healthAuthority || failureAuthority) {
      await runtime.reconcileHealthCommitNow();
      check(signal);
    }
    const snapshot = await runtime.snapshot();
    check(signal);
    if (
      snapshot.launching ||
      snapshot.healthCommit ||
      snapshot.failureCommit ||
      snapshot.policyCancellation
    )
      throw new PreparationError("release-recovery-required");
    return snapshot;
  }
  function run(
    kind: "sync" | "inspect",
    external: AbortSignal,
  ): Promise<PreparationState> {
    if (disposed)
      return Promise.reject(new PreparationError("release-disposed"));
    if (active) return Promise.reject(new PreparationError("release-busy"));
    if (external.aborted)
      return Promise.reject(
        new PreparationError("release-operation-cancelled"),
      );
    const controller = new AbortController();
    active = controller;
    const abort = () => controller.abort();
    external.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, timeout);
    const work = (async () => {
      try {
        const before = await cached(controller.signal);
        if (kind === "inspect") {
          publish({ status: "checking-cache" });
          const records = [];
          for (const value of Object.values(before.records)) {
            check(controller.signal);
            await validator.verifyCached(value);
            for (const artifact of value.artifacts) {
              check(controller.signal);
              await hooks.verifyInstalled(artifact);
            }
            records.push({
              releaseId: value.releaseId,
              generation: value.generation,
            });
          }
          check(controller.signal);
          return publish({
            status: records.length ? "cache-verified" : "empty",
            records,
          });
        }
        publish({ status: "resolving" });
        need(typeof credentials === "function", "release-host-unconfigured");
        const candidate = await credentials!(
          Object.freeze({
            audienceId: policy.audienceId,
            scope: policy.scope,
            signal: controller.signal,
          }),
        );
        check(controller.signal);
        const grant = candidate as any;
        need(
          grant &&
            Object.keys(grant).sort().join(",") ===
              "audienceId,expiresAt,token" &&
            grant.audienceId === policy.audienceId &&
            Number.isSafeInteger(grant.expiresAt) &&
            grant.expiresAt > Date.now() &&
            typeof grant.token === "string" &&
            /^[A-Za-z0-9._~-]{16,1024}$/.test(grant.token),
          "release-credential-rejected",
        );
        const response = await transport(
          {
            requestId: createId!(),
            url: `${policy.releaseOrigin}/v1/apps/${encodeURIComponent(policy.scope.appId)}/environments/${policy.scope.environment}/resolve`,
            method: "POST",
            headers: {
              Authorization: `Bearer ${grant.token}`,
              "Content-Type": "application/json",
            },
            body: canonicalJson({
              channel: policy.scope.channel,
              host: policy.host,
              installationId,
              minimumGeneration: before.maxGeneration,
            }),
          },
          controller.signal,
        );
        check(controller.signal);
        need(response.status === 200, "release-http-rejected");
        need(
          /^application\/json(?:\s*;|$)/i.test(
            Object.entries(response.headers).find(
              ([key]) => key.toLowerCase() === "content-type",
            )?.[1] ?? "",
          ),
          "release-response-type",
        );
        publish({ status: "installing" });
        const result = await runtime.prepare(
          JSON.parse(response.bodyText),
          controller.signal,
        );
        check(controller.signal);
        return publish({ status: "prepared", ...result });
      } catch (error) {
        const code =
          error instanceof PreparationError
            ? error.code
            : "release-preparation-rejected";
        const recovery =
          code.includes("enrollment") || code === "release-recovery-required";
        publish({ status: recovery ? "recovery-required" : "rejected", code });
        throw new PreparationError(code);
      } finally {
        clearTimeout(timer);
        external.removeEventListener("abort", abort);
        await drain(flights);
        active = undefined;
      }
    })();
    running = work;
    void work
      .finally(() => {
        if (running === work) running = undefined;
      })
      .catch(() => {});
    return work;
  }
  return Object.freeze({
    execution: Object.freeze({ runtime, scopeHash }),
    snapshot: () => state,
    synchronize: (signal: AbortSignal) => run("sync", signal),
    inspectCached: (signal: AbortSignal) => run("inspect", signal),
    dispose: () => {
      if (!disposal) {
        disposed = true;
        state = freeze({ status: "disposed", executionReady: false });
        active?.abort();
        for (const controller of reportControllers) controller.abort();
        disposal = (async () => {
          await Promise.allSettled(
            [
              running,
              ...reportFlights,
              hooks.dispose(),
              transport.dispose(),
            ].filter((v): v is Promise<any> => !!v),
          );
          await hooks.dispose();
          await drain(flights);
        })();
      }
      return disposal;
    },
  });
}
