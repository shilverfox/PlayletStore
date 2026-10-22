import {
  ConfigError,
  canonical,
  configuration,
  declaration,
  envelope,
  fail,
  identifier,
  integer,
  record,
  scope,
} from "./schema.ts";
import type {
  Declaration,
  Scope,
  SignedConfig,
  Configuration,
} from "./schema.ts";
export {
  ConfigError,
  canonical,
  declaration,
  configuration,
} from "./schema.ts";
export type {
  Scope,
  Declaration,
  Configuration,
  SignedConfig,
  Payload,
  Feature,
} from "./schema.ts";
export type ConfigRecoveryFloor = Readonly<{
  version: number;
  revision: number;
}>;
export type ConfigStore = {
  read(key: string, signal: AbortSignal): Promise<unknown | null>;
  /** Explicit online recovery capability; never derived from the configuration file. */
  readRecoveryFloor?(
    key: string,
    signal: AbortSignal,
  ): Promise<ConfigRecoveryFloor>;
  recoverTrusted?(
    key: string,
    expectedFloor: ConfigRecoveryFloor,
    next: Readonly<{ body: string; seal: string }>,
    signal: AbortSignal,
  ): Promise<boolean>;
  /** Atomic CAS under an OS/process lock. Record + seal commit together; must be bounded and cancellation-aware. */
  compareAndSwap(
    key: string,
    expectedVersion: number,
    next: Readonly<{ body: string; seal: string }>,
    signal: AbortSignal,
  ): Promise<boolean>;
};
export type ConfigIntegrity = {
  seal(scopeKey: string, body: string): Promise<string>;
  verify(scopeKey: string, body: string, tag: string): Promise<boolean>;
};
export type Snapshot = Readonly<{
  status:
    | "defaults"
    | "fresh"
    | "cached"
    | "expired"
    | "rejected"
    | "storage-error";
  revision: number;
  features: Configuration["features"];
  disabledModules: readonly string[];
  scope: Scope;
  expiresAt: number | null;
}>;
export type Options = {
  scope: Scope;
  declaration: Declaration;
  trustedKeyIds: readonly string[];
  digest: (text: string) => Promise<string>;
  verifier: {
    verify(
      input: Readonly<{
        payload: string;
        signature: SignedConfig["signature"];
      }>,
    ): Promise<boolean>;
  };
  integrity: ConfigIntegrity;
  store: ConfigStore;
  transport: (
    input: Readonly<{ scope: Scope; signal: AbortSignal }>,
  ) => Promise<unknown>;
  now?: () => number;
  maxTtlMs?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
};
type Saved = Readonly<{
  schemaVersion: 1;
  scopeKey: string;
  version: number;
  maxRevision: number;
  last: SignedConfig;
  kills: readonly string[];
}>;
const HEX = /^[a-f0-9]{64}$/;
export async function createConfigClient(input: Options) {
  const fixedScope = scope(input.scope),
    decl = declaration(input.declaration),
    keys = Object.freeze(input.trustedKeyIds.map(identifier));
  if (!keys.length || new Set(keys).size !== keys.length)
    fail("trusted-keys-required");
  const now = input.now ?? Date.now,
    maxTtlMs = integer(input.maxTtlMs ?? 86_400_000, 1, 86_400_000),
    timeoutMs = integer(input.timeoutMs ?? 10_000, 1, 60_000);
  const defaults = configuration(
    { features: {}, disabledModules: [] },
    decl,
    true,
  );
  const managed = Object.freeze(
    decl.modules.filter((m) => !decl.protectedModules.includes(m)),
  );
  if (new TextEncoder().encode(canonical(decl)).length > 65536)
    fail("declaration-too-large");
  const initController = new AbortController();
  let initCode = "cancelled",
    rejectInit: (error: Error) => void = () => {};
  const initStop = new Promise<never>((_, reject) => {
    rejectInit = reject;
  });
  void initStop.catch(() => {});
  const abortInit = () => {
    initController.abort();
    rejectInit(new ConfigError(initCode));
  };
  input.signal?.addEventListener("abort", abortInit, { once: true });
  const initTimer = setTimeout(() => {
    initCode = "timeout";
    abortInit();
  }, timeoutMs);
  let scopeKey: string, declarationSha256: string;
  try {
    if (input.signal?.aborted) abortInit();
    if (initController.signal.aborted) fail("cancelled");
    declarationSha256 = await Promise.race([
      input.digest(canonical(decl)),
      initStop,
    ]);
    if (!HEX.test(declarationSha256)) fail("invalid-digest");
    scopeKey = await Promise.race([
      input.digest(
        canonical({
          domain: "foundation-config-v1",
          scope: fixedScope,
          declarationSha256,
        }),
      ),
      initStop,
    ]);
    if (initController.signal.aborted) fail(initCode);
  } catch (error) {
    throw error instanceof ConfigError
      ? error
      : new ConfigError("digest-failed");
  } finally {
    clearTimeout(initTimer);
    input.signal?.removeEventListener("abort", abortInit);
  }
  if (!HEX.test(scopeKey)) fail("invalid-digest");
  let saved: Saved | null = null,
    disposed = false,
    mode: Snapshot["status"] = "defaults",
    timer: ReturnType<typeof setTimeout> | undefined,
    active: AbortController | undefined;
  const listeners = new Set<(value: Snapshot) => void>();
  const check = (signal: AbortSignal) => {
    if (disposed || signal.aborted) fail("cancelled");
  };
  const verified = async (
    raw: unknown,
    expired: boolean,
    signal: AbortSignal,
  ): Promise<SignedConfig> => {
    const value = envelope(
      raw,
      decl,
      fixedScope,
      declarationSha256,
      maxTtlMs,
      integer(now()),
      expired,
    );
    if (!keys.includes(value.signature.keyId)) fail("untrusted-key");
    const result = await input.verifier.verify({
      payload: canonical(value.payload),
      signature: value.signature,
    });
    check(signal);
    if (result !== true) fail("signature-rejected");
    if (!expired && value.payload.expiresAt <= now()) fail("expired");
    return value;
  };
  const readSaved = async (signal: AbortSignal): Promise<Saved | null> => {
    const raw = await input.store.read(scopeKey, signal);
    check(signal);
    if (raw === null) return null;
    const blob = record(raw, ["body", "seal"]);
    if (
      typeof blob.body !== "string" ||
      blob.body.length > 65_536 ||
      new TextEncoder().encode(blob.body).length > 65_536 ||
      typeof blob.seal !== "string" ||
      blob.seal.length > 256
    )
      fail("untrusted-cache");
    if ((await input.integrity.verify(scopeKey, blob.body, blob.seal)) !== true)
      fail("untrusted-cache");
    check(signal);
    let parsed: unknown;
    try {
      parsed = JSON.parse(blob.body);
    } catch {
      fail("untrusted-cache");
    }
    const p = record(parsed, [
      "schemaVersion",
      "scopeKey",
      "version",
      "maxRevision",
      "last",
      "kills",
    ]);
    if (p.schemaVersion !== 1 || p.scopeKey !== scopeKey)
      fail("untrusted-cache");
    const last = await verified(p.last, true, signal),
      version = integer(p.version, 1),
      maxRevision = integer(p.maxRevision, 1);
    if (
      maxRevision !== last.payload.revision ||
      canonical(p.kills) !== canonical(last.payload.config.disabledModules)
    )
      fail("untrusted-cache");
    return Object.freeze({
      schemaVersion: 1,
      scopeKey,
      version,
      maxRevision,
      last,
      kills: last.payload.config.disabledModules,
    });
  };
  const snapshot = (): Snapshot => {
    if (disposed) fail("disposed");
    const expired = saved !== null && saved.last.payload.expiresAt <= now(),
      usable = saved !== null && !expired && mode !== "storage-error";
    const status =
      mode === "storage-error" ? "storage-error" : expired ? "expired" : mode;
    return Object.freeze({
      status,
      revision: saved?.maxRevision ?? 0,
      features:
        usable && mode !== "rejected"
          ? saved!.last.payload.config.features
          : defaults.features,
      disabledModules: usable ? saved!.kills : managed,
      scope: fixedScope,
      expiresAt: saved?.last.payload.expiresAt ?? null,
    });
  };
  const publish = () => {
    if (disposed) return;
    const current = snapshot();
    for (const listener of listeners) {
      try {
        listener(current);
      } catch {
        /* observers cannot alter config trust */
      }
    }
  };
  const schedule = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (saved && saved.last.payload.expiresAt > now())
      timer = setTimeout(
        () => {
          timer = undefined;
          publish();
        },
        Math.min(saved.last.payload.expiresAt - now(), maxTtlMs),
      );
  };
  const operation = async <T>(
    work: (signal: AbortSignal) => Promise<T>,
    external?: AbortSignal,
  ): Promise<T> => {
    if (disposed) fail("disposed");
    if (active) fail("busy");
    const controller = new AbortController();
    active = controller;
    let stopCode = "cancelled";
    let rejectStop: (error: Error) => void = () => {};
    const stop = new Promise<never>((_, reject) => {
      rejectStop = reject;
    });
    void stop.catch(() => {});
    const abort = () => {
      controller.abort();
      rejectStop(new ConfigError(stopCode));
    };
    controller.signal.addEventListener(
      "abort",
      () => {
        rejectStop(new ConfigError(stopCode));
      },
      { once: true },
    );
    external?.addEventListener("abort", abort, { once: true });
    const deadline = setTimeout(() => {
      stopCode = "timeout";
      abort();
    }, timeoutMs);
    try {
      if (external?.aborted) abort();
      check(controller.signal);
      return await Promise.race([work(controller.signal), stop]);
    } finally {
      clearTimeout(deadline);
      external?.removeEventListener("abort", abort);
      if (active === controller) active = undefined;
    }
  };
  try {
    await operation(async (signal) => {
      saved = await readSaved(signal);
      if (saved) mode = "cached";
    }, input.signal);
  } catch {
    if (input.signal?.aborted) throw new ConfigError("cancelled");
    mode = "storage-error";
  }
  schedule();
  return {
    scopeKey,
    snapshot,
    isModuleEnabled(moduleId: string): boolean {
      identifier(moduleId);
      if (decl.protectedModules.includes(moduleId)) return true;
      return (
        managed.includes(moduleId) &&
        !snapshot().disabledModules.includes(moduleId)
      );
    },
    subscribe(listener: (value: Snapshot) => void) {
      if (disposed) fail("disposed");
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async refresh(options: { signal?: AbortSignal } = {}): Promise<Snapshot> {
      return operation(async (signal) => {
        let latest: Saved | null;
        try {
          latest = await readSaved(signal);
          if (saved && (!latest || latest.maxRevision < saved.maxRevision))
            fail("cache-rollback");
          saved = latest;
        } catch {
          check(signal);
          mode = "storage-error";
          publish();
          throw new ConfigError("untrusted-cache");
        }
        let raw: unknown;
        try {
          raw = await input.transport({ scope: fixedScope, signal });
          check(signal);
        } catch {
          check(signal);
          mode = saved ? "cached" : "defaults";
          publish();
          throw new ConfigError("transport-unavailable");
        }
        let candidate: SignedConfig;
        try {
          candidate = await verified(raw, false, signal);
          check(signal);
          if (saved && candidate.payload.revision < saved.maxRevision)
            fail("stale-revision");
          if (saved && candidate.payload.revision === saved.maxRevision) {
            if (
              canonical(candidate.payload.config) !==
              canonical(saved.last.payload.config)
            )
              fail("revision-conflict");
            // Credential renewal may only shorten/refresh the audience delivery validity, never extend the policy's expiry on the server.
            if (candidate.payload.issuedAt !== saved.last.payload.issuedAt)
              fail("revision-conflict");
          }
        } catch (error) {
          check(signal);
          mode = saved ? "rejected" : "defaults";
          publish();
          throw error instanceof ConfigError
            ? error
            : new ConfigError("verification-failed");
        }
        if (candidate.payload.expiresAt <= now()) fail("expired");
        const next: Saved = Object.freeze({
          schemaVersion: 1,
          scopeKey,
          version: (saved?.version ?? 0) + 1,
          maxRevision: candidate.payload.revision,
          last: candidate,
          kills: candidate.payload.config.disabledModules,
        });
        try {
          const body = canonical(next);
          if (new TextEncoder().encode(body).length > 65536)
            fail("cache-too-large");
          const seal = await input.integrity.seal(scopeKey, body);
          check(signal);
          if (typeof seal !== "string" || !seal || seal.length > 256)
            fail("invalid-seal");
          if (candidate.payload.expiresAt <= now()) fail("expired");
          if (
            (await input.store.compareAndSwap(
              scopeKey,
              saved?.version ?? 0,
              { body, seal },
              signal,
            )) !== true
          )
            fail("storage-conflict");
          check(signal);
        } catch (error) {
          check(signal);
          mode = "storage-error";
          publish();
          throw error instanceof ConfigError
            ? error
            : new ConfigError("persistence-failed");
        }
        saved = next;
        mode = "fresh";
        schedule();
        publish();
        if (candidate.payload.expiresAt <= now()) fail("expired");
        return snapshot();
      }, options.signal);
    },
    /** Host-initiated only: fetch a fresh independently verified online policy; never auto-repair on refresh. */
    async recoverTrusted(
      options: { signal?: AbortSignal } = {},
    ): Promise<Snapshot> {
      return operation(async (signal) => {
        const store = input.store;
        if (
          typeof store.readRecoveryFloor !== "function" ||
          typeof store.recoverTrusted !== "function"
        )
          fail("recovery-unsupported");
        mode = "storage-error";
        publish();
        try {
          const rawFloor: unknown = await store.readRecoveryFloor(
            scopeKey,
            signal,
          );
          check(signal);
          const parsed = record(rawFloor, ["version", "revision"]);
          const floor = Object.freeze({
            version: integer(parsed.version, 1),
            revision: integer(parsed.revision, 1),
          });
          if (
            saved &&
            (floor.version < saved.version ||
              floor.revision < saved.maxRevision)
          )
            fail("cache-rollback");
          let raw: unknown;
          try {
            raw = await input.transport({ scope: fixedScope, signal });
            check(signal);
          } catch {
            check(signal);
            fail("transport-unavailable");
          }
          const candidate = await verified(raw, false, signal);
          check(signal);
          if (candidate.payload.revision < floor.revision)
            fail("stale-revision");
          if (
            saved &&
            candidate.payload.revision === saved.maxRevision &&
            (canonical(candidate.payload.config) !==
              canonical(saved.last.payload.config) ||
              candidate.payload.issuedAt !== saved.last.payload.issuedAt)
          )
            fail("revision-conflict");
          const next: Saved = Object.freeze({
            schemaVersion: 1,
            scopeKey,
            version: integer(floor.version + 1, 1),
            maxRevision: candidate.payload.revision,
            last: candidate,
            kills: candidate.payload.config.disabledModules,
          });
          const body = canonical(next);
          if (new TextEncoder().encode(body).length > 65536)
            fail("cache-too-large");
          const seal = await input.integrity.seal(scopeKey, body);
          check(signal);
          if (typeof seal !== "string" || !seal || seal.length > 256)
            fail("invalid-seal");
          if (candidate.payload.expiresAt <= now()) fail("expired");
          if (
            (await store.recoverTrusted(
              scopeKey,
              floor,
              { body, seal },
              signal,
            )) !== true
          )
            fail("storage-conflict");
          check(signal);
          saved = next;
          mode = "fresh";
          schedule();
          publish();
          if (candidate.payload.expiresAt <= now()) fail("expired");
          return snapshot();
        } catch (failure) {
          check(signal);
          mode = "storage-error";
          publish();
          // Raw provider/transport errors may include secrets. Never surface their messages.
          throw failure instanceof ConfigError
            ? failure
            : new ConfigError("recovery-failed");
        }
      }, options.signal);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      active?.abort();
      if (timer !== undefined) clearTimeout(timer);
      listeners.clear();
    },
  };
}
