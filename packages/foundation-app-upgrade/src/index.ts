import { createConfigClient } from "../../foundation-config/src/index.ts";
import type {
  Options as ConfigOptions,
  Snapshot as ConfigSnapshot,
} from "../../foundation-config/src/index.ts";
import {
  canonical,
  identifier,
  integer,
  record,
  scope,
} from "../../foundation-config/src/schema.ts";
import type { Scope } from "../../foundation-config/src/schema.ts";
import {
  buildNumber,
  checkCancellation,
  catalog,
  compareVersion,
  fail,
  featuresPolicy,
  upgradeDeclaration,
  version,
  UpgradeError,
} from "./schema.ts";
import type { Catalog, Policy, Target } from "./schema.ts";
export { UpgradeError, catalog, upgradeDeclaration } from "./schema.ts";
export type { Catalog, Target, Policy } from "./schema.ts";
export type UpgradeSnapshot = Readonly<{
  phase:
    | "checking"
    | "current"
    | "optional"
    | "mandatory"
    | "unavailable"
    | "disposed";
  revision: number;
  canEnterModules: boolean;
  promptVisible: boolean;
  policy: Policy | null;
  target: Target | null;
  reason: string | null;
  deferUntil: number | null;
  action:
    | "idle"
    | "opening"
    | "opened"
    | "unsupported"
    | "failed"
    | "cancelled";
  errorCode: string | null;
}>;
/** Trusted native bridge resolves only after OS accepts the exact compiled target. It cannot attest installation. */
export type OpenAppStore = (
  request: Readonly<{
    protocolVersion: 1;
    target: Target;
    signal: AbortSignal;
  }>,
) => Promise<Readonly<{ opened: boolean }>>;
export type TrustedSource = Readonly<{
  scopeKey: string;
  snapshot(): ConfigSnapshot;
  subscribe(listener: (snapshot: ConfigSnapshot) => void): () => void;
  refresh(): Promise<ConfigSnapshot>;
}>;
export type ControllerOptions = {
  scope: Scope;
  source: TrustedSource;
  expectedScopeKey: string;
  catalog: Catalog;
  expectedHostAppId: string;
  host: Readonly<{
    appId: string;
    platform: Scope["platform"];
    hostVersion: string;
    buildId: string;
  }>;
  openAppStore?: OpenAppStore;
  now?: () => number;
  openTimeoutMs?: number;
  entryTimeoutMs?: number;
  deferMs?: number;
  signal?: AbortSignal;
};
export function createUpgradeController(input: ControllerOptions) {
  const fixedScope = scope(input.scope),
    fixedCatalog = catalog(input.catalog),
    hostVersion = version(input.host.hostVersion),
    hostBuild = buildNumber(input.host.buildId),
    expectedHostAppId = identifier(input.expectedHostAppId);
  if (
    input.host.appId !== expectedHostAppId ||
    input.host.platform !== fixedScope.platform ||
    !/^[a-f0-9]{64}$/.test(input.expectedScopeKey) ||
    input.source.scopeKey !== input.expectedScopeKey
  )
    fail("upgrade-host-scope-mismatch");
  const fixedSource = input.source,
    openAppStore = input.openAppStore,
    now = input.now ?? Date.now;
  const openTimeout = integer(input.openTimeoutMs ?? 10_000, 1, 60_000),
    entryTimeout = integer(input.entryTimeoutMs ?? 15_000, 1, 60_000),
    deferMs = integer(input.deferMs ?? 3_600_000, 1, 86_400_000);
  let disposed = false,
    maximumRevision = 0,
    previousPolicy = "",
    deferredRevision = 0,
    deferUntil: number | null = null,
    dismissedRevision = 0;
  let action: UpgradeSnapshot["action"] = "idle",
    actionCode: string | null = null,
    latest: UpgradeSnapshot | undefined,
    expiryTimer: ReturnType<typeof setTimeout> | undefined,
    scheduledAt: number | null = null;
  let opening: AbortController | undefined,
    physicalOpening = false;
  const entries = new Set<AbortController>(),
    listeners = new Set<() => void>();
  const isDisposed = () => disposed;
  const publish = () => {
    for (const listener of listeners) {
      try {
        listener();
      } catch {}
    }
  };
  const update = (): UpgradeSnapshot => {
    let phase: UpgradeSnapshot["phase"] = "unavailable",
      revision = maximumRevision,
      p: Policy | null = null,
      target: Target | null = null,
      errorCode: string | null = null,
      policyExpiry: number | null = null;
    if (disposed) phase = "disposed";
    else {
      try {
        const s = fixedSource.snapshot();
        if (
          canonical(s.scope) !== canonical(fixedScope) ||
          s.revision < maximumRevision
        )
          fail("upgrade-source-mismatch");
        if (
          (s.status !== "fresh" && s.status !== "cached") ||
          s.expiresAt === null ||
          s.expiresAt <= now() ||
          s.revision < 1
        )
          fail(
            s.status === "storage-error"
              ? "upgrade-storage-error"
              : "upgrade-policy-unavailable",
          );
        p = featuresPolicy(s.features, fixedCatalog, fixedScope);
        const body = canonical(p);
        if (
          s.revision === maximumRevision &&
          previousPolicy &&
          previousPolicy !== body
        )
          fail("upgrade-policy-equivocation");
        if (s.revision > maximumRevision) {
          action = "idle";
          actionCode = null;
          opening?.abort();
          for (const entry of entries) entry.abort();
        }
        revision = maximumRevision = s.revision;
        previousPolicy = body;
        const targetId = p.targetId,
          found = fixedCatalog.targets.find((t) => t.id === targetId);
        if (!found || found.binaryAppId !== expectedHostAppId)
          fail("upgrade-target-scope-mismatch");
        target = found;
        policyExpiry = s.expiresAt;
        phase =
          compareVersion(hostVersion, version(p.minimumVersion)) < 0 ||
          hostBuild < p.minimumBuild
            ? "mandatory"
            : compareVersion(hostVersion, version(p.recommendedVersion)) < 0 ||
                hostBuild < p.recommendedBuild
              ? "optional"
              : "current";
      } catch (error) {
        p = null;
        target = null;
        policyExpiry = null;
        errorCode =
          error instanceof UpgradeError &&
          [
            "upgrade-source-mismatch",
            "upgrade-policy-unavailable",
            "upgrade-storage-error",
            "upgrade-policy-equivocation",
            "upgrade-target-scope-mismatch",
          ].includes(error.code)
            ? error.code
            : "upgrade-policy-unavailable";
      }
    }
    if (
      phase === "mandatory" ||
      phase === "unavailable" ||
      phase === "disposed"
    ) {
      for (const entry of entries) entry.abort();
    }
    if ((phase === "unavailable" || phase === "disposed") && opening)
      opening.abort();
    const deferred =
      phase === "optional" &&
      deferredRevision === revision &&
      deferUntil !== null &&
      deferUntil > now();
    const deadlines = [policyExpiry, deferred ? deferUntil : null].filter(
      (value): value is number => value !== null && value > now(),
    );
    const deadline =
      disposed || !deadlines.length ? null : Math.min(...deadlines);
    if (deadline !== scheduledAt) {
      clearTimeout(expiryTimer);
      scheduledAt = deadline;
      if (deadline !== null)
        expiryTimer = setTimeout(
          () => {
            scheduledAt = null;
            reconcile();
          },
          Math.max(1, Math.min(86_400_000, deadline - now())),
        );
    }
    const promptVisible =
      phase === "mandatory" ||
      phase === "unavailable" ||
      (phase === "optional" && !(dismissedRevision === revision || deferred));
    const next: UpgradeSnapshot = Object.freeze({
      phase,
      revision,
      canEnterModules: phase === "current" || phase === "optional",
      promptVisible,
      policy: p,
      target,
      reason: p ? (fixedCatalog.reasons[p.reasonId] ?? null) : null,
      deferUntil: deferredRevision === revision ? deferUntil : null,
      action,
      errorCode: actionCode ?? errorCode,
    });
    if (!latest || canonical(next) !== canonical(latest)) latest = next;
    return latest;
  };
  const reconcile = () => {
    const old = latest;
    update();
    if (latest !== old) publish();
  };
  const unsubscribe = fixedSource.subscribe(reconcile);
  update();
  const cancelOpening = () => {
    if (!opening) return;
    opening.abort();
    action = "cancelled";
    actionCode = "upgrade-opening-cancelled";
    reconcile();
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    unsubscribe();
    input.signal?.removeEventListener("abort", dispose);
    clearTimeout(expiryTimer);
    opening?.abort();
    for (const entry of entries) entry.abort();
    reconcile();
    listeners.clear();
  };
  input.signal?.addEventListener("abort", dispose, { once: true });
  if (input.signal?.aborted) dispose();
  return Object.freeze({
    snapshot: update,
    subscribe(listener: () => void) {
      if (disposed) fail("upgrade-disposed");
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    canEnterModules() {
      return update().canEnterModules;
    },
    dismiss() {
      const s = update();
      if (s.phase !== "optional") fail("upgrade-dismiss-forbidden");
      dismissedRevision = s.revision;
      cancelOpening();
      reconcile();
    },
    defer() {
      const s = update();
      if (s.phase !== "optional") fail("upgrade-defer-forbidden");
      deferredRevision = s.revision;
      deferUntil = now() + deferMs;
      cancelOpening();
      reconcile();
    },
    cancelOpening,
    async refresh() {
      if (disposed) fail("upgrade-disposed");
      try {
        await fixedSource.refresh();
        if (actionCode === "upgrade-refresh-unavailable") actionCode = null;
      } catch {
        actionCode = "upgrade-refresh-unavailable";
      }
      reconcile();
      return update();
    },
    async open() {
      const s = update();
      const target = s.target;
      if (disposed) fail("upgrade-disposed");
      if (
        !s.policy ||
        !target ||
        (s.phase !== "mandatory" && s.phase !== "optional")
      )
        fail("upgrade-opening-forbidden");
      if (physicalOpening) {
        actionCode = "upgrade-opening-busy";
        reconcile();
        fail("upgrade-opening-busy");
      }
      if (!openAppStore) {
        action = "unsupported";
        actionCode = "upgrade-native-unsupported";
        reconcile();
        return update();
      }
      const controller = new AbortController();
      opening = controller;
      physicalOpening = true;
      action = "opening";
      actionCode = null;
      reconcile();
      let rejectStop: (error: Error) => void = () => {};
      const stopped = new Promise<never>((_, reject) => {
        rejectStop = reject;
      });
      const abort = () => {
        rejectStop(new UpgradeError("upgrade-opening-cancelled"));
      };
      controller.signal.addEventListener("abort", abort, { once: true });
      const timer = setTimeout(() => {
        rejectStop(new UpgradeError("upgrade-opening-timeout"));
        controller.abort();
      }, openTimeout);
      const physical = Promise.resolve().then(() => {
        const current = update();
        checkCancellation(controller.signal, "upgrade-opening-cancelled");
        if (
          !current.policy ||
          current.revision !== s.revision ||
          canonical(current.policy) !== canonical(s.policy)
        )
          fail("upgrade-opening-cancelled");
        return openAppStore({
          protocolVersion: 1,
          target,
          signal: controller.signal,
        });
      });
      void physical
        .finally(() => {
          physicalOpening = false;
        })
        .catch(() => {});
      try {
        const result = await Promise.race([physical, stopped]);
        const current = update();
        if (
          controller.signal.aborted ||
          current.revision !== s.revision ||
          !current.policy ||
          canonical(current.policy) !== canonical(s.policy) ||
          isDisposed()
        )
          fail("upgrade-opening-cancelled");
        const opened = record(result, ["opened"]);
        if (opened.opened !== true) fail("upgrade-opening-failed");
        action = "opened";
        actionCode = null;
      } catch (error) {
        if (!isDisposed() && update().revision === s.revision) {
          action =
            error instanceof UpgradeError &&
            error.code === "upgrade-opening-cancelled"
              ? "cancelled"
              : error instanceof UpgradeError &&
                  error.code === "upgrade-native-unsupported"
                ? "unsupported"
                : "failed";
          actionCode =
            error instanceof UpgradeError &&
            [
              "upgrade-opening-cancelled",
              "upgrade-native-unsupported",
              "upgrade-opening-timeout",
              "upgrade-opening-failed",
              "upgrade-target-scope-mismatch",
            ].includes(error.code)
              ? error.code
              : "upgrade-opening-failed";
        }
      } finally {
        clearTimeout(timer);
        controller.signal.removeEventListener("abort", abort);
        if (opening === controller) opening = undefined;
        reconcile();
      }
      return update();
    },
    /** One dispatch, no automatic retry; caller must guard actual mount/healthy separately. Late physical results are discarded. */
    async runModuleEntry<T>(
      work: (signal: AbortSignal) => Promise<T>,
      signal?: AbortSignal,
    ): Promise<T> {
      const start = update();
      if (!start.canEnterModules) fail("upgrade-module-entry-blocked");
      if (entries.size >= 8) fail("upgrade-entry-busy");
      const controller = new AbortController();
      entries.add(controller);
      let rejectStop: (error: Error) => void = () => {};
      const stopped = new Promise<never>((_, reject) => {
        rejectStop = reject;
      });
      const abort = () => {
          rejectStop(new UpgradeError("upgrade-module-entry-cancelled"));
        },
        externalAbort = () => {
          controller.abort();
        };
      controller.signal.addEventListener("abort", abort, { once: true });
      signal?.addEventListener("abort", externalAbort, { once: true });
      const timer = setTimeout(() => {
        controller.abort();
      }, entryTimeout);
      if (signal?.aborted) controller.abort();
      const physical = Promise.resolve().then(() => {
        const current = update();
        if (
          controller.signal.aborted ||
          !current.canEnterModules ||
          current.revision !== start.revision
        )
          fail("upgrade-module-entry-blocked");
        return work(controller.signal);
      });
      void physical.finally(() => entries.delete(controller)).catch(() => {});
      try {
        const value = await Promise.race([physical, stopped]);
        if (
          controller.signal.aborted ||
          !update().canEnterModules ||
          update().revision !== start.revision
        )
          fail("upgrade-module-entry-cancelled");
        return value;
      } finally {
        clearTimeout(timer);
        controller.signal.removeEventListener("abort", abort);
        signal?.removeEventListener("abort", externalAbort);
      }
    },
    dispose,
  });
}
export type UpgradeController = ReturnType<typeof createUpgradeController>;
/** Normal production entry point: signed verifier and sealed native floor remain mandatory ConfigOptions injections. */
export async function createAppUpgradeClient(
  input: Omit<ConfigOptions, "declaration"> &
    Omit<ControllerOptions, "scope" | "source" | "expectedScopeKey">,
) {
  const compiled = catalog(input.catalog),
    source = await createConfigClient({
      ...input,
      declaration: upgradeDeclaration(compiled),
      // Keep the signed declaration digest unchanged; isolate the persistent identity domain from C29.
      digest: (text) => {
        const raw: unknown = JSON.parse(text);
        if (
          raw &&
          typeof raw === "object" &&
          !Array.isArray(raw) &&
          "domain" in raw &&
          raw.domain === "foundation-config-v1"
        ) {
          const identity = record(raw, [
            "domain",
            "scope",
            "declarationSha256",
          ]);
          return input.digest(
            canonical({ ...identity, domain: "foundation-app-upgrade-v1" }),
          );
        }
        return input.digest(text);
      },
    });
  try {
    const controller = createUpgradeController({
      ...input,
      source,
      expectedScopeKey: source.scopeKey,
      catalog: compiled,
    });
    return Object.freeze({
      ...controller,
      scopeKey: source.scopeKey,
      async recoverTrusted() {
        await source.recoverTrusted();
        return controller.snapshot();
      },
      dispose() {
        controller.dispose();
        source.dispose();
      },
    });
  } catch (error) {
    source.dispose();
    throw error;
  }
}
