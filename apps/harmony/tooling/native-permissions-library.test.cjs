// Execute actual ArkTS with explicit SDK/RNOH OS ports. This is not device proof.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { stripTypeScriptTypes } = require("node:module");
const root = path.resolve(__dirname, "../../..");
const library = path.join(
  root,
  "packages/foundation-native-permissions/harmony",
);
const host = path.join(root, "apps/harmony/harmony/entry/src");
const read = (file) => fs.readFileSync(path.join(library, file), "utf8");
const code = (source) =>
  stripTypeScriptTypes(source.replace(/^import[^;]+;\s*/gm, ""), {
    mode: "transform",
  }).replace(/\bexport\s+/g, "");
const window = {
  WindowStageEventType: { SHOWN: 1, ACTIVE: 2, INACTIVE: 3, HIDDEN: 4 },
};
const owner = (requestId = "request") => ({
  requestId,
  moduleId: "module",
  sessionId: "session",
});
const input = (requestId = "request") => ({
  ...owner(requestId),
  protocolVersion: 1,
  permission: "camera",
  scene: "qr-scan",
});
const tick = () => new Promise((resolve) => setImmediate(resolve));
function fixture() {
  class UITurboModule {
    constructor(ctx) {
      this.ctx = ctx;
    }
  }
  class RNOHPackage {
    constructor(ctx) {
      this.ctx = ctx;
    }
  }
  let next = 0,
    status = 1,
    cameras = [{}];
  const lifecycle = code(
    fs.readFileSync(
      path.join(
        root,
        "packages/foundation-native-lifecycle/harmony/src/main/ets/FoundationLifecycle.ets",
      ),
      "utf8",
    ),
  );
  const { HostLifecycle: L } = Function(
    "UITurboModule",
    "util",
    "window",
    lifecycle + ";return {HostLifecycle};",
  )(UITurboModule, { generateRandomUUID: () => `port-${++next}` }, window);
  const calls = { camera: 0, status: 0, request: 0, settings: 0 },
    requests = [],
    settings = [];
  const manager = {
    getSelfPermissionStatus: () => {
      calls.status++;
      return status;
    },
    requestPermissionsFromUser: () => {
      calls.request++;
      return new Promise((resolve, reject) =>
        requests.push({ resolve, reject }),
      );
    },
    requestPermissionOnSetting: () => {
      calls.settings++;
      return new Promise((resolve, reject) =>
        settings.push({ resolve, reject }),
      );
    },
  };
  const access = {
    PermissionStatus: {
      GRANTED: 0,
      NOT_DETERMINED: 1,
      DENIED: 2,
      RESTRICTED: 3,
    },
    createAtManager: () => manager,
  };
  const camera = {
    getCameraManager: () => {
      calls.camera++;
      return { getSupportedCameras: () => cameras };
    },
  };
  const all =
    code(read("src/main/ets/FoundationPermissionsConfiguration.ets")) +
    "\n" +
    code(read("src/main/ets/FoundationPermissions.ets")) +
    "\n" +
    code(read("src/main/ets/FoundationPermissionsPackage.ets"));
  const exported = Function(
    "UITurboModule",
    "RNOHPackage",
    "HostLifecycle",
    "access",
    "camera",
    all +
      ";return {FoundationPermissions,FoundationPermissionBroker,FoundationPermissionsConfiguration,PermissionCameraAvailability,FoundationPermissionsPackage};",
  )(UITurboModule, RNOHPackage, L, access, camera);
  const context = (name = "EntryAbility") => ({ abilityInfo: { name } });
  const active = (c) => {
    const stage = {},
      page = {};
    L.registerStage(c, stage);
    L.ability(c, true);
    L.attachPage(c, page);
    L.stageEvent(c, stage, 2);
    return { stage, page };
  };
  return {
    ...exported,
    L,
    calls,
    requests,
    settings,
    context,
    active,
    setStatus: (value) => {
      status = value;
    },
    setCameras: (value) => {
      cameras = value;
    },
    module: (c) => new exported.FoundationPermissions({ uiAbilityContext: c }),
    enable: () =>
      exported.FoundationPermissionsConfiguration.configure(
        exported.PermissionCameraAvailability.SYSTEM_CAMERA,
      ),
  };
}
test("default unavailable resolves status/request but rejects settings before any camera/access/UI or foreground call", async () => {
  const f = fixture(),
    m = f.module(undefined);
  assert.deepEqual(await m.getStatus(input()), {
    permission: "camera",
    status: "unavailable",
    canRequest: false,
  });
  assert.deepEqual(await m.request(input()), {
    permission: "camera",
    status: "unavailable",
    canRequest: false,
  });
  await assert.rejects(m.openSettings(owner()), /E_UNAVAILABLE/);
  await assert.rejects(
    f.FoundationPermissionBroker.request(undefined),
    /E_UNAVAILABLE/,
  );
  assert.deepEqual(f.calls, { camera: 0, status: 0, request: 0, settings: 0 });
  assert.equal(f.FoundationPermissionBroker.busy, false);
  assert.throws(() => f.enable(), /E_CONFIGURATION_FROZEN/);
});
test("first native configuration/use freezes enum, same value is idempotent and JS metadata cannot configure", async () => {
  for (const available of [false, true]) {
    const f = fixture(),
      C = f.FoundationPermissionsConfiguration,
      A = f.PermissionCameraAvailability;
    const value = available ? A.SYSTEM_CAMERA : A.UNAVAILABLE;
    assert.throws(() => C.configure("other"), /E_INVALID_CONFIGURATION/);
    C.configure(value);
    C.configure(value);
    assert.equal(C.cameraAvailability(), value);
    assert.throws(
      () => C.configure(available ? A.UNAVAILABLE : A.SYSTEM_CAMERA),
      /E_CONFIGURATION_FROZEN/,
    );
    const p = new f.FoundationPermissionsPackage({}, value);
    assert.deepEqual(
      [...p.getUITurboModuleFactoryByNameMap().keys()],
      ["FoundationPermissions"],
    );
  }
  const f = fixture();
  new f.FoundationPermissionsPackage({});
  assert.equal(
    f.FoundationPermissionsConfiguration.cameraAvailability(),
    f.PermissionCameraAvailability.UNAVAILABLE,
  );
  assert.throws(
    () =>
      new f.FoundationPermissionsPackage(
        {},
        f.PermissionCameraAvailability.SYSTEM_CAMERA,
      ),
    /E_CONFIGURATION_FROZEN/,
  );
});
test("unavailable still enforces protocol, owner, scene and closed-state validation", async () => {
  const f = fixture(),
    m = f.module(undefined);
  for (const invalid of [
    null,
    {},
    { ...input(), protocolVersion: 2 },
    { ...input(), permission: "microphone" },
  ])
    await assert.rejects(m.getStatus(invalid), /E_INVALID_REQUEST/);
  for (const invalid of [
    { ...input(), requestId: "bad id" },
    { ...input(), scene: "other" },
  ])
    await assert.rejects(m.request(invalid), /E_INVALID_REQUEST/);
  await assert.rejects(
    m.openSettings({ moduleId: "m", sessionId: "s" }),
    /E_INVALID_REQUEST/,
  );
  assert.equal(await m.cancel(owner()), false);
  m.__onDestroy__();
  for (const call of [
    () => m.getStatus(input()),
    () => m.request(input()),
    () => m.openSettings(owner()),
    () => m.cancel(owner()),
  ])
    await assert.rejects(call(), /E_DISPOSED/);
  assert.deepEqual(f.calls, { camera: 0, status: 0, request: 0, settings: 0 });
});
test("system availability preserves hardware and OS permission status mapping without opening UI", async () => {
  const f = fixture();
  f.enable();
  const m = f.module(f.context());
  f.setCameras([]);
  assert.equal((await m.getStatus(input())).status, "unavailable");
  assert.equal(f.calls.status, 0);
  f.setCameras([{}]);
  for (const [value, status] of [
    [0, "granted"],
    [1, "not-determined"],
    [2, "blocked"],
    [3, "restricted"],
    [100, "unavailable"],
  ]) {
    f.setStatus(value);
    const result = await m.getStatus(input());
    assert.equal(result.status, status);
    assert.equal(result.canRequest, status === "not-determined");
  }
  assert.equal(f.calls.request, 0);
  assert.equal(f.calls.settings, 0);
});
test("exact lifecycle context/stage/unique attached page replaces insufficient ability-name foreground membership", async () => {
  const f = fixture();
  f.enable();
  f.setStatus(0);
  const a = f.context(),
    b = f.context();
  const fa = f.active(a);
  f.active(b);
  const m = f.module(a);
  f.L.ability(a, false);
  assert.equal(f.L.state, "foreground");
  assert.equal(f.L.foreground.has("EntryAbility"), true);
  await assert.rejects(m.request(input()), /E_BACKGROUND/);
  await assert.rejects(m.openSettings(owner()), /E_BACKGROUND/);
  await assert.rejects(f.FoundationPermissionBroker.request(a), /E_BACKGROUND/);
  f.L.ability(a, true);
  f.L.stageEvent(a, fa.stage, 2);
  f.L.unregisterStage(a, fa.stage);
  await assert.rejects(m.request(input()), /E_BACKGROUND/);
  f.L.detachPage(a, fa.page);
  const fresh = f.active(a);
  f.L.attachPage(a, {});
  await assert.rejects(m.request(input()), /E_BACKGROUND/);
  f.L.detachPage(a, fresh.page);
  assert.equal((await m.request(input())).status, "granted");
  assert.equal(f.calls.request, 0);
  assert.equal(f.calls.settings, 0);
});
test("request cancellation suppresses callback but physical broker stays locked until real OS settlement", async () => {
  const f = fixture();
  f.enable();
  const c = f.context();
  f.active(c);
  const m = f.module(c),
    other = f.module(c);
  const first = m.request(input());
  const rejected = assert.rejects(first, /E_CANCELLED/);
  await tick();
  assert.equal(f.FoundationPermissionBroker.busy, true);
  assert.equal(f.calls.request, 1);
  await assert.rejects(m.cancel({ ...owner(), moduleId: "other" }), /E_OWNER/);
  assert.equal(await m.cancel(owner()), true);
  await rejected;
  await assert.rejects(other.request(input("second")), /E_BUSY/);
  await assert.rejects(other.openSettings(owner("second")), /E_BUSY/);
  await assert.rejects(f.FoundationPermissionBroker.request(c), /E_BUSY/);
  assert.equal(f.FoundationPermissionBroker.busy, true);
  const statuses = f.calls.status;
  f.requests[0].resolve({ authResults: [0] });
  await tick();
  assert.equal(f.FoundationPermissionBroker.busy, false);
  assert.equal(
    f.calls.status,
    statuses,
    "cancelled callback does not query state",
  );
  assert.equal(await m.cancel(owner()), false);
});
test("native scanner broker and permission modules use the same physical lock; OS inactive callback may complete", async () => {
  const f = fixture();
  f.enable();
  const c = f.context(),
    active = f.active(c),
    m = f.module(c);
  const scanner = f.FoundationPermissionBroker.request(c);
  await tick();
  await assert.rejects(m.request(input()), /E_BUSY/);
  f.requests[0].resolve({ authResults: [0] });
  await scanner;
  assert.equal(f.FoundationPermissionBroker.busy, false);
  const prompt = m.request(input("next"));
  await tick();
  f.L.stageEvent(c, active.stage, 3);
  f.setStatus(0);
  f.requests[1].resolve({ authResults: [0] });
  assert.equal(
    (await prompt).status,
    "granted",
    "OS modal inactive is not checked against the pre-prompt lease",
  );
  await tick();
  assert.equal(f.FoundationPermissionBroker.busy, false);
});
test("settings cancellation and destruction suppress result without releasing shared physical UI lock", async () => {
  for (const destroy of [false, true]) {
    const f = fixture();
    f.enable();
    const c = f.context(),
      active = f.active(c),
      m = f.module(c),
      other = f.module(c);
    const pending = m.openSettings(owner());
    const rejected = assert.rejects(
      pending,
      destroy ? /E_DISPOSED/ : /E_CANCELLED/,
    );
    await tick();
    if (destroy) m.__onDestroy__();
    else assert.equal(await m.cancel(owner()), true);
    await rejected;
    assert.equal(f.FoundationPermissionBroker.busy, true);
    await assert.rejects(other.openSettings(owner("second")), /E_BUSY/);
    f.L.stageEvent(c, active.stage, 3);
    f.settings[0].resolve();
    await tick();
    assert.equal(f.FoundationPermissionBroker.busy, false);
  }
});
test("settings native success, rejection and request denial retain response and cleanup semantics", async () => {
  const f = fixture();
  f.enable();
  const c = f.context();
  f.active(c);
  const m = f.module(c);
  const opened = m.openSettings(owner());
  await tick();
  f.settings[0].resolve();
  assert.deepEqual(await opened, { opened: true });
  await tick();
  const bad = m.openSettings(owner("bad"));
  const rejected = assert.rejects(bad, /E_UNAVAILABLE/);
  await tick();
  f.settings[1].reject(Error("OS"));
  await rejected;
  await tick();
  assert.equal(f.FoundationPermissionBroker.busy, false);
  const denied = m.request(input());
  await tick();
  f.setStatus(2);
  f.requests[0].resolve({ authResults: [-1] });
  assert.equal((await denied).status, "blocked");
  await tick();
  await assert.rejects(m.request(input()), /E_DUPLICATE/);
  assert.equal(f.FoundationPermissionBroker.busy, false);
});
test("library owns exactly four bridge methods and host scanner/registries reference the one public capability", () => {
  const header = read("src/main/cpp/FoundationPermissionsPackage.h");
  assert.deepEqual(
    [...header.matchAll(/ARK_ASYNC_METHOD_METADATA\((\w+),(\d+)\)/g)].map(
      (m) => [m[1], +m[2]],
    ),
    [
      ["getStatus", 1],
      ["request", 1],
      ["cancel", 1],
      ["openSettings", 1],
    ],
  );
  assert.deepEqual(
    [...header.matchAll(/name\s*==\s*"(\w+)"/g)].map((m) => m[1]),
    ["FoundationPermissions"],
  );
  const old = fs.readFileSync(
    path.join(host, "main/ets/foundation/FoundationPermissions.ets"),
    "utf8",
  );
  assert.equal(
    old,
    "export { FoundationPermissions, FoundationPermissionBroker } from '@foundation/native-permissions';\n",
  );
  assert.match(
    fs.readFileSync(
      path.join(host, "internal/ets/foundation/FoundationDebug.ets"),
      "utf8",
    ),
    /import \{ FoundationPermissionBroker[^}]*\} from '@foundation\/native-permissions'/,
  );
  const ets = fs.readFileSync(
    path.join(host, "main/ets/PackageProvider.ets"),
    "utf8",
  );
  const cpp = fs.readFileSync(
    path.join(host, "main/cpp/PackageProvider.cpp"),
    "utf8",
  );
  assert.equal(ets.split("new FoundationPermissionsPackage(").length - 1, 1);
  assert.equal(
    cpp.split("std::make_shared<foundation::permissions::PermissionsPackage>")
      .length - 1,
    1,
  );
  assert(
    !fs
      .readFileSync(
        path.join(host, "main/ets/foundation/FoundationPackage.ets"),
        "utf8",
      )
      .includes("FoundationPermissions"),
  );
  assert(
    !fs
      .readFileSync(path.join(host, "main/cpp/FoundationPackage.h"), "utf8")
      .includes("FoundationPermissions"),
  );
  assert(ets.indexOf("configureHostPermissions();") < ets.indexOf("return ["));
  const registration = fs.readFileSync(
    path.join(host, "internal/ets/foundation/InternalRegistration.ets"),
    "utf8",
  );
  assert(
    registration.indexOf("configureHostPermissions();") <
      registration.indexOf("InternalModuleRegistry.install"),
  );
  assert.match(
    read("src/main/ets/FoundationPermissions.ets"),
    /from ['"]@foundation\/native-lifecycle['"]/,
  );
  assert(
    !read("src/main/ets/FoundationPermissions.ets").includes(
      "FoundationHostServices",
    ),
  );
  const permissionsHar = JSON.parse(read("oh-package.json5"));
  const lifecycleHar = JSON.parse(
    fs.readFileSync(
      path.join(
        root,
        "packages/foundation-native-lifecycle/harmony/oh-package.json5",
      ),
      "utf8",
    ),
  );
  const permissionsPackage = JSON.parse(
    fs.readFileSync(
      path.join(root, "packages/foundation-native-permissions/package.json"),
      "utf8",
    ),
  );
  const rnohVersion = JSON.parse(
    fs.readFileSync(
      path.join(
        root,
        "apps/harmony/node_modules/@react-native-oh/react-native-harmony/package.json",
      ),
      "utf8",
    ),
  ).version;
  assert.equal(lifecycleHar.name, "@foundation/native-lifecycle");
  assert.match(lifecycleHar.version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
  assert.deepEqual(permissionsHar.dependencies, {
    "@rnoh/react-native-openharmony": rnohVersion,
    [lifecycleHar.name]: lifecycleHar.version,
  });
  assert.equal(
    lifecycleHar.dependencies["@rnoh/react-native-openharmony"],
    rnohVersion,
  );
  assert.equal(
    permissionsPackage.peerDependencies[lifecycleHar.name],
    lifecycleHar.version,
  );
});
test("trusted native host initializer configures internal camera before use and cannot promote after unavailable first use", () => {
  const source = fs.readFileSync(
    path.join(host, "main/ets/foundation/HostPermissionsConfiguration.ets"),
    "utf8",
  );
  for (const [production, debug, internal, expected] of [
    [true, true, true, "unavailable"],
    [false, false, true, "unavailable"],
    [false, true, false, "unavailable"],
    [false, true, true, "system-camera"],
  ]) {
    const f = fixture();
    const configure = Function(
      "BuildProfile",
      "FOUNDATION_INTERNAL_HOST",
      "FoundationPermissionsConfiguration",
      "PermissionCameraAvailability",
      code(source) + ";return configureHostPermissions;",
    )(
      { FOUNDATION_PRODUCTION: production, DEBUG: debug },
      internal,
      f.FoundationPermissionsConfiguration,
      f.PermissionCameraAvailability,
    );
    configure();
    configure();
    assert.equal(
      f.FoundationPermissionsConfiguration.cameraAvailability(),
      expected,
    );
  }
  const f = fixture();
  f.FoundationPermissionsConfiguration.cameraAvailability();
  const configure = Function(
    "BuildProfile",
    "FOUNDATION_INTERNAL_HOST",
    "FoundationPermissionsConfiguration",
    "PermissionCameraAvailability",
    code(source) + ";return configureHostPermissions;",
  )(
    { FOUNDATION_PRODUCTION: false, DEBUG: true },
    true,
    f.FoundationPermissionsConfiguration,
    f.PermissionCameraAvailability,
  );
  assert.throws(configure, /E_CONFIGURATION_FROZEN/);
});

test("disabled scanner capability queries neither OS permission nor policy and leaves trusted first configuration available", async () => {
  const f = fixture();
  const raw = fs.readFileSync(
    path.join(host, "internal/ets/foundation/FoundationDebug.ets"),
    "utf8",
  );
  let bundleCalls = 0,
    accessCalls = 0;
  const Debug = Function(
    "FoundationDebugBase",
    "BuildProfile",
    "FOUNDATION_INTERNAL_HOST",
    "FoundationPermissionsConfiguration",
    "PermissionCameraAvailability",
    "bundleManager",
    "abilityAccessCtrl",
    code(raw) + ";return FoundationDebug;",
  )(
    class {
      constructor(ctx) {
        this.ctx = ctx;
      }
    },
    { DEBUG: true },
    false,
    f.FoundationPermissionsConfiguration,
    f.PermissionCameraAvailability,
    {
      BundleFlag: { GET_BUNDLE_INFO_WITH_APPLICATION: 1 },
      getBundleInfoForSelf: async () => {
        bundleCalls++;
        return { appInfo: { accessTokenId: 1 } };
      },
    },
    {
      createAtManager: () => ({
        checkAccessTokenSync: () => {
          accessCalls++;
          return 0;
        },
      }),
      GrantStatus: { PERMISSION_GRANTED: 0 },
    },
  );
  assert.deepEqual(await new Debug({}).getCapabilities(), {
    internalHost: false,
    scan: false,
    reload: false,
    cameraPermission: "unavailable",
  });
  assert.equal(bundleCalls, 0);
  assert.equal(accessCalls, 0);
  assert.doesNotThrow(
    () => f.enable(),
    "disabled capability query must not freeze default before trusted init",
  );
});

test("scanner unavailable skips OS permission queries while reload retains internal policy", async () => {
  for (const available of [false, true]) {
    const f = fixture();
    f.FoundationPermissionsConfiguration.configure(
      available
        ? f.PermissionCameraAvailability.SYSTEM_CAMERA
        : f.PermissionCameraAvailability.UNAVAILABLE,
    );
    const raw = fs.readFileSync(
      path.join(host, "internal/ets/foundation/FoundationDebug.ets"),
      "utf8",
    );
    let bundleCalls = 0,
      accessCalls = 0;
    const Debug = Function(
      "FoundationDebugBase",
      "BuildProfile",
      "FOUNDATION_INTERNAL_HOST",
      "FoundationPermissionsConfiguration",
      "PermissionCameraAvailability",
      "bundleManager",
      "abilityAccessCtrl",
      code(raw) + ";return FoundationDebug;",
    )(
      class {
        constructor(ctx) {
          this.ctx = ctx;
        }
      },
      { DEBUG: true },
      true,
      f.FoundationPermissionsConfiguration,
      f.PermissionCameraAvailability,
      {
        BundleFlag: { GET_BUNDLE_INFO_WITH_APPLICATION: 1 },
        getBundleInfoForSelf: async () => {
          bundleCalls++;
          return { appInfo: { accessTokenId: 1 } };
        },
      },
      {
        createAtManager: () => ({
          checkAccessTokenSync: () => {
            accessCalls++;
            return 0;
          },
        }),
        GrantStatus: { PERMISSION_GRANTED: 0 },
      },
    );
    assert.deepEqual(await new Debug({}).getCapabilities(), {
      internalHost: true,
      scan: available,
      reload: true,
      cameraPermission: available ? "granted" : "unavailable",
    });
    assert.equal(bundleCalls, available ? 1 : 0);
    assert.equal(accessCalls, available ? 1 : 0);
  }
});

test("permission UI is never dispatched when cancellation or destroy wins before the scheduled microtask", async () => {
  for (const action of ["request", "openSettings"])
    for (const destroy of [false, true]) {
      const f = fixture();
      f.enable();
      const c = f.context();
      f.active(c);
      const m = f.module(c);
      const pending = m[action](action === "request" ? input() : owner());
      const rejected = assert.rejects(
        pending,
        destroy ? /E_DISPOSED/ : /E_CANCELLED/,
      );
      if (destroy) m.__onDestroy__();
      else assert.equal(await m.cancel(owner()), true);
      await rejected;
      await tick();
      assert.equal(f.calls.request, 0);
      assert.equal(f.calls.settings, 0);
      assert.equal(f.FoundationPermissionBroker.busy, false);
    }
});

test("cancelled request old finally cannot clear a replacement flight scheduled before dispatch", async () => {
  const f = fixture();
  f.enable();
  const c = f.context();
  f.active(c);
  const m = f.module(c);
  const old = m.request(input("old"));
  const oldRejected = assert.rejects(old, /E_CANCELLED/);
  const cancel = m.cancel(owner("old"));
  const replacement = m.request(input("new"));
  const outcome = replacement.then(
    (value) => ({ value }),
    (error) => ({ error: error.message }),
  );
  assert.equal(await cancel, true);
  await oldRejected;
  await tick();
  assert.equal(f.calls.request, 1);
  assert.equal(f.FoundationPermissionBroker.busy, true);
  assert.equal(await m.cancel(owner("new")), true);
  assert.deepEqual(await outcome, { error: "E_CANCELLED" });
  f.requests[0].resolve({ authResults: [0] });
  await tick();
  assert.equal(f.FoundationPermissionBroker.busy, false);
});

test("cancelled pre-dispatch settings releases only its reserved gate in finally and later settings keep their gate", async () => {
  const f = fixture();
  f.enable();
  const c = f.context();
  f.active(c);
  const m = f.module(c);
  const old = m.openSettings(owner("old"));
  const oldRejected = assert.rejects(old, /E_CANCELLED/);
  assert.equal(f.FoundationPermissionBroker.busy, true);
  const cancel = m.cancel(owner("old"));
  await assert.rejects(m.openSettings(owner("before-finally")), /E_BUSY/);
  assert.equal(await cancel, true);
  await oldRejected;
  await tick();
  assert.equal(f.calls.settings, 0);
  assert.equal(f.FoundationPermissionBroker.busy, false);
  const next = m.openSettings(owner("next"));
  await tick();
  assert.equal(f.calls.settings, 1);
  assert.equal(f.FoundationPermissionBroker.busy, true);
  f.settings[0].resolve();
  assert.deepEqual(await next, { opened: true });
  await tick();
  assert.equal(f.FoundationPermissionBroker.busy, false);
});

test("same-module second pre-dispatch request cannot replace an active owner or consume its request history", async () => {
  const f = fixture();
  f.enable();
  const c = f.context();
  f.active(c);
  const m = f.module(c);
  const first = m.request(input("A"));
  const firstOutcome = first.then(
    (value) => ({ value }),
    (error) => ({ error: error.message }),
  );
  const second = m.request(input("B"));
  const secondOutcome = second.then(
    (value) => ({ value }),
    (error) => ({ error: error.message }),
  );
  const settingsBeforeDispatch = m
    .openSettings(owner("settings-before-dispatch"))
    .then(
      (value) => ({ value }),
      (error) => ({ error: error.message }),
    );
  const wrong = m.cancel({ ...owner("A"), moduleId: "wrong" }).then(
    (value) => ({ value }),
    (error) => ({ error: error.message }),
  );
  const cancelled = m.cancel(owner("A"));
  // B must not enter history while rejected busy, so its same ID is available
  // for a replacement after A is logically cancelled and before native dispatch.
  const replacement = m.request(input("B"));
  const replacementOutcome = replacement.then(
    (value) => ({ value }),
    (error) => ({ error: error.message }),
  );
  assert.deepEqual(await settingsBeforeDispatch, { error: "E_BUSY" });
  assert.deepEqual(await wrong, { error: "E_OWNER" });
  assert.equal(await cancelled, true);
  assert.deepEqual(await firstOutcome, { error: "E_CANCELLED" });
  assert.deepEqual(await secondOutcome, { error: "E_BUSY" });
  await tick();
  assert.equal(f.calls.request, 1);
  assert.equal(f.FoundationPermissionBroker.busy, true);
  await assert.rejects(m.openSettings(owner("settings")), /E_BUSY/);
  await assert.rejects(m.request(input("C")), /E_BUSY/);
  assert.equal(await m.cancel(owner("B")), true);
  assert.deepEqual(await replacementOutcome, { error: "E_CANCELLED" });
  assert.equal(f.FoundationPermissionBroker.busy, true);
  f.requests[0].resolve({ authResults: [0] });
  await tick();
  assert.equal(f.FoundationPermissionBroker.busy, false);
});
