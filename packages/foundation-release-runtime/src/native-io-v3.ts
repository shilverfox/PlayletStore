import type {
  NativeReleaseSessionBindingV3,
  NativeReleaseNetworkBindingV3,
  ReleaseRuntimeV3,
  ReleaseFileOperationV3,
  ReleaseFileArgsV3,
  ReleaseFileValueV3,
  ReleaseCurrentV3,
} from "@foundation/native-session/release-v3";
import type { NativeModuleFileBinding } from "@foundation/module-runtime/native-storage";
import type { NetworkTransport } from "@foundation/network";
import type { NativeNetworkBindingV3 } from "@foundation/native-network/v3";
import type { ReleaseDownloaderFactory } from "./native-installer.ts";
import type { ReleaseHostLaunch } from "./host-controller.ts";
import type {
  NetworkCurrentV3,
  NetworkRuntimeV3,
  FencedNativeSessionNetworkProviderV3,
} from "@foundation/native-network/v3";

import { createFencedNativeSessionNetworkProviderV3 } from "@foundation/native-network/v3";

export type ReleaseNativeFiles = NativeModuleFileBinding & {
  fileUrl(path: string): Promise<string>;
};
export type ReleaseNativeIO = Readonly<{
  protocolVersion: 2 | 3;
  files: ReleaseNativeFiles;
  network: NetworkTransport & { dispose(): Promise<void> };
  createDownloader: ReleaseDownloaderFactory;
  stageId(): string;
  executionFiles(
    launch: ReleaseHostLaunch,
    context: { signal: AbortSignal; checkpoint(): void },
  ): Pick<ReleaseNativeFiles, "fileUrl" | "readText">;
}>;
export type ReleaseNativeResourcesV3 = Readonly<{
  identity: NetworkCurrentV3["identity"];
  signal: AbortSignal;
  captureCurrent(): NetworkCurrentV3;
  ownNetwork(
    provider: FencedNativeSessionNetworkProviderV3,
  ): Promise<NetworkRuntimeV3>;
}>;
export type ReleaseNativeScriptManager = {
  hooks: {
    load(
      hook: (input: {
        script: { locator: { url: string } };
        loadScript(): Promise<unknown>;
      }) => Promise<boolean>,
    ): void;
  };
};
type ScriptLoad = { owner: object; run(): boolean };
const managers = new WeakMap<
  ReleaseNativeScriptManager,
  Map<string, ScriptLoad>
>();
let instance = 0;
function releaseCurrent(value: NetworkCurrentV3): ReleaseCurrentV3 {
  const environment = value.identity.environment;
  if (
    value.protocolVersion !== 3 ||
    !["development", "staging", "production"].includes(environment) ||
    value.fence.environment !== environment
  )
    throw new Error("release-native-current");
  return { ...value, fence: { ...value.fence, environment } };
}
function hookScripts(manager: ReleaseNativeScriptManager) {
  const existing = managers.get(manager);
  if (existing) return existing;
  const scriptLoads = new Map<string, ScriptLoad>();
  manager.hooks.load(async ({ script, loadScript }) => {
    const owned = scriptLoads.get(script.locator.url);
    if (owned) {
      if (owned.run() !== true)
        throw new Error("release-native-script-rejected");
      return true;
    }
    let path = "";
    try {
      path = decodeURIComponent(
        new URL(script.locator.url).pathname,
      ).toLowerCase();
    } catch {}
    if (
      script.locator.url.startsWith("file:") &&
      path.includes("/foundation/installed/release/")
    )
      throw new Error("release-native-script-unregistered");
    await loadScript();
    return true;
  });
  managers.set(manager, scriptLoads);
  return scriptLoads;
}
function exact(
  value: unknown,
  keys: string[],
): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).sort().join("|") !== [...keys].sort().join("|")
  )
    throw new Error("release-native-protocol");
}

/** Production code is public immutable cache; identity-owned IO still requires
 * fresh native Current and the same opaque runtime on every dispatch. */
export async function createReleaseNativeIOV3(options: {
  resources: ReleaseNativeResourcesV3;
  native: NativeReleaseSessionBindingV3;
  network: NativeNetworkBindingV3 & NativeReleaseNetworkBindingV3;
  locks: Pick<
    NativeModuleFileBinding,
    "acquireModuleLock" | "releaseModuleLock"
  >;
  scriptManager: ReleaseNativeScriptManager;
  digest(text: string): Promise<string>;
  scopeKey: string;
  origin: string;
  internalHost: boolean;
  signal: AbortSignal;
}): Promise<ReleaseNativeIO> {
  const { native, network, locks } = options;
  const scriptLoads = hookScripts(options.scriptManager);
  for (const key of [
    "openReleaseRuntimeV3",
    "closeReleaseRuntimeV3",
    "releaseModuleFileV3",
    "receiveReleaseTransferV3",
    "evaluateReleaseScriptV3",
  ] as const)
    if (typeof native?.[key] !== "function")
      throw new Error("release-native-v3-required");
  for (const key of [
    "downloadReleaseV3",
    "cancelAndDrainReleaseTaskV3",
  ] as const)
    if (typeof network?.[key] !== "function")
      throw new Error("release-native-v3-required");
  const owned = options.resources;
  const opened = await native.openReleaseRuntimeV3({
    protocolVersion: 3,
    current: releaseCurrent(owned.captureCurrent()),
  });
  exact(opened, ["protocolVersion", "runtimeToken", "sessionId"]);
  if (
    opened.protocolVersion !== 3 ||
    typeof opened.runtimeToken !== "string" ||
    !/^rel3:[a-f0-9-]{36}$/i.test(opened.runtimeToken) ||
    typeof opened.sessionId !== "string" ||
    !/^[a-f0-9-]{36}$/i.test(opened.sessionId)
  )
    throw new Error("release-native-runtime-rejected");
  const runtime = opened as ReleaseRuntimeV3;
  const scriptOwner = {};
  const held = new Map<string, string>();
  const tokenNames = new Map<string, string>();
  const tag = `release-${Date.now()}-${++instance}`;
  let sequence = 0;
  let closed = false;
  let disposal: Promise<void> | undefined;
  const transports = new Map<
    string,
    Promise<Awaited<ReturnType<typeof owned.ownNetwork>>>
  >();
  const guard = () => {
    if (closed || options.signal.aborted || owned.signal.aborted)
      throw new Error("release-native-closed");
    return releaseCurrent(owned.captureCurrent());
  };
  const moduleToken = () => held.get("foundation-modules") ?? null;
  const file = async <O extends ReleaseFileOperationV3>(
    operation: O,
    args: ReleaseFileArgsV3<O>,
  ): Promise<ReleaseFileValueV3<O>> => {
    const path = "path" in args ? args.path : args.source;
    const name = path.startsWith("pointers/release-combos/")
      ? `rc-${options.scopeKey.slice(0, 60)}`
      : "foundation-modules";
    const reply = await native.releaseModuleFileV3({
      protocolVersion: 3,
      runtimeToken: runtime.runtimeToken,
      current: guard(),
      moduleLockToken: held.get(name) ?? null,
      operation,
      args,
    });
    guard();
    exact(reply, ["protocolVersion", "value"]);
    if (reply.protocolVersion !== 3) throw new Error("release-native-protocol");
    return reply.value as ReleaseFileValueV3<O>;
  };
  const files: ReleaseNativeFiles = {
    async acquireModuleLock(name, timeoutMs) {
      guard();
      const token = await locks.acquireModuleLock(name, timeoutMs);
      try {
        guard();
        if (!token || tokenNames.has(token) || held.has(name))
          throw new Error("release-lock-owner");
        held.set(name, token);
        tokenNames.set(token, name);
        return token;
      } catch (error) {
        await locks.releaseModuleLock(token);
        throw error;
      }
    },
    async releaseModuleLock(token) {
      const name = tokenNames.get(token);
      if (!name || held.get(name) !== token)
        throw new Error("release-lock-owner");
      // Negative release remains possible after the identity or runtime closes.
      await locks.releaseModuleLock(token);
      held.delete(name);
      tokenNames.delete(token);
    },
    listChildren: async (path) => [...(await file("listChildren", { path }))],
    mkdir: async (path) => {
      await file("mkdir", { path });
    },
    removeTree: async (path) => {
      await file("removeTree", { path });
    },
    moveDirectory: async (source, target) => {
      await file("moveDirectory", { source, target });
    },
    readText: (path) => file("readText", { path }),
    writeTextAtomic: async (path, text) => {
      await file("writeTextAtomic", { path, text });
    },
    inspectFile: (path) => file("inspectFile", { path }),
    fileUrl: (path) => file("fileUrl", { path }),
  };
  const close = () => {
    disposal ??= (async () => {
      closed = true;
      for (const [url, load] of scriptLoads)
        if (load.owner === scriptOwner) scriptLoads.delete(url);
      const results = await Promise.allSettled([
        native
          .closeReleaseRuntimeV3({
            protocolVersion: 3,
            runtimeToken: runtime.runtimeToken,
          })
          .then((reply) => {
            exact(reply, ["protocolVersion", "runtimeToken", "status"]);
            if (
              reply.protocolVersion !== 3 ||
              reply.runtimeToken !== runtime.runtimeToken ||
              reply.status !== "closed"
            )
              throw new Error("release-native-drain-unconfirmed");
          }),
        ...[...transports.values()].map((p) =>
          p.then(
            (value) => value.dispose(),
            () => {},
          ),
        ),
      ]);
      if (results.some((r) => r.status === "rejected"))
        throw new Error("release-native-drain-incomplete");
    })();
    return disposal;
  };
  try {
    guard();
    const networkFor = (origin: URL) => {
      let pending = transports.get(origin.origin);
      if (!pending) {
        if (transports.size >= 8) throw new Error("release-origin-limit");
        pending = (async () => {
          const insecure =
            options.internalHost &&
            origin.protocol === "http:" &&
            ["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname);
          const provider = await createFencedNativeSessionNetworkProviderV3(
            network,
            {
              appId: owned.identity.appId,
              environment: owned.identity.environment,
              moduleId: "host-release",
              sessionId: runtime.sessionId,
              baseUrl: origin.origin + "/",
              credentialMode: "host-control",
              allowInsecureHttp: insecure,
              digest: options.digest,
              maxResponseBytes: 1_048_576,
            },
          );
          guard();
          const transport = await owned.ownNetwork(provider);
          if (closed || options.signal.aborted || owned.signal.aborted) {
            await transport.dispose();
            throw new Error("release-native-closed");
          }
          return transport;
        })();
        transports.set(origin.origin, pending);
      }
      return pending;
    };
    const send: ReleaseNativeIO["network"] = Object.assign(
      async (request: Parameters<NetworkTransport>[0], signal: AbortSignal) => {
        guard();
        if (request.nativeSession)
          throw new Error("release-session-token-forbidden");
        const url = new URL(request.url);
        if (url.username || url.password || url.hash)
          throw new Error("release-control-url");
        const transport = await networkFor(url);
        guard();
        const result = await transport.client.request<string>(
          {
            path: url.pathname + url.search,
            method: request.method,
            headers: request.headers,
            ...(request.body === undefined ? {} : { body: request.body }),
            auth: false,
            responseType: "text",
            retry: { maxRetries: 0, baseDelayMs: 1 },
          },
          { signal },
        ).promise;
        guard();
        return {
          status: result.status,
          headers: result.headers,
          bodyText: result.data,
        };
      },
      { dispose: close },
    );
    const createDownloader: ReleaseDownloaderFactory = (context) => {
      const taskId = `${tag}-task-${++sequence}`;
      const requestId = `${tag}-request-${++sequence}`;
      let submitted = false;
      let flight: Promise<void> | undefined;
      let settlement: Promise<void> | undefined;
      let closing = false;
      const settle = () => {
        settlement ??= (async () => {
          closing = true;
          if (!submitted) return;
          const reply = await network.cancelAndDrainReleaseTaskV3({
            protocolVersion: 3,
            runtimeToken: runtime.runtimeToken,
            taskId,
          });
          exact(reply, ["protocolVersion", "taskId", "status"]);
          if (
            reply.protocolVersion !== 3 ||
            reply.taskId !== taskId ||
            reply.status !== "settled"
          )
            throw new Error("release-task-drain-unconfirmed");
        })();
        return settlement;
      };
      return {
        download(input) {
          if (flight || closing)
            return Promise.reject(new Error("release-transfer-reused"));
          flight = (async () => {
            const match =
              /^(staging\/modules-release-v3-[A-Za-z0-9][A-Za-z0-9._-]*)\/(.+)$/.exec(
                input.destinationHandle,
              );
            const lease = moduleToken();
            guard();
            if (
              !lease ||
              !match ||
              match[2] !== context.file.path ||
              input.url !== context.grant.url ||
              input.expectedSize !== context.file.size ||
              input.signal.aborted ||
              context.signal.aborted
            )
              throw new Error("release-transfer-owner");
            const stage = match[1];
            if (!stage) throw new Error("release-transfer-owner");
            const abort = () => {
              void settle().catch(() => {});
            };
            input.signal.addEventListener("abort", abort, { once: true });
            context.signal.addEventListener("abort", abort, { once: true });
            try {
              submitted = true;
              const result = await network.downloadReleaseV3({
                protocolVersion: 3,
                runtimeToken: runtime.runtimeToken,
                current: guard(),
                taskId,
                requestId,
                artifact: context.signedArtifact,
                filePath: context.file.path,
                grant: context.grant,
              });
              guard();
              if (closing || input.signal.aborted || context.signal.aborted)
                throw new Error("release-transfer-cancelled");
              if (
                result.requestId !== requestId ||
                result.size !== context.file.size ||
                result.sha256 !== context.file.sha256 ||
                !result.handle.startsWith("net3:")
              )
                throw new Error("release-transfer-inventory");
              const received = await native.receiveReleaseTransferV3({
                protocolVersion: 3,
                runtimeToken: runtime.runtimeToken,
                current: guard(),
                moduleLockToken: lease,
                stage,
                artifact: context.signedArtifact,
                filePath: context.file.path,
                transferHandle: result.handle,
              });
              guard();
              if (
                received.protocolVersion !== 3 ||
                received.size !== context.file.size ||
                received.sha256 !== context.file.sha256
              )
                throw new Error("release-transfer-publication");
            } finally {
              input.signal.removeEventListener("abort", abort);
              context.signal.removeEventListener("abort", abort);
            }
          })();
          return flight;
        },
        async dispose() {
          await settle();
          if (flight) await flight.catch(() => {});
        },
      };
    };
    return {
      protocolVersion: 3,
      files,
      network: send,
      createDownloader,
      stageId: () => `release-v3-${tag}-${++sequence}`,
      executionFiles(launch, context) {
        return {
          readText: async (path) => {
            context.checkpoint();
            return files.readText(path);
          },
          async fileUrl(path) {
            context.checkpoint();
            if (context.signal.aborted)
              throw new Error("release-execution-cancelled");
            const match =
              /^installed\/(release\/([A-Za-z0-9][A-Za-z0-9._-]*))\/([a-f0-9]{64})\/(.+)$/.exec(
                path,
              );
            if (!match) throw new Error("release-script-namespace");
            const [, namespace, moduleId, artifactHash, relativePath] = match;
            if (!namespace || !moduleId || !artifactHash || !relativePath)
              throw new Error("release-script-namespace");
            const url = await files.fileUrl(path);
            context.checkpoint();
            scriptLoads.set(url, {
              owner: scriptOwner,
              run: () => {
                context.checkpoint();
                if (context.signal.aborted)
                  throw new Error("release-execution-cancelled");
                const accepted = native.evaluateReleaseScriptV3({
                  protocolVersion: 3,
                  runtimeToken: runtime.runtimeToken,
                  current: guard(),
                  moduleLockToken: moduleToken(),
                  launch: {
                    scopeKey: options.scopeKey,
                    releaseId: launch.ticket.releaseId,
                    launchId: launch.ticket.id,
                    generation: launch.ticket.generation,
                    bootId: guard().fence.bootId,
                  },
                  namespace,
                  moduleId,
                  artifactId: `sha256:${artifactHash}`,
                  relativePath,
                });
                context.checkpoint();
                return accepted;
              },
            });
            return url;
          },
        };
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
