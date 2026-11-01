import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { createDebugLink } from "@foundation/debug";
import { DebugControllerError } from "@foundation/debug/controller";
import {
  createDevtoolsController,
  type DevtoolsOptions,
  type NativeDevtoolsConfiguration,
} from "./src/devtools.ts";
const key = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
  .publicKey.export({ type: "spki", format: "der" })
  .toString("base64");
function fixture() {
  let current = {
    protocolVersion: 3 as const,
    identity: {
      installation: "install",
      appId: "org.example.devtools",
      environment: "development" as const,
      accountId: null,
      generation: 0,
    },
    fence: {
      installation: "install",
      bootId: "boot",
      realmId: "realm",
      environment: "development",
      generation: 0,
      revision: 1,
    },
  };
  const config: NativeDevtoolsConfiguration = {
    schemaVersion: 1,
    appId: current.identity.appId,
    sdkVersion: "1.0.0",
    sdkCapabilities: [],
    trustedSessionOrigins: ["https://debug.example"],
    trustedArtifactOrigins: ["https://artifacts.example"],
    artifactBaseUrls: { demo: "https://artifacts.example/demo/" },
    identities: { demo: { identity: "demo:v1", expose: "./App" } },
    allowLoopbackHttp: false,
    artifactPublicKeys: { test: key },
    host: {
      platform: "android",
      engineId: "hermes",
      bundleFormat: "repack-federation-js",
      runtimeId: "r".repeat(64),
      runtimeScope: "build-inputs",
      basePackageFingerprint: "f".repeat(64),
      sdkVersion: "1.0.0",
      sdkCapabilities: [],
      modules: {},
      osApi: 35,
    },
  };
  const calls: { operation: string; input: Record<string, unknown> }[] = [];
  let scans = 0,
    requests = 0,
    networkDrains = 0;
  let disposal: (() => Promise<void>) | undefined;
  const signal = new AbortController();
  let response: () => Promise<string> = async () => "{}";
  const never = async () => {
    throw Error("unexpected IO");
  };
  const network: Record<string, () => Promise<unknown>> = Object.fromEntries(
    [
      "admitIdentityV3",
      "beginIdentityCleanupV3",
      "completeIdentityCleanupV3",
      "inspectRetiredIdentityV3",
      "compactIdentityMetadataV3",
      "requestV3",
      "downloadV3",
      "pickUploadV3",
      "uploadV3",
      "releaseTransferV3",
      "cancel",
      "cancelScope",
    ].map((key) => [key, never]),
  );
  network.getLifecycleCapabilitiesV3 = async () => ({
    protocolVersion: 3,
    domain: "network",
    coverageRetirement: 1,
    recoverableCommit: 1,
    nativeProducerGate: true,
  });
  const options = {
    native: {
      getDevtoolsConfiguration: async () => config,
      getCapabilities: async () => ({
        internalHost: true,
        scan: true,
        reload: true,
        cameraPermission: "granted",
      }),
      scan: async () => {
        scans++;
        return createDebugLink("https://debug.example/session");
      },
      reload: async () => ({ accepted: true as const }),
      cancel: async () => true,
      cancelScope: async () => 1,
      commandV3: async (operation: string, input: Record<string, unknown>) => {
        calls.push({ operation, input });
        return {
          protocolVersion: 2,
          identity: input.identity,
          status: operation === "prepare" ? "prepared" : "registered",
        };
      },
      moduleFileV3: never,
      receiveTransferV3: never,
      evaluateScriptV3: () => {
        throw Error("unexpected evaluate");
      },
    },
    network,
    security: {
      sha256: async (value: string) =>
        createHash("sha256").update(value).digest("hex"),
      verify: async () => true,
    },
    files: { acquireModuleLock: never, releaseModuleLock: never },
    resources: {
      resourceProtocol: 3 as const,
      identity: current.identity,
      signal: signal.signal,
      captureCurrent: () => current,
      async ownNetwork() {
        return {
          client: {
            request() {
              requests++;
              return {
                promise: response().then((data) => ({
                  status: 200,
                  data,
                  headers: {},
                })),
              };
            },
          },
          downloader: { downloadWithResult: never },
          releaseTransfer: never,
          async dispose() {
            networkDrains++;
          },
        };
      },
      ownDisposable(value: { dispose(): Promise<void> }) {
        disposal = value.dispose;
        return value;
      },
    },
    scriptManager: { addResolver() {}, hooks: { load() {} } },
    federation: { registerPlugins() {}, registerRemotes() {} },
    loadRemote: never,
  } as unknown as DevtoolsOptions<object>;
  return {
    options,
    config,
    calls,
    stats: () => ({ scans, requests, networkDrains }),
    setCurrent(value: typeof current) {
      current = value;
    },
    current: () => current,
    respond(value: () => Promise<string>) {
      response = value;
    },
    dispose: () => disposal?.(),
  };
}
function useNativeNetwork(f: ReturnType<typeof fixture>, onCreate = () => {}) {
  // The actual facade-created V3 provider, not the fixture's NetworkClient port.
  f.options.resources = {
    ...f.options.resources,
    ownNetwork: async (provider) => {
      onCreate();
      return provider.create({
        identity: f.current().identity,
        fence: f.current().fence,
        captureCurrent: f.current,
        signal: f.options.resources.signal,
        auth: {
          capture: () => ({
            scopeId: "test",
            generation: 1,
            nativeSession: true,
          }),
          refresh: async () => ({
            scopeId: "test",
            generation: 1,
            nativeSession: true,
          }),
          isCurrent: () => true,
        },
      });
    },
  };
}
test("V3 bridge prepares the full fresh native fence before QR session network IO", async () => {
  const f = fixture();
  const c = await createDevtoolsController(f.options);
  f.setCurrent({
    ...f.current(),
    fence: { ...f.current().fence, revision: 7 },
  });
  await assert.rejects(c.scan());
  assert.equal(c.snapshot().errorCode, "invalid-session");
  assert.equal(f.calls[0]?.operation, "prepare");
  assert.equal((f.calls[0]?.input.fence as { revision: number }).revision, 7);
  assert.equal(f.calls[0]?.input.protocolVersion, 3);
  assert.deepEqual(f.stats(), { scans: 1, requests: 1, networkDrains: 1 });
  await c.dispose();
  assert.equal(f.stats().networkDrains, 1);
});
test("identity or realm changes never silently rebind a Debug controller", async () => {
  for (const field of ["identity", "realm"]) {
    const f = fixture();
    const c = await createDevtoolsController(f.options);
    const old = f.current();
    f.setCurrent(
      field === "identity"
        ? { ...old, identity: { ...old.identity, generation: 1 } }
        : { ...old, fence: { ...old.fence, realmId: "other" } },
    );
    await assert.rejects(c.scan(), /E_DEBUG_CALLER_REALM/);
    assert.equal(f.stats().scans, 0);
    assert.equal(f.stats().requests, 0);
    await c.dispose();
  }
});
test("untrusted paste never gets transport; diagnostics omit URL tokens", async () => {
  const f = fixture();
  const c = await createDevtoolsController(f.options);
  await assert.rejects(
    c.open(createDebugLink("https://evil.example/session?token=secret")),
    (error: unknown) =>
      error instanceof DebugControllerError &&
      error.code === "untrusted-origin",
  );
  assert.equal(f.stats().requests, 0);
  assert.equal(c.snapshot().status, "closed");
  assert.equal(c.snapshot().errorCode, "untrusted-origin");
  assert.doesNotMatch(JSON.stringify(c.snapshot()), /secret|https/);
  await c.dispose();
});
test("beforeResolve native rejection retains only the controller failure code after closing", async () => {
  const f = fixture();
  f.options.native.commandV3 = async () => {
    throw {
      code: "E_PRIVATE",
      message: "https://private.example/?token=secret",
      native: { secret: true },
    };
  };
  const c = await createDevtoolsController(f.options);
  await assert.rejects(
    c.open(createDebugLink("https://debug.example/session")),
    (error: unknown) => {
      assert.ok(error instanceof DebugControllerError);
      assert.equal(error.code, "debug-session-failed");
      assert.doesNotMatch(error.message, /secret|https|E_PRIVATE/);
      return true;
    },
  );
  assert.deepEqual(c.snapshot(), {
    status: "closed",
    errorCode: "debug-session-failed",
    phase: "session-prepare",
  });
  assert.equal(f.stats().requests, 0);
  await c.dispose();
});
test("facade snapshot and original public error retain safe diagnostics", async () => {
  const f = fixture();
  f.options.native.commandV3 = async () => {
    throw Object.assign(Error("https://private.invalid/?token=secret"), {
      code: "E_DEBUG_RECEIPT",
    });
  };
  const controller = await createDevtoolsController(f.options);
  await assert.rejects(
    controller.open(createDebugLink("https://debug.example/session")),
    (error: unknown) => {
      assert(error instanceof DebugControllerError);
      assert.equal(error.code, "debug-session-failed");
      assert.equal(error.phase, "session-prepare");
      assert.equal(error.causeCode, "E_DEBUG_RECEIPT");
      return true;
    },
  );
  assert.deepEqual(controller.snapshot(), {
    status: "closed",
    errorCode: "debug-session-failed",
    phase: "session-prepare",
    causeCode: "E_DEBUG_RECEIPT",
  });
  assert.doesNotMatch(JSON.stringify(controller.snapshot()), /secret|https/);
  await controller.dispose();
});
test("session request rejection preserves its finite code without exposing transport errors", async () => {
  const f = fixture();
  f.respond(async () => {
    throw Error("https://private.example/?token=secret");
  });
  const c = await createDevtoolsController(f.options);
  await assert.rejects(
    c.open(createDebugLink("https://debug.example/session")),
    { code: "debug-session-failed" },
  );
  assert.deepEqual(c.snapshot(), {
    status: "closed",
    errorCode: "debug-session-failed",
    phase: "session-fetch",
  });
  assert.equal(f.stats().requests, 1);
  assert.equal(
    f.stats().networkDrains,
    1,
    "close awaits the actual runtime disposer; this is not a physical FD ACK",
  );
  assert.doesNotMatch(JSON.stringify(c.snapshot()), /secret|https/);
  await c.dispose();
  assert.equal(f.stats().networkDrains, 1);
});
test("arbitrary DebugControllerError code is not published or rethrown as private diagnostics", async () => {
  const f = fixture();
  f.options.native.commandV3 = async () => {
    throw new DebugControllerError("https://private.example/?token=secret");
  };
  const c = await createDevtoolsController(f.options);
  await assert.rejects(
    c.open(createDebugLink("https://debug.example/session")),
    { code: "session-rejected", message: "session-rejected" },
  );
  assert.deepEqual(c.snapshot(), {
    status: "closed",
    errorCode: "session-rejected",
    phase: "session-prepare",
  });
  await c.dispose();
});
test("disposal waits an actual pending session read and drops late results", async () => {
  const f = fixture();
  let release!: (value: string) => void;
  let entered!: () => void;
  const started = new Promise<void>((r) => (entered = r));
  f.respond(() => {
    entered();
    return new Promise<string>((r) => (release = r));
  });
  const c = await createDevtoolsController(f.options);
  const opening = c.open(createDebugLink("https://debug.example/session"));
  const rejected = assert.rejects(opening);
  await started;
  let done = false;
  const ending = c.dispose().then(() => {
    done = true;
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(done, false);
  release("{}");
  await ending;
  await rejected;
  assert.equal(c.snapshot().status, "disposed");
  assert.equal(c.canRender(), false);
});

async function signedBundleFlow(
  t: TestContext,
  failCleanup = false,
  scenario?: {
    pauseAt:
      | "download"
      | "uri"
      | "launch"
      | "bind"
      | "before-evaluate"
      | "health-verify"
      | "health-ack";
    cancel?: boolean;
    advanceOutsideExecutionClock?: boolean;
  },
  observeFailedReload = false,
  throwingLogger = false,
) {
  const loggedFailures: unknown[][] = [];
  if (observeFailedReload)
    t.mock.method(console, "debug", (...args: unknown[]) => {
      loggedFailures.push(args);
      if (throwingLogger)
        throw Error("https://private.example/?token=private-logger-secret");
    });
  let entered!: () => void;
  let resume!: () => void;
  const paused = new Promise<void>((resolve) => (entered = resolve));
  const released = new Promise<void>((resolve) => (resume = resolve));
  let pausedOnce = false;
  let reloadEntered!: () => void;
  let releaseReload!: () => void;
  const reloadStarted = new Promise<void>((resolve) => {
    reloadEntered = resolve;
  });
  const reloadReleased = new Promise<void>((resolve) => {
    releaseReload = resolve;
  });
  async function pause(phase: NonNullable<typeof scenario>["pauseAt"]) {
    if (scenario?.pauseAt === phase && !pausedOnce) {
      pausedOnce = true;
      entered();
      await released;
    }
  }
  if (scenario?.advanceOutsideExecutionClock)
    t.mock.timers.enable({ apis: ["setTimeout"] });
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  const os = await import("node:os");
  const { sign, verify } = await import("node:crypto");
  const { createArtifactManifest } =
    await import("../module-contracts/artifact-manifest.mjs");
  const { canonicalJson } = await import("@foundation/module-runtime");
  const { NodeModuleStorage } =
    await import("../foundation-module-runtime/src/node.ts");
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "foundation-devtools-flow-"),
  );
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const source = path.join(root, "source");
  await fs.mkdir(source);
  await fs.writeFile(
    path.join(source, "demo.container.bundle"),
    "globalThis.__testModule=1;",
  );
  await fs.writeFile(
    path.join(source, "lazy.chunk.bundle"),
    "globalThis.__testLazy=1;",
  );
  await fs.writeFile(
    path.join(source, "mf-manifest.json"),
    JSON.stringify({
      name: "demo",
      metaData: {
        publicPath: "https://artifacts.example/demo/",
        remoteEntry: { name: "demo.container.bundle", path: "" },
      },
      shared: [],
      exposes: [],
    }),
  );
  const f = fixture();
  const fingerprint = "f".repeat(64);
  (f.config.host as any).runtimeId = "android:sha256:" + fingerprint;
  const manifest = createArtifactManifest(source, {
    platform: "android",
    engineId: "hermes",
    bundleFormat: "repack-federation-js",
    runtimeId: f.config.host.runtimeId,
    runtimeScope: "build-inputs",
    basePackageFingerprint: fingerprint,
    moduleId: "demo",
    moduleVersion: "1.0.0",
    buildId: "devtools-flow",
    entry: "demo.container.bundle",
    federationManifest: "mf-manifest.json",
    sdkVersionRange: "*",
    routes: ["App"],
    sdkCapabilities: [],
    dependencies: {},
  });
  const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  (f.config as any).artifactPublicKeys = {
    test: keys.publicKey
      .export({ type: "spki", format: "der" })
      .toString("base64"),
  };
  const signed = {
    manifest,
    signature: {
      algorithm: "ecdsa-p256-sha256",
      keyId: "test",
      value: sign(
        "sha256",
        Buffer.from(canonicalJson(manifest)),
        keys.privateKey,
      ).toString("base64"),
    },
  };
  let confirming = false;
  f.options.security.verify = async (input) => {
    const valid = verify(
      "sha256",
      Buffer.from(input.payload),
      keys.publicKey,
      Buffer.from(input.signature, "base64"),
    );
    if (confirming) await pause("health-verify");
    return valid;
  };
  const actual = new NodeModuleStorage(path.join(root, "foundation"));
  let lock: string | undefined;
  let receives = 0,
    uriMints = 0,
    evaluations = 0,
    healthy = false;
  let launchWrites = 0,
    cancellations = 0,
    loads = 0,
    bindReads = 0,
    reloads = 0;
  const originalReload = f.options.native.reload;
  f.options.native.reload = async (...args) => {
    reloads++;
    if (observeFailedReload) {
      assert.equal(loggedFailures.length, 1);
      const state = controller.snapshot();
      assert.equal(state.phase, "execute");
      assert.equal(state.causeCode, "E_DEBUG_UNAVAILABLE");
      assert.equal(state.errorCode, "debug-session-failed");
      reloadEntered();
      await reloadReleased;
      throw Error("https://private.example/?token=private-reload-secret");
    }
    return originalReload(...args);
  };
  const resolve = (handle: string) => actual.resolve(handle);
  f.options.files.acquireModuleLock = async () => {
    assert.equal(lock, undefined);
    lock = "actual-test-lock";
    return lock;
  };
  f.options.files.releaseModuleLock = async (token) => {
    assert.equal(token, lock);
    lock = undefined;
  };
  f.options.native.commandV3 = async (operation, input) => {
    f.calls.push({ operation, input });
    return {
      protocolVersion: 2,
      identity: input.identity,
      status:
        operation === "prepare"
          ? "prepared"
          : operation === "executing"
            ? "executing"
            : "registered",
      ...Object.fromEntries(
        [
          "namespace",
          "debugSessionId",
          "stage",
          "journal",
          "target",
          "quarantine",
        ]
          .filter((key) => key in input)
          .map((key) => [key, input[key]]),
      ),
    };
  };
  f.options.native.moduleFileV3 = async (input) => {
    const p = input.path as string;
    switch (input.operation) {
      case "mkdir":
        await fs.mkdir(await resolve(p), { recursive: true });
        return;
      case "readText":
        try {
          const text = await fs.readFile(await resolve(p), "utf8");
          if (launchWrites && p.endsWith("/mf-manifest.json")) {
            bindReads++;
            await pause("bind");
          }
          return text;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
          throw error;
        }
      case "writeTextAtomic": {
        assert.equal(input.moduleLockToken, lock);
        const file = await resolve(p);
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, input.text as string);
        if (p.startsWith("pointers/")) {
          const pointer = JSON.parse(input.text as string);
          if (pointer.launching === manifest.artifactId) {
            launchWrites++;
            await pause("launch");
          } else if (
            pointer.current === manifest.artifactId &&
            pointer.launching === null
          ) {
            healthy = true;
            await pause("health-ack");
          } else if (launchWrites && pointer.launching === null)
            cancellations++;
        }
        return;
      }
      case "listChildren":
        return actual.listChildren(p);
      case "inspectFile":
        return actual.inspectFile(p);
      case "moveDirectory": {
        const target = await resolve(input.target as string);
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.rename(await resolve(input.source as string), target);
        return;
      }
      case "removeTree":
        await fs.rm(await resolve(p), { recursive: true, force: true });
        return;
      case "fileUrl": {
        uriMints++;
        const uri = "file://" + (await resolve(p));
        await pause("uri");
        return uri;
      }
      default:
        assert.fail("unexpected operation " + input.operation);
    }
  };
  const transfers = new Map<string, Buffer>();
  let rejectSessionRead = false;
  let transferSequence = 0;
  let resolver: any, hook: any;
  f.options.native.receiveTransferV3 = async (input) => {
    assert.equal(input.moduleLockToken, lock);
    assert.equal(input.namespace, "debug/s1/demo");
    const data = transfers.get(input.transferHandle as string)!;
    assert.ok(data);
    const target = await resolve(input.stage + "/" + input.relativePath);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, data);
    receives++;
    return {
      size: data.length,
      sha256: createHash("sha256").update(data).digest("hex"),
    };
  };
  f.options.resources = {
    ...f.options.resources,
    ownNetwork: async () =>
      ({
        client: {
          request({ path: url }: { path: string }) {
            return {
              promise: rejectSessionRead
                ? Promise.reject(Error("private-session-transport-secret"))
                : Promise.resolve({
                    status: 200,
                    headers: {},
                    data: JSON.stringify(
                      url.includes("envelope")
                        ? signed
                        : {
                            schemaVersion: 1,
                            sessionId: "s1",
                            mode: "bundle",
                            appId: f.config.appId,
                            moduleId: "demo",
                            platform: "android",
                            runtimeId: f.config.host.runtimeId,
                            sdkVersionRange: "*",
                            expiresAt: Date.now() + 60000,
                            entryRoute: "App",
                            artifactManifestUrl:
                              "https://artifacts.example/envelope.json",
                          },
                    ),
                  }),
            };
          },
        },
        downloader: {
          async downloadWithResult(input: { url: string }) {
            await pause("download");
            const file = decodeURIComponent(
              new URL(input.url).pathname.split("/").pop()!,
            );
            const bytes = await fs.readFile(path.join(source, file));
            const handle = "net3:test" + ++transferSequence;
            transfers.set(handle, bytes);
            return {
              handle,
              size: bytes.length,
              sha256: createHash("sha256").update(bytes).digest("hex"),
            };
          },
        },
        async releaseTransfer(handle: string) {
          transfers.delete(handle);
        },
        async dispose() {},
      }) as any,
  };
  f.options.scriptManager = {
    addResolver(value) {
      resolver = value;
    },
    hooks: {
      load(value) {
        hook = value;
      },
    },
  };
  f.options.native.evaluateScriptV3 = (input) => {
    assert.ok(
      ["demo.container.bundle", "lazy.chunk.bundle"].includes(
        input.relativePath as string,
      ),
    );
    assert.equal(
      (input.fence as { revision: number }).revision,
      f.current().fence.revision,
      "cached address must not cache native evaluation authority/fence",
    );
    assert.equal(input.artifactId, manifest.artifactId);
    assert.equal(input.namespace, "debug/s1/demo");
    evaluations++;
    if (observeFailedReload)
      throw Object.assign(
        Error("https://private.example/?token=private-eval-secret"),
        { code: "E_DEBUG_UNAVAILABLE" },
      );
    return true;
  };
  const Component = {};
  f.options.loadRemote = async (expose) => {
    loads++;
    assert.equal(controller.snapshot().status, "executing");
    assert.equal(controller.snapshot().component, undefined);
    assert.equal(controller.canRender(), false);
    assert.equal(
      uriMints,
      2,
      "both signed script addresses were prepared serially before execution",
    );
    const before = uriMints;
    await assert.rejects(
      resolver("metadata", "demo", "prefetch:///mf-manifest.json"),
      /E_DEBUG_SCRIPT_OWNER/,
    );
    assert.equal(
      uriMints,
      before,
      "cache miss cannot call native fileUrl during execution",
    );
    assert.equal(expose, "demo/App");
    const locator = await resolver("demo");
    assert.ok(locator?.url);
    await pause("before-evaluate");
    f.setCurrent({
      ...f.current(),
      fence: { ...f.current().fence, revision: f.current().fence.revision + 1 },
    });
    await hook({
      script: { locator },
      loadScript: async () => assert.fail("generic evaluator bypass"),
    });
    return { default: Component, foundationModuleIdentity: "demo:v1" };
  };
  const controller = await createDevtoolsController(f.options);
  t.after(() => controller.dispose().catch(() => {}));
  let sent = false;
  const observedStates: unknown[] = [];
  const remove = controller.subscribe(() => {
    observedStates.push(controller.snapshot());
    if (observeFailedReload && controller.snapshot().status === "closed")
      assert.equal(loggedFailures.length, 1, "log precedes cleanup snapshot");
    if (controller.snapshot().component && !sent) {
      sent = true;
      queueMicrotask(() => {
        confirming = true;
        controller.ready("demo:v1");
      });
    }
  });
  const opening = controller.scan();
  // Attach rejection before deliberately holding a native receipt.
  const observedOpening = opening.then(
    (value) => ({ value, error: undefined }),
    (error: unknown) => ({ value: undefined, error }),
  );
  if (observeFailedReload) {
    await reloadStarted;
    assert.equal(loggedFailures.length, 1);
    assert.equal(loggedFailures[0]!.length, 1);
    const event = loggedFailures[0]![0];
    assert.equal(typeof event, "string");
    assert.ok((event as string).startsWith("FoundationDebugFailure "));
    assert.deepEqual(
      JSON.parse((event as string).slice("FoundationDebugFailure ".length)),
      {
        errorCode: "debug-session-failed",
        phase: "execute",
        causeCode: "E_DEBUG_UNAVAILABLE",
      },
    );
    assert.doesNotMatch(
      JSON.stringify(loggedFailures),
      /https|private|secret|token|stack|identity|fence/,
    );
    const states = observedStates as {
      status: string;
      errorCode?: string;
      phase?: string;
      causeCode?: string;
    }[];
    const errorIndex = states.findIndex(
      (state) => state.status === "error" && state.phase === "execute",
    );
    const closedIndex = states.findIndex(
      (state) => state.status === "closed" && state.phase === "execute",
    );
    assert.ok(
      errorIndex >= 0 && closedIndex > errorIndex,
      "original failure is observable before cleanup and retained when cleanup closes",
    );
    assert.equal(controller.snapshot().status, "closed");
    assert.equal(controller.canRender(), false);
    assert.equal(healthy, false);
    assert.doesNotMatch(
      JSON.stringify(observedStates),
      /https|private|secret|token|stack/,
    );
    releaseReload();
    const result = await observedOpening;
    assert.ok(result.error instanceof DebugControllerError);
    assert.equal(result.error.code, "reload-required");
    assert.equal(result.error.phase, "execute");
    assert.equal(result.error.causeCode, "E_DEBUG_UNAVAILABLE");
    assert.equal(controller.snapshot().errorCode, "reload-required");
    assert.equal(
      loggedFailures.length,
      1,
      "reload failure is not another event",
    );
    assert.doesNotMatch(
      JSON.stringify(controller.snapshot()),
      /https|private|secret|token|stack/,
    );
    remove();
    await assert.rejects(controller.dispose());
    return;
  }
  if (scenario) {
    await paused;
    if (scenario.pauseAt === "uri") {
      assert.equal(loads, 0);
      assert.equal(evaluations, 0);
      assert.equal(controller.canRender(), false);
      const pendingURI =
        "file://" +
        (await resolve(
          `installed/debug/s1/demo/${manifest.artifactId.slice(7)}/demo.container.bundle`,
        ));
      await assert.rejects(
        hook({
          script: { locator: { url: pendingURI } },
          loadScript: async () =>
            assert.fail("unprepared native script bypass"),
        }),
        /E_NATIVE_SCRIPT_UNREGISTERED/,
      );
    }
    if (scenario.pauseAt === "download") {
      assert.equal(controller.snapshot().status, "installing");
      assert.equal(controller.canRender(), false);
      assert.equal(loads, 0);
      assert.equal(launchWrites, 0);
      assert.equal(healthy, false);
    }
    if (scenario.advanceOutsideExecutionClock) {
      t.mock.timers.tick(16000);
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(
        loads,
        ["launch", "uri"].includes(scenario.pauseAt) ? 0 : 1,
        "preparation and confirmation remain outside the 15s JS execution timer",
      );
      assert.notEqual(
        controller.snapshot().status,
        "active",
        "health ACK must precede active publication",
      );
    }
    if (scenario.cancel) {
      let closed = false;
      const closing = controller.close().then(() => {
        closed = true;
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(
        closed,
        false,
        "close retains the raw callback and native receipt",
      );
      assert.equal(controller.canRender(), false);
      resume();
      await closing;
      const result = await observedOpening;
      assert.ok(result.error, "cancelled launch cannot become active");
      assert.notEqual(controller.snapshot().status, "active");
      assert.equal(launchWrites, 1);
      const executed = [
        "before-evaluate",
        "health-verify",
        "health-ack",
      ].includes(scenario.pauseAt);
      assert.equal(loads, executed ? 1 : 0);
      assert.equal(evaluations, scenario.pauseAt.startsWith("health-") ? 1 : 0);
      assert.equal(
        healthy,
        scenario.pauseAt === "health-ack",
        "only an already-dispatched healthy write may commit",
      );
      assert.equal(
        cancellations,
        scenario.pauseAt === "health-ack" ? 0 : 1,
        "cancel exact launch ticket once",
      );
      assert.equal(
        reloads,
        executed ? 1 : 0,
        "any dispatched execute requires fresh realm even if registry rejected later eval",
      );
      assert.throws(() => controller.ready("demo:v1"), /E_CANCELLED/);
      const oldURI =
        "file://" +
        (await resolve(
          `installed/debug/s1/demo/${manifest.artifactId.slice(7)}/demo.container.bundle`,
        ));
      const mintedBefore = uriMints;
      await assert.rejects(
        hook({
          script: { locator: { url: oldURI } },
          loadScript: async () => assert.fail("cancelled native script bypass"),
        }),
        /E_NATIVE_SCRIPT_UNREGISTERED/,
      );
      assert.equal(uriMints, mintedBefore);
      if (scenario.pauseAt === "uri")
        assert.equal(
          uriMints,
          1,
          "late cancelled URI cannot mint or register remaining scripts",
        );
      remove();
      await controller.dispose();
      return;
    }
    resume();
  }
  const result = await opening;
  assert.equal(result.status, "active");
  assert.equal(controller.snapshot().component, Component);
  assert.equal(controller.canRender(), true);
  assert.equal(receives, manifest.files.length);
  assert.equal(evaluations, 1);
  assert.equal(healthy, true);
  assert.equal(transfers.size, 0);
  remove();
  if (failCleanup) {
    rejectSessionRead = true;
    f.options.native.reload = async () => {
      throw { code: "E_UNAVAILABLE", message: "private-reload-secret" };
    };
    await assert.rejects(
      controller.open(createDebugLink("https://debug.example/next-session")),
      { code: "reload-required" },
    );
    assert.equal(controller.snapshot().status, "reload-required");
    assert.equal(controller.snapshot().errorCode, "reload-required");
    assert.doesNotMatch(
      JSON.stringify(controller.snapshot()),
      /private|secret|https/,
    );
    // A rejected reload barrier is retained; disposal must not invent a successful drain ACK.
    await assert.rejects(controller.dispose());
  } else {
    if (!scenario) {
      const before = uriMints;
      const lazy = await resolver(
        "lazy",
        "demo",
        "prefetch:///lazy.chunk.bundle",
      );
      assert.equal(
        uriMints,
        before,
        "active launch retains prepared lazy addresses",
      );
      f.setCurrent({
        ...f.current(),
        fence: {
          ...f.current().fence,
          revision: f.current().fence.revision + 1,
        },
      });
      await hook({
        script: { locator: lazy },
        loadScript: async () => assert.fail("lazy native evaluator bypass"),
      });
      assert.equal(evaluations, 2);
      await controller.close();
      await assert.rejects(
        hook({
          script: { locator: lazy },
          loadScript: async () =>
            assert.fail("old launch native evaluator bypass"),
        }),
        /E_NATIVE_SCRIPT_UNREGISTERED/,
      );
    } else await controller.close();
    await controller.dispose();
  }
}
test("signed bundle completes native transfer ports, installation, local Federation and mounted readiness", async (t) =>
  signedBundleFlow(t));
test("failed native reload during close takes priority over the earlier session failure", async (t) =>
  signedBundleFlow(t, true));

test("slow native launch preparation does not consume the 15s JS execution budget", async (t) =>
  signedBundleFlow(t, false, {
    pauseAt: "launch",
    advanceOutsideExecutionClock: true,
  }));
test("slow native script URI preparation remains outside fixed 15s execute/ready budget", async (t) =>
  signedBundleFlow(t, false, {
    pauseAt: "uri",
    advanceOutsideExecutionClock: true,
  }));
for (const phase of [
  "launch",
  "uri",
  "bind",
  "before-evaluate",
  "health-verify",
  "health-ack",
] as const)
  test(`cancelled ${phase} waits actual receipt, prevents late execution/health publication`, async (t) =>
    signedBundleFlow(t, false, { pauseAt: phase, cancel: true }));

test("slow native healthy receipt stays outside JS execution timeout and precedes active", async (t) =>
  signedBundleFlow(t, false, {
    pauseAt: "health-ack",
    advanceOutsideExecutionClock: true,
  }));

for (const outcome of ["resolve", "reject"] as const) {
  test(`metadata timeout close and different-origin reopen await raw ${outcome} and cancel ACK`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const f = fixture();
    f.config.trustedSessionOrigins.push("https://other.example");
    let rawResolve!: (value: unknown) => void;
    let rawReject!: (error: Error) => void;
    let acknowledge!: (value: boolean) => void;
    let requestId = "";
    let requests = 0;
    let cancels = 0;
    let runtimes = 0;
    f.options.network.requestV3 = function (input) {
      assert.equal(this, f.options.network);
      requests++;
      if (requests > 1)
        return Promise.resolve({
          requestId: input.requestId,
          status: 200,
          headers: {},
          bodyText: "{}",
        });
      requestId = input.requestId;
      return new Promise((resolve, reject) => {
        rawResolve = resolve;
        rawReject = reject;
      });
    };
    f.options.network.cancel = function () {
      assert.equal(this, f.options.network);
      cancels++;
      return new Promise((resolve) => {
        acknowledge = resolve;
      });
    };
    useNativeNetwork(f, () => {
      runtimes++;
    });
    const c = await createDevtoolsController(f.options);
    let opened = false;
    const firstFailure = assert
      .rejects(
        c.open(createDebugLink("https://debug.example/session")),
        (error: unknown) =>
          error instanceof DebugControllerError &&
          error.causeCode === "scope-timeout",
      )
      .then(() => {
        opened = true;
      });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(requests, 1);
    t.mock.timers.tick(15000);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(cancels, 1);
    let closed = false;
    const closing = c.close().then(() => {
      closed = true;
    });
    const nextFailure = assert.rejects(
      c.open(createDebugLink("https://other.example/session")),
      (error: unknown) =>
        error instanceof DebugControllerError &&
        error.code === "invalid-session",
    );
    if (outcome === "resolve") {
      rawResolve({ requestId, status: 200, headers: {}, bodyText: "{}" });
    } else {
      acknowledge(true);
    }
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(opened, false);
    assert.equal(closed, false);
    assert.equal(requests, 1);
    assert.equal(
      runtimes,
      1,
      "neither raw settlement nor cancel ACK alone permits a replacement runtime",
    );
    if (outcome === "resolve") acknowledge(true);
    else
      rawReject(
        Object.assign(Error("native rejected"), { code: "E_CANCELLED" }),
      );
    await Promise.all([firstFailure, closing, nextFailure]);
    assert.equal(opened, true);
    assert.equal(closed, true);
    assert.equal(requests, 2);
    assert.equal(runtimes, 2);
    assert.equal(cancels, 1);
    assert.equal(
      c.snapshot().errorCode,
      "invalid-session",
      "late original outcome cannot replace the next launch",
    );
    await c.close();
    await c.dispose();
  });
}

test("metadata delivered after provider default 5s still passes session validation within the original Core 15s", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture();
  let reply!: (value: unknown) => void;
  let requestId = "";
  let cancellations = 0;
  f.options.network.requestV3 = async (input) => {
    requestId = input.requestId;
    return new Promise((resolve) => {
      reply = resolve;
    });
  };
  f.options.network.cancel = async () => {
    cancellations++;
    return true;
  };
  const original = f.options.native.commandV3;
  f.options.native.commandV3 = async (operation, input) => {
    if (operation === "register") {
      // Deliberately stop after successful metadata fetch and session validation.
      throw Object.assign(Error("native module registration unavailable"), {
        code: "E_DEBUG_UNAVAILABLE",
      });
    }
    return original(operation, input);
  };
  useNativeNetwork(f);
  const c = await createDevtoolsController(f.options);
  const result = assert.rejects(
    c.open(createDebugLink("https://debug.example/session")),
    (error: unknown) =>
      error instanceof DebugControllerError &&
      error.phase === "module-register" &&
      error.causeCode === "E_DEBUG_UNAVAILABLE",
  );
  await new Promise<void>((resolve) => setImmediate(resolve));
  t.mock.timers.tick(6000);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(
    cancellations,
    0,
    "provider's capability/default 5s is not the metadata request deadline",
  );
  reply({
    requestId,
    status: 200,
    headers: {},
    bodyText: JSON.stringify({
      schemaVersion: 1,
      sessionId: "session",
      mode: "bundle",
      appId: f.config.appId,
      moduleId: "demo",
      platform: "android",
      runtimeId: f.config.host.runtimeId,
      sdkVersionRange: "*",
      expiresAt: Date.now() + 60000,
      entryRoute: "App",
      artifactManifestUrl: "https://artifacts.example/demo/signed.json",
    }),
  });
  await result;
  assert.equal(cancellations, 0);
  assert.equal(c.snapshot().phase, "module-register");
  await c.dispose();
});

test("validated native registration publishes installing while the actual installer download is pending", async (t) =>
  signedBundleFlow(t, false, { pauseAt: "download" }));

for (const outcome of ["failed", "cancelled"] as const) {
  test(`${outcome} native registration never publishes installing`, async () => {
    const f = fixture();
    f.respond(async () =>
      JSON.stringify({
        schemaVersion: 1,
        sessionId: "session",
        mode: "bundle",
        appId: f.config.appId,
        moduleId: "demo",
        platform: "android",
        runtimeId: f.config.host.runtimeId,
        sdkVersionRange: "*",
        expiresAt: Date.now() + 60000,
        entryRoute: "App",
        artifactManifestUrl: "https://artifacts.example/demo/signed.json",
      }),
    );
    let entered!: () => void;
    const registered = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let resolve!: (value: unknown) => void;
    let reject!: (error: Error) => void;
    let input: Record<string, unknown> = {};
    const original = f.options.native.commandV3;
    f.options.native.commandV3 = async (operation, value) => {
      if (operation !== "register") return original(operation, value);
      input = value;
      entered();
      return new Promise((yes, no) => {
        resolve = yes;
        reject = no;
      });
    };
    const c = await createDevtoolsController(f.options);
    const states: string[] = [];
    c.subscribe(() => {
      states.push(c.snapshot().status);
    });
    const opening = assert.rejects(
      c.open(createDebugLink("https://debug.example/session")),
    );
    await registered;
    assert.equal(c.snapshot().status, "resolving");
    if (outcome === "failed")
      reject(
        Object.assign(Error("registration rejected"), {
          code: "E_DEBUG_UNAVAILABLE",
        }),
      );
    else {
      await c.close();
      resolve({
        protocolVersion: 2,
        status: "registered",
        identity: input.identity,
        namespace: input.namespace,
        debugSessionId: input.debugSessionId,
      });
    }
    await opening;
    assert.equal(states.includes("installing"), false);
    assert.equal(
      f.stats().requests,
      1,
      "registration failure/cancellation cannot fetch artifact metadata",
    );
    assert.equal(c.canRender(), false);
    await c.dispose();
  });
}

test("render failure shares the raw metadata close barrier before another origin can open", async () => {
  const f = fixture();
  f.config.trustedSessionOrigins.push("https://other.example");
  let reject!: (error: Error) => void;
  let requests = 0;
  let cancels = 0;
  f.options.network.requestV3 = async (input) => {
    requests++;
    if (requests > 1)
      return {
        requestId: input.requestId,
        status: 200,
        headers: {},
        bodyText: "{}",
      };
    return new Promise((_, no) => {
      reject = no;
    });
  };
  f.options.network.cancel = async () => {
    cancels++;
    return true;
  };
  useNativeNetwork(f);
  const c = await createDevtoolsController(f.options);
  const opening = assert.rejects(
    c.open(createDebugLink("https://debug.example/session")),
  );
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(requests, 1);
  c.fail();
  const reopening = assert.rejects(
    c.open(createDebugLink("https://other.example/session")),
    (error: unknown) =>
      error instanceof DebugControllerError && error.code === "invalid-session",
  );
  let closed = false;
  const closing = c.close().then(() => {
    closed = true;
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(cancels, 1);
  assert.equal(closed, false);
  assert.equal(requests, 1);
  assert.equal(c.canRender(), false);
  reject(Object.assign(Error("native cancelled"), { code: "E_CANCELLED" }));
  await Promise.all([opening, closing, reopening]);
  assert.equal(requests, 2);
  assert.equal(closed, true);
  await c.dispose();
});

test("actual bounded execution error is observable before async cleanup reload and survives failed reload", async (t) =>
  signedBundleFlow(t, false, undefined, true));

test("throwing diagnostic logger cannot change the original async cleanup/reload outcome", async (t) =>
  signedBundleFlow(t, false, undefined, true, true));

test("concurrent observers of one actual Core failure emit one bounded event", async (t) => {
  const f = fixture();
  const events: unknown[][] = [];
  t.mock.method(console, "debug", (...args: unknown[]) => events.push(args));
  let reject!: (error: Error) => void;
  let entered!: () => void;
  const started = new Promise<void>((resolve) => (entered = resolve));
  const raw = new Promise<never>((_, fail) => (reject = fail));
  let commands = 0;
  f.options.native.commandV3 = async () => {
    commands++;
    entered();
    return raw;
  };
  const controller = await createDevtoolsController(f.options);
  t.after(() => controller.dispose());
  const link = createDebugLink("https://debug.example/session");
  const first = controller.open(link).catch((error: unknown) => error);
  const second = controller.open(link).catch((error: unknown) => error);
  await started;
  reject(
    Object.assign(Error("https://private.example/?token=private-secret"), {
      code: "E_DEBUG_UNAVAILABLE",
    }),
  );
  const outcomes = await Promise.all([first, second]);
  assert.equal(commands, 1);
  assert.ok(outcomes.every((error) => error instanceof DebugControllerError));
  assert.equal(events.length, 1);
  assert.deepEqual(events[0], [
    'FoundationDebugFailure {"errorCode":"debug-session-failed","phase":"session-prepare","causeCode":"E_DEBUG_UNAVAILABLE"}',
  ]);
  assert.doesNotMatch(JSON.stringify(events), /https|private|secret|token/);
});
