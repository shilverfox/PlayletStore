import { getNativeScriptRegistry } from "@foundation/module-runtime/native-script-router";
import { ModuleScope } from "@foundation/core";
import {
  DebugSessionController,
  DebugControllerError,
} from "@foundation/debug/controller";
import type { DebugState } from "@foundation/debug/controller";
import type { DebugSession } from "@foundation/debug";
import {
  ModuleInstaller,
  canonicalJson,
  safePath,
  type HostCompatibility,
} from "@foundation/module-runtime";
import {
  NativeModuleStorage,
  type NativeModuleFileBinding,
} from "@foundation/module-runtime/native-storage";
import { createPortableManifestValidator } from "@foundation/module-runtime/portable-validator";
import {
  RepackLocalRuntime,
  type RepackLocalBindings,
} from "@foundation/module-runtime/repack-local";
import {
  createFencedNativeSessionNetworkProviderV3,
  type NativeNetworkBindingV3,
  type NetworkCurrentV3,
  type NetworkRuntimeV3,
  type FencedNativeSessionNetworkProviderV3,
} from "@foundation/native-network/v3";
import {
  createNativeDigest,
  createNativeSignatureVerifier,
  type NativeSecurityBinding,
} from "@foundation/security";
import { createNativeDebug, type NativeDebugBinding } from "./index.ts";

export type NativeDevtoolsConfiguration = Readonly<{
  schemaVersion: 1;
  appId: string;
  sdkVersion: string;
  sdkCapabilities: string[];
  trustedSessionOrigins: string[];
  trustedArtifactOrigins: string[];
  artifactBaseUrls: Record<string, string>;
  identities: Record<string, { expose: string; identity: string }>;
  allowLoopbackHttp: boolean;
  artifactPublicKeys: Record<string, string>;
  host: HostCompatibility;
}>;
export interface NativeDevtoolsBinding extends NativeDebugBinding {
  getDevtoolsConfiguration(): Promise<NativeDevtoolsConfiguration>;
  commandV3(
    operation: string,
    input: Record<string, unknown>,
  ): Promise<unknown>;
  moduleFileV3(input: Record<string, unknown>): Promise<unknown>;
  receiveTransferV3(input: Record<string, unknown>): Promise<unknown>;
  evaluateScriptV3(input: Record<string, unknown>): boolean;
}
export type DevtoolsResources = Readonly<{
  resourceProtocol: 3;
  identity: NetworkCurrentV3["identity"];
  signal: AbortSignal;
  captureCurrent(): NetworkCurrentV3;
  ownNetwork(
    provider: FencedNativeSessionNetworkProviderV3,
  ): Promise<NetworkRuntimeV3>;
  ownDisposable(resource: { dispose(): void | Promise<void> }): {
    dispose(): Promise<void>;
  };
}>;
export type DevtoolsScriptManager = RepackLocalBindings["scriptManager"] & {
  hooks: {
    load(
      hook: (input: {
        script: { locator: { url: string } };
        loadScript(): Promise<unknown>;
      }) => Promise<boolean>,
    ): void;
  };
};
export type DevtoolsSnapshot<C> = Readonly<{
  status: DebugState["status"] | "initializing" | "disposed";
  errorCode?: string;
  phase?: DebugState["phase"];
  causeCode?: DebugState["causeCode"];
  component?: C;
  expectedIdentity?: string;
}>;
export type DevtoolsOptions<C> = {
  native: NativeDevtoolsBinding;
  network: NativeNetworkBindingV3;
  security: NativeSecurityBinding;
  files: Pick<
    NativeModuleFileBinding,
    "acquireModuleLock" | "releaseModuleLock"
  >;
  resources: DevtoolsResources;
  scriptManager: DevtoolsScriptManager;
  federation: RepackLocalBindings["federation"];
  loadRemote(
    expose: string,
  ): Promise<{ default: C; foundationModuleIdentity: string } | null>;
};
let sequence = 0;
// Metadata has one end-to-end Core budget, including native authority and
// delivery. The inner client must not expire earlier than that same budget.
const DEBUG_REQUEST_TIMEOUT_MS = 15000;
const controllerFailureCodes = new Set([
  "cancelled",
  "debug-disabled",
  "debug-session-failed",
  "debug-cleanup-failed",
  "dev-server-not-supported",
  "invalid-debug-namespace",
  "invalid-link",
  "invalid-session",
  "invalid-trusted-origin",
  "invalid-url",
  "module-route-mismatch",
  "redirect-rejected",
  "reload-required",
  "session-expired",
  "session-identity-conflict",
  "trusted-origins-required",
  "untrusted-origin",
]);
function configuration(
  input: NativeDevtoolsConfiguration,
): NativeDevtoolsConfiguration {
  if (
    input?.schemaVersion !== 1 ||
    typeof input.appId !== "string" ||
    !input.appId ||
    input.host?.bundleFormat !== "repack-federation-js" ||
    input.host.runtimeScope !== "build-inputs" ||
    !input.trustedSessionOrigins?.length ||
    !input.trustedArtifactOrigins?.length ||
    typeof input.allowLoopbackHttp !== "boolean" ||
    !Object.keys(input.artifactPublicKeys ?? {}).length
  )
    throw Error("E_DEBUG_CONFIGURATION");
  for (const origin of [
    ...input.trustedSessionOrigins,
    ...input.trustedArtifactOrigins,
  ]) {
    const url = new URL(origin);
    if (
      url.origin !== origin ||
      url.username ||
      url.password ||
      (url.protocol !== "https:" &&
        !(
          input.allowLoopbackHttp &&
          url.protocol === "http:" &&
          ["localhost", "127.0.0.1", "10.0.2.2", "[::1]"].includes(url.hostname)
        ))
    )
      throw Error("E_DEBUG_ORIGIN");
  }
  if (Object.keys(input.identities ?? {}).length > 128)
    throw Error("E_DEBUG_CONFIGURATION");
  for (const [moduleId, value] of Object.entries(input.identities ?? {})) {
    if (
      !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(moduleId) ||
      !/^\.\/[A-Za-z0-9/._-]+$/.test(value.expose) ||
      !value.identity ||
      value.identity.length > 256
    )
      throw Error("E_DEBUG_CONFIGURATION");
    const url = new URL(input.artifactBaseUrls[moduleId]!);
    if (
      !input.trustedArtifactOrigins.includes(url.origin) ||
      !url.pathname.endsWith("/") ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw Error("E_DEBUG_ORIGIN");
  }
  return Object.freeze(
    JSON.parse(JSON.stringify(input)) as NativeDevtoolsConfiguration,
  );
}
/** The public controller owns real native V3 IO. It contains no diagnostic fixtures or keys. */
export async function createDevtoolsController<C>(options: DevtoolsOptions<C>) {
  const resources = options.resources;
  if (resources.resourceProtocol !== 3 || resources.signal.aborted)
    throw Error("E_DEBUG_V3_REQUIRED");
  const config = configuration(await options.native.getDevtoolsConfiguration());
  if (config.appId !== resources.identity.appId)
    throw Error("E_DEBUG_CONFIGURATION");
  const initial = resources.captureCurrent();
  const stableIdentity = canonicalJson(initial.identity);
  const owner = new ModuleScope({
    moduleId: "debug-host",
    sessionId: `devtools-${Date.now()}-${++sequence}`,
  });
  const debug = createNativeDebug(options.native, owner);
  const digest = createNativeDigest(options.security);
  const registry = getNativeScriptRegistry(options.scriptManager);
  const networks = new Map<string, Promise<NetworkRuntimeV3>>();
  const listeners = new Set<() => void>();
  const pending = new Set<Promise<unknown>>();
  const actions = new Set<Promise<unknown>>();
  const reportedFailures = new WeakSet<Promise<unknown>>();
  let stopped = false,
    disposing: Promise<void> | undefined,
    networkClosing: Promise<void> | undefined,
    lock: string | undefined,
    session: DebugSession | undefined;
  type Launch = {
    epoch: number;
    namespace: string;
    sessionId: string;
    moduleId: string;
    parentSignal: AbortSignal;
    executionSignal?: AbortSignal;
    selection?: NonNullable<
      Awaited<ReturnType<ModuleInstaller["beginLaunch"]>>
    >;
    cancellation?: Promise<void>;
    confirmed: boolean;
    registryOwner: object;
    scriptURLs: Readonly<Record<string, string>> | undefined;
    releaseOnAbort?: () => void;
  };
  let launchEpoch = 0;
  let launch: Launch | undefined;
  let snapshot: DevtoolsSnapshot<C> = { status: "idle" };
  let acknowledgedIdentity: string | undefined;
  let ready:
    | { identity: string; resolve(): void; reject(error: Error): void }
    | undefined;
  function publish(next: DevtoolsSnapshot<C>) {
    snapshot = Object.freeze(next);
    for (const listener of listeners) listener();
  }
  function current() {
    if (stopped || owner.signal.aborted || resources.signal.aborted)
      throw Error("E_CANCELLED");
    const value = resources.captureCurrent();
    if (
      canonicalJson(value.identity) !== stableIdentity ||
      value.fence.bootId !== initial.fence.bootId ||
      value.fence.realmId !== initial.fence.realmId
    )
      throw Error("E_DEBUG_CALLER_REALM");
    return value;
  }
  function assertLaunch(value: Launch) {
    current();
    if (
      launch !== value ||
      value.epoch !== launchEpoch ||
      value.parentSignal.aborted ||
      value.executionSignal?.aborted ||
      session?.sessionId !== value.sessionId ||
      session?.moduleId !== value.moduleId
    )
      throw Error("E_CANCELLED");
  }
  async function cancelSelection(value: Launch) {
    if (!value.selection || value.confirmed) return;
    if (!value.cancellation) {
      const selected = value.selection;
      value.cancellation = track(
        installer.cancelLaunch(
          value.namespace,
          selected.artifactId,
          selected.launchGeneration,
        ),
      );
    }
    await value.cancellation;
  }
  function releaseScripts(value: Launch) {
    value.scriptURLs = undefined;
    registry.releaseOwner(value.registryOwner);
    if (value.releaseOnAbort)
      value.parentSignal.removeEventListener("abort", value.releaseOnAbort);
  }
  function selectedLaunch(namespace: string, sessionId: string) {
    const value = launch;
    if (
      !value ||
      value.namespace !== namespace ||
      value.sessionId !== sessionId
    )
      throw Error("E_DEBUG_NO_LAUNCH");
    assertLaunch(value);
    if (!value.selection) throw Error("E_DEBUG_NO_LAUNCH");
    return value;
  }
  function track<T>(promise: Promise<T>) {
    pending.add(promise);
    void promise.finally(() => pending.delete(promise)).catch(() => {});
    return promise;
  }
  function request(extra: Record<string, unknown> = {}) {
    const value = current();
    return {
      protocolVersion: 3,
      identity: value.identity,
      fence: value.fence,
      ...extra,
    };
  }
  async function command(
    operation: string,
    extra: Record<string, unknown>,
    status: string,
  ) {
    const input = request(extra);
    const raw = await track(options.native.commandV3(operation, input));
    current();
    const reply = raw as Record<string, unknown>;
    if (
      reply?.protocolVersion !== 2 ||
      reply.status !== status ||
      canonicalJson(reply.identity) !== stableIdentity
    )
      throw Error("E_DEBUG_RECEIPT");
    for (const key of [
      "namespace",
      "debugSessionId",
      "stage",
      "journal",
      "target",
      "quarantine",
    ])
      if (key in extra && reply[key] !== extra[key])
        throw Error("E_DEBUG_RECEIPT");
  }
  function sessionInput(namespace: string) {
    const match =
      /^debug\/([A-Za-z0-9][A-Za-z0-9._-]*)\/([A-Za-z0-9][A-Za-z0-9._-]*)$/.exec(
        namespace,
      );
    if (
      !match ||
      !session ||
      session.sessionId !== match[1] ||
      session.moduleId !== match[2]
    )
      throw Error("E_DEBUG_NAMESPACE");
    return { namespace, debugSessionId: match[1], moduleId: match[2] };
  }
  async function file<T>(
    operation: string,
    input: Record<string, unknown>,
  ): Promise<T> {
    const result = await track(
      options.native.moduleFileV3(
        request({ operation, moduleLockToken: lock ?? null, ...input }),
      ),
    );
    current();
    return result as T;
  }
  const files: NativeModuleFileBinding & {
    fileUrl(path: string): Promise<string>;
  } = {
    async acquireModuleLock(name, timeout) {
      current();
      if (lock) throw Error("E_MODULE_LOCK_REENTRY");
      const token = await options.files.acquireModuleLock(name, timeout);
      lock = token;
      try {
        current();
      } catch (error) {
        await options.files.releaseModuleLock(token);
        lock = undefined;
        throw error;
      }
      return token;
    },
    async releaseModuleLock(token) {
      if (token !== lock) throw Error("E_MODULE_LOCK");
      try {
        await options.files.releaseModuleLock(token);
      } finally {
        lock = undefined;
      }
    },
    inspectFile: (path) => file("inspectFile", { path }),
    listChildren: (path) => file("listChildren", { path }),
    mkdir: (path) => file("mkdir", { path }),
    removeTree: (path) => file("removeTree", { path }),
    moveDirectory: (source, target) =>
      file("moveDirectory", { source, target }),
    readText: (path) => file("readText", { path }),
    writeTextAtomic: (path, text) => file("writeTextAtomic", { path, text }),
    async fileUrl(path) {
      const value = launch;
      if (!value) throw Error("E_DEBUG_NO_LAUNCH");
      assertLaunch(value);
      const url = value.scriptURLs?.[path];
      if (!url) throw Error("E_DEBUG_SCRIPT_OWNER");
      return url;
    },
  };
  const storage = new NativeModuleStorage(
    files,
    () => `debug-v2-${Date.now()}-${++sequence}`,
    {
      beforeCreateStage: (namespace, stage) =>
        command("stage", { ...sessionInput(namespace), stage }, "registered"),
      beforeCreateRepair: (namespace, registration) =>
        command(
          "repair",
          { ...sessionInput(namespace), ...registration },
          "registered",
        ),
    },
  );
  async function network(url: string) {
    current();
    const origin = new URL(url).origin;
    if (
      ![
        ...config.trustedSessionOrigins,
        ...config.trustedArtifactOrigins,
      ].includes(origin)
    )
      throw Error("E_DEBUG_ORIGIN");
    let value = networks.get(origin);
    if (!value) {
      value = createFencedNativeSessionNetworkProviderV3(options.network, {
        appId: config.appId,
        environment: initial.identity.environment,
        baseUrl: origin + "/",
        moduleId: owner.identity.moduleId,
        sessionId: owner.identity.sessionId,
        digest,
        allowInsecureHttp: config.allowLoopbackHttp,
        maxResponseBytes: 1048576,
      }).then((provider) => resources.ownNetwork(provider));
      networks.set(origin, value);
    }
    const result = await value;
    current();
    return result;
  }
  const installer = new ModuleInstaller({
    storage,
    host: config.host,
    validate: createPortableManifestValidator(digest),
    verifier: createNativeSignatureVerifier(
      options.security,
      config.artifactPublicKeys,
    ),
    downloader: {
      async download(input) {
        const match =
          /^(staging\/modules-debug-v2-[A-Za-z0-9][A-Za-z0-9._-]*)\/(.+)$/.exec(
            input.destinationHandle,
          );
        if (!match || !session || !lock) throw Error("E_DEBUG_TRANSFER_OWNER");
        const value = await network(input.url);
        const transfer = await value.downloader.downloadWithResult({
          ...input,
          authentication: "none",
        });
        try {
          if (input.signal.aborted) throw Error("E_CANCELLED");
          const received = (await options.native.receiveTransferV3(
            request({
              ...sessionInput(`debug/${session.sessionId}/${session.moduleId}`),
              stage: match[1],
              relativePath: match[2],
              transferHandle: transfer.handle,
              moduleLockToken: lock,
            }),
          )) as { size: number; sha256: string };
          current();
          if (
            received.size !== transfer.size ||
            received.sha256 !== transfer.sha256
          )
            throw Error("E_DEBUG_TRANSFER_RECEIPT");
        } finally {
          await value.releaseTransfer(transfer.handle);
        }
      },
    },
  });
  const local = new RepackLocalRuntime({
    scriptManager: options.scriptManager,
    federation: options.federation,
    files,
    hasExecutedRemote: (id) =>
      Boolean((globalThis as Record<string, unknown>)[id]),
    fetchRemote: async () => {
      throw Error("E_DEBUG_UNREGISTERED_FETCH");
    },
  });
  const controller = new DebugSessionController({
    host: {
      appId: config.appId,
      enabled: true,
      platform: config.host.platform,
      runtimeId: config.host.runtimeId,
      sdkVersion: config.sdkVersion,
    },
    owner,
    requestTimeoutMs: DEBUG_REQUEST_TIMEOUT_MS,
    allowHttp: config.allowLoopbackHttp,
    trustedSessionOrigins: config.trustedSessionOrigins,
    trustedArtifactOrigins: config.trustedArtifactOrigins,
    identityOwnership: {
      beforeResolve: async () => {
        current();
        await command("prepare", {}, "prepared");
      },
      beforeInstall: async (value, namespace, signal) => {
        session = value;
        if (!Object.hasOwn(config.identities, value.moduleId))
          throw Error("E_DEBUG_MODULE_UNDECLARED");
        await command(
          "register",
          { ...sessionInput(namespace), owner: owner.identity },
          "registered",
        );
        if (signal.aborted) throw Error("E_CANCELLED");
        publish({ status: "installing" });
      },
      beforeExecute: async (value, namespace) => {
        if (value.sessionId !== session?.sessionId)
          throw Error("E_DEBUG_SESSION");
        await command("executing", sessionInput(namespace), "executing");
      },
    },
    fetchJson: async (url, signal) => {
      const runtime = await network(url);
      const result = await track(
        runtime.client.request<string>(
          { path: url, responseType: "text", auth: false },
          { signal, timeoutMs: DEBUG_REQUEST_TIMEOUT_MS },
        ).promise,
      );
      current();
      if (
        result.status !== 200 ||
        typeof result.data !== "string" ||
        result.data.length > 1048576
      )
        throw Error("E_DEBUG_RESPONSE");
      return { url, value: JSON.parse(result.data) as unknown };
    },
    artifactBaseUrl: (value) => {
      const url = config.artifactBaseUrls[value.moduleId];
      if (!url) throw Error("E_DEBUG_MODULE_UNDECLARED");
      return url;
    },
    install: (artifact, base, options) =>
      track(installer.install(artifact, base, options)),
    prepareExecution: async ({ namespace, session: active, signal }) => {
      if (launch) releaseScripts(launch);
      const value: Launch = {
        epoch: ++launchEpoch,
        namespace,
        sessionId: active.sessionId,
        moduleId: active.moduleId,
        parentSignal: signal,
        confirmed: false,
        registryOwner: {},
        scriptURLs: undefined,
      };
      launch = value;
      value.releaseOnAbort = () => releaseScripts(value);
      signal.addEventListener("abort", value.releaseOnAbort, { once: true });
      assertLaunch(value);
      try {
        // Capture a late native receipt before checking cancellation so its
        // exact ticket can be cancelled once, without binding or executing it.
        const selected = await track(installer.beginLaunch(namespace));
        if (selected) value.selection = selected;
        assertLaunch(value);
        if (!selected) throw Error("E_DEBUG_NO_LAUNCH");
        const directory = await track(
          storage.installedHandle(namespace, selected.artifactId),
        );
        assertLaunch(value);
        safePath(directory);
        const prefix = `installed/${namespace}/${selected.artifactId.slice(7)}`;
        if (directory !== prefix) throw Error("E_DEBUG_SCRIPT_OWNER");
        const scripts = selected.manifest.files
          .map((entry) => safePath(entry.path))
          .filter((path) => path.endsWith(".js") || path.endsWith(".bundle"));
        if (!scripts.includes(safePath(selected.manifest.entry)))
          throw Error("E_DEBUG_SCRIPT_OWNER");
        const urls: Record<string, string> = Object.create(null);
        const minted = new Set<string>();
        for (const relative of scripts) {
          assertLaunch(value);
          const path = `${directory}/${relative}`;
          const url = await file<string>("fileUrl", { path });
          assertLaunch(value);
          if (
            !url.startsWith("file:///") ||
            new URL(url).search ||
            new URL(url).hash ||
            minted.has(url)
          )
            throw Error("E_DEBUG_SCRIPT_OWNER");
          minted.add(url);
          urls[path] = url;
        }
        // Addresses only: publish the complete launch-local map at once. Every
        // actual evaluation still checks fresh native Current and signed bytes.
        value.scriptURLs = Object.freeze(urls);
        for (const relative of scripts) {
          const path = `${directory}/${relative}`;
          const url = urls[path]!;
          registry.set(url, {
            owner: value.registryOwner,
            run() {
              assertLaunch(value);
              if (!value.executionSignal) throw Error("E_DEBUG_NO_EXECUTION");
              if (value.scriptURLs?.[path] !== url)
                throw Error("E_DEBUG_SCRIPT_OWNER");
              sessionInput(namespace);
              return options.native.evaluateScriptV3(
                request({
                  ...sessionInput(namespace),
                  artifactId: selected.artifactId,
                  relativePath: relative,
                }),
              );
            },
          });
        }
        await track(local.bind(selected.manifest, directory));
        assertLaunch(value);
      } catch (error) {
        releaseScripts(value);
        await cancelSelection(value);
        throw error;
      }
    },
    execute: async ({ namespace, session: active, signal }) => {
      const value = selectedLaunch(namespace, active.sessionId);
      value.executionSignal = signal;
      assertLaunch(value);
      try {
        const declared = config.identities[active.moduleId]!;
        // This is the first JS execution dispatch. Neither preparation nor a
        // late receipt is permitted to start it after this launch was aborted.
        assertLaunch(value);
        publish({ status: "executing" });
        const remote = await track(
          options.loadRemote(`${active.moduleId}/${declared.expose.slice(2)}`),
        );
        assertLaunch(value);
        if (!remote || remote.foundationModuleIdentity !== declared.identity)
          throw Error("E_DEBUG_MODULE_IDENTITY");
        acknowledgedIdentity = undefined;
        await new Promise<void>((resolve, reject) => {
          const abort = () => {
            ready = undefined;
            reject(Error("E_CANCELLED"));
          };
          signal.addEventListener("abort", abort, { once: true });
          if (signal.aborted) {
            abort();
            return;
          }
          ready = {
            identity: declared.identity,
            resolve() {
              signal.removeEventListener("abort", abort);
              resolve();
            },
            reject(error) {
              signal.removeEventListener("abort", abort);
              reject(error);
            },
          };
          publish({
            status: "executing",
            component: remote.default,
            expectedIdentity: declared.identity,
          });
        });
        assertLaunch(value);
      } catch (error) {
        releaseScripts(value);
        await cancelSelection(value);
        throw error;
      }
    },
    confirmExecution: async ({ namespace, session: active, signal }) => {
      const value = selectedLaunch(namespace, active.sessionId);
      const selected = value.selection!;
      try {
        assertLaunch(value);
        await track(
          installer.markHealthy(
            namespace,
            selected.artifactId,
            selected.launchGeneration,
            { signal },
          ),
        );
        // The native write may have committed before an abort. Keep its real
        // receipt, but never publish an active component after cancellation.
        value.confirmed = true;
        assertLaunch(value);
        publish({ ...snapshot, status: "active" });
      } catch (error) {
        releaseScripts(value);
        await cancelSelection(value);
        throw error;
      }
    },
    cleanup: async (namespace) => {
      ready?.reject(Error("E_CANCELLED"));
      ready = undefined;
      publish({
        status: "closed",
        ...(snapshot.errorCode ? { errorCode: snapshot.errorCode } : {}),
        ...(snapshot.phase ? { phase: snapshot.phase } : {}),
        ...(snapshot.causeCode ? { causeCode: snapshot.causeCode } : {}),
      });
      const value = launch;
      if (value?.namespace === namespace && value.parentSignal.aborted) {
        releaseScripts(value);
        await cancelSelection(value);
      }
      await Promise.allSettled([...pending]);
    },
    // Executed JS is never treated as unloadable. Current must still be valid to mint a reload task.
    reload: async () => {
      try {
        current();
        await debug.reload();
      } catch {
        throw new DebugControllerError("reload-required");
      }
    },
  });
  function close(reason: "exit" | "failed" = "exit"): Promise<void> {
    if (networkClosing) return networkClosing;
    const closing = (async () => {
      try {
        if (launch) releaseScripts(launch);
        await controller.close(reason);
      } finally {
        // An observer timeout can settle client.promise before requestV3 or
        // its cancel ACK. Dispose owns those original promises; a new origin
        // runtime must not start while this close is still pending. Native
        // flights retain physical callback/descriptor ownership independently.
        const runtimes = [...networks.values()];
        const drains = await Promise.allSettled(
          runtimes.map(async (value) => (await value).dispose()),
        );
        const failed = drains.find((result) => result.status === "rejected");
        if (failed?.status === "rejected") throw failed.reason;
        networks.clear();
      }
    })();
    networkClosing = closing;
    void closing.then(
      () => {
        if (networkClosing === closing) networkClosing = undefined;
      },
      () => {
        // A failed drain remains a barrier to positive work. Reopening cannot
        // turn a failed close into an unobserved replacement runtime.
      },
    );
    return closing;
  }
  async function dispose() {
    if (disposing) return disposing;
    disposing = (async () => {
      // Abort jobs before waiting, retaining the actual close result rather than inventing a drain ACK.
      owner.dispose();
      ready?.reject(Error("E_CANCELLED"));
      ready = undefined;
      try {
        await close();
      } finally {
        await Promise.allSettled([...pending, ...actions]);
        const drains = await Promise.allSettled(
          [...networks.values()].map(async (value) => {
            const runtime = await value;
            await runtime.dispose();
          }),
        );
        const failed = drains.find((result) => result.status === "rejected");
        if (failed?.status === "rejected") throw failed.reason;
        if (launch) releaseScripts(launch);
        stopped = true;
        debug.dispose();
        publish({ status: "disposed" });
        listeners.clear();
      }
    })();
    return disposing;
  }
  const owned = resources.ownDisposable({ dispose });
  return Object.freeze({
    snapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async open(link: string) {
      await networkClosing;
      current();
      publish({ status: "resolving" });
      let flight: ReturnType<typeof controller.open> | undefined;
      try {
        const running = controller.open(link);
        flight = running;
        actions.add(running);
        void running.finally(() => actions.delete(running)).catch(() => {});
        const result = await running;
        publish({ ...snapshot, status: result.status });
        return result;
      } catch (error) {
        const failure = controller.snapshot();
        const code =
          error instanceof DebugControllerError
            ? error.code
            : failure.errorCode;
        const errorCode =
          code && controllerFailureCodes.has(code) ? code : "session-rejected";
        const bounded = new DebugControllerError(
          errorCode,
          error instanceof DebugControllerError
            ? { phase: error.phase, causeCode: error.causeCode }
            : {},
        );
        const diagnostic = {
          ...(bounded.phase ? { phase: bounded.phase } : {}),
          ...(bounded.causeCode ? { causeCode: bounded.causeCode } : {}),
        };
        if (!flight || !reportedFailures.has(flight)) {
          if (flight) reportedFailures.add(flight);
          try {
            console.debug(
              "FoundationDebugFailure " +
                JSON.stringify({ errorCode, ...diagnostic }),
            );
          } catch {
            // Diagnostics cannot replace the original close/drain outcome.
          }
        }
        // Publish only the existing bounded diagnostic before cleanup can
        // initiate a real RN reload and destroy this JS realm.
        publish({ status: "error", errorCode, ...diagnostic });
        try {
          await close("failed");
        } catch {
          publish({
            status: "reload-required",
            errorCode: "reload-required",
            ...diagnostic,
          });
          throw new DebugControllerError("reload-required", diagnostic);
        }
        publish({
          status: controller.snapshot().status,
          errorCode,
          ...diagnostic,
        });
        throw error instanceof DebugControllerError && error.code === errorCode
          ? error
          : new DebugControllerError(errorCode, diagnostic);
      }
    },
    async scan() {
      current();
      return this.open(await debug.scan());
    },
    async close() {
      return close();
    },
    ready(identity: string) {
      if (!launch) throw Error("E_DEBUG_NO_LAUNCH");
      assertLaunch(launch);
      if (!ready && acknowledgedIdentity === identity) return;
      if (!ready || ready.identity !== identity)
        throw Error("E_DEBUG_MODULE_IDENTITY");
      const selected = ready;
      acknowledgedIdentity = identity;
      ready = undefined;
      selected.resolve();
    },
    fail() {
      if (launch) releaseScripts(launch);
      ready?.reject(Error("E_DEBUG_RENDER_FAILED"));
      ready = undefined;
      publish({ status: "error", errorCode: "render-failed" });
      const closing = close("failed");
      actions.add(closing);
      void closing
        .catch(() =>
          publish({ status: "reload-required", errorCode: "reload-required" }),
        )
        .finally(() => actions.delete(closing));
    },
    canRender() {
      try {
        if (!launch) return false;
        assertLaunch(launch);
        return (
          !!snapshot.component &&
          (snapshot.status === "executing" || snapshot.status === "active")
        );
      } catch {
        return false;
      }
    },
    dispose: () => owned.dispose(),
  });
}
