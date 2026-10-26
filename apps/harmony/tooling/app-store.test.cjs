// Host execution of the actual ArkTS guard and lifecycle code. Injected OS
// completion is intentionally not Harmony device or link-handler evidence.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { stripTypeScriptTypes } = require("node:module");
function evaluate(raw, parameters, names) {
  const js = stripTypeScriptTypes(
    raw.replace(/^import[\s\S]*?;\s*$/gm, ""),
  ).replace(/\bexport\s+/g, "");
  return new Function(
    ...Object.keys(parameters),
    js + "\nreturn {" + names.join(",") + "};",
  )(...Object.values(parameters));
}
function library(production = false, targets = []) {
  const root = path.resolve(__dirname, "../../..");
  const ets = path.join(
    root,
    "packages/foundation-native-app-store/harmony/src/main/ets",
  );
  const raw = (filename) => fs.readFileSync(path.join(ets, filename), "utf8");
  const { FoundationAppStoreConfiguration } = evaluate(
    raw("FoundationAppStoreConfiguration.ets"),
    {},
    ["FoundationAppStoreConfiguration"],
  );
  const scope = {
    appId: "playletstore",
    binaryAppId: "com.example.foundation",
    environment: "development",
    platform: "harmony",
    channel: "internal",
  };
  const nativeTargets = targets.map((target) => ({ ...scope, ...target }));
  const adapter = fs.readFileSync(
    path.join(
      __dirname,
      "../harmony/entry/src/main/ets/foundation/HostAppStoreConfiguration.ets",
    ),
    "utf8",
  );
  const { configureHostAppStore } = evaluate(
    adapter,
    {
      BuildProfile: { FOUNDATION_PRODUCTION: production },
      FoundationAppStoreConfiguration,
      appStoreScope: scope,
      appStoreTargets: nativeTargets,
    },
    ["configureHostAppStore"],
  );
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
  const window = {
    WindowStageEventType: { SHOWN: 1, ACTIVE: 2, INACTIVE: 3, HIDDEN: 4 },
  };
  const { HostLifecycle } = evaluate(
    fs.readFileSync(
      path.join(
        root,
        "packages/foundation-native-lifecycle/harmony/src/main/ets/FoundationLifecycle.ets",
      ),
      "utf8",
    ),
    {
      UITurboModule,
      window,
      util: { generateRandomUUID: () => "source-port" },
    },
    ["HostLifecycle"],
  );
  const { FoundationAppStore: Module } = evaluate(
    raw("FoundationAppStore.ets"),
    { UITurboModule, HostLifecycle, FoundationAppStoreConfiguration },
    ["FoundationAppStore"],
  );
  const { FoundationAppStorePackage } = evaluate(
    raw("FoundationAppStorePackage.ets"),
    {
      RNOHPackage,
      FoundationAppStore: Module,
      FoundationAppStoreConfiguration,
    },
    ["FoundationAppStorePackage"],
  );
  return {
    FoundationAppStoreConfiguration,
    configureHostAppStore,
    scope,
    Module,
    HostLifecycle,
    window,
    FoundationAppStorePackage,
  };
}
function provider(targets = []) {
  const f = library(false, targets);
  f.configureHostAppStore();
  const calls = [];
  const context = {
    abilityInfo: { name: "EntryAbility", bundleName: f.scope.binaryAppId },
    openLink: async (uri, options) => {
      calls.push({ uri, options });
    },
  };
  const stage = {},
    page = {};
  f.HostLifecycle.registerStage(context, stage);
  f.HostLifecycle.attachPage(context, page);
  f.HostLifecycle.ability(context, true);
  f.HostLifecycle.stageEvent(
    context,
    stage,
    f.window.WindowStageEventType.ACTIVE,
  );
  const module = new f.Module({ uiAbilityContext: context });
  const input = {
    protocolVersion: 1,
    ...f.scope,
    targetId: "internal-page",
    uri: "https://releases.example.test/foundation",
  };
  return { ...f, module, context, stage, page, calls, input };
}
test("actual ArkTS AppStore empty compiled targets is explicitly unsupported", async () => {
  const { module, input, calls } = provider();
  await assert.rejects(
    module.openAppStore(input),
    (error) => error.code === "E_UNSUPPORTED",
  );
  assert.equal(calls.length, 0);
  await assert.rejects(
    module.openAppStore({ ...input, extra: true }),
    (error) => error.code === "E_INVALID_ARGUMENT",
  );
  module.__onDestroy__();
  await assert.rejects(
    module.openAppStore(input),
    (error) => error.code === "E_DISPOSED",
  );
});
test("actual ArkTS AppStore binds full trusted scope and actual foreground ability before dispatch", async () => {
  const { module, input, HostLifecycle, context, stage, window, calls } =
    provider([
      {
        targetId: "internal-page",
        distribution: "internal",
        uri: "https://releases.example.test/foundation",
      },
    ]);
  await assert.rejects(
    module.openAppStore({ ...input, binaryAppId: "other.app" }),
    (error) => error.code === "E_TARGET_REJECTED",
  );
  await assert.rejects(
    module.openAppStore({ ...input, uri: "https://other.example.test/" }),
    (error) => error.code === "E_TARGET_REJECTED",
  );
  HostLifecycle.ability(context, false);
  await assert.rejects(
    module.openAppStore(input),
    (error) => error.code === "E_BACKGROUND",
  );
  HostLifecycle.ability(context, true);
  await assert.rejects(
    module.openAppStore(input),
    (error) => error.code === "E_BACKGROUND",
  );
  assert.equal(calls.length, 0);
  HostLifecycle.stageEvent(context, stage, window.WindowStageEventType.ACTIVE);
  assert.deepEqual(await module.openAppStore(input), {
    schemaVersion: 1,
    opened: true,
    platform: "harmony",
    channel: "internal",
    targetId: "internal-page",
  });
  assert.deepEqual(calls, [
    { uri: input.uri, options: { appLinkingOnly: false } },
  ]);
});
test("actual ArkTS AppStore retains physical busy until completion and fences late destroy result", async () => {
  const { module, input } = provider([
    {
      targetId: "internal-page",
      distribution: "internal",
      uri: "https://releases.example.test/foundation",
    },
  ]);
  let finish;
  module.ctx.uiAbilityContext.openLink = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  const first = module.openAppStore(input);
  await assert.rejects(
    module.openAppStore(input),
    (error) => error.code === "E_BUSY",
  );
  module.__onDestroy__();
  finish();
  await assert.rejects(first, (error) => error.code === "E_DISPOSED");
});
test("actual ArkTS AppStore has both native registry and async method metadata", () => {
  const ark = fs.readFileSync(
    path.join(
      __dirname,
      "../harmony/entry/src/main/ets/foundation/FoundationPackage.ets",
    ),
    "utf8",
  );
  const cpp = fs.readFileSync(
    path.join(__dirname, "../harmony/entry/src/main/cpp/FoundationPackage.h"),
    "utf8",
  );
  assert(!ark.includes(".set('FoundationAppStore'"));
  assert(!cpp.includes('name == \"FoundationAppStore\"'));
  const expected = [
    "FoundationAppStore",
    "FoundationPermissions",
    "FoundationConnectivity",
    "FoundationAppInfo",
    "FoundationLifecycle",
    "FoundationBoot",
    "FoundationSession",
    "FoundationBundleRuntime",
    "FoundationImage",
    "FoundationDebug",
    "FoundationNetwork",
    "FoundationFiles",
    "FoundationSecurity",
    "FoundationReleaseRuntime",
  ];
  const delegate = cpp.match(
    /class FoundationDelegate\b[\s\S]*?class FoundationPackage\b/,
  );
  assert.ok(delegate, "actual native delegate must exist");
  const dispatch = delegate[0].match(
    /if\s*\(([^()]+)\)\s*return std::make_shared<FoundationModule>\(ctx,\s*name\);\s*return nullptr;/,
  );
  assert.ok(
    dispatch,
    "native delegate must create the named module only for its explicit allowlist and reject unknown names",
  );
  const names = dispatch[1].split(/\s*\|\|\s*/).map((term) => {
    const match = term.match(/^name\s*==\s*"(Foundation[A-Za-z]+)"$/);
    assert.ok(
      match,
      "delegate admission must be an exact module-name comparison",
    );
    return match[1];
  });
  assert.equal(
    new Set(names).size,
    names.length,
    "duplicate registry members are rejected",
  );
  // Extracted capabilities own independent delegates; verify the composed
  // provider registry instead of requiring them to remain in the old monolith.
  const root = path.resolve(__dirname, "../../..");
  const nativeProvider = fs.readFileSync(
    path.join(
      root,
      "apps/harmony/harmony/entry/src/main/cpp/PackageProvider.cpp",
    ),
    "utf8",
  );
  const arkProvider = fs.readFileSync(
    path.join(
      root,
      "apps/harmony/harmony/entry/src/main/ets/PackageProvider.ets",
    ),
    "utf8",
  );
  for (const [module, header, cppPackage, etsPackage] of [
    [
      "FoundationBoot",
      "foundation-native-boot/harmony/src/main/cpp/FoundationBootPackage.h",
      "foundation::boot::BootPackage",
      "FoundationBootPackage",
    ],
    [
      "FoundationSession",
      "foundation-native-session/harmony/src/main/cpp/FoundationSessionPackage.h",
      "foundation::session::SessionPackage",
      "FoundationSessionPackage",
    ],
    [
      "FoundationConnectivity",
      "foundation-connectivity/harmony/src/main/cpp/FoundationConnectivityPackage.h",
      "foundation::connectivity::ConnectivityPackage",
      "FoundationBootPackage",
      "FoundationSessionPackage",
      "FoundationConnectivityPackage",
    ],
    [
      "FoundationImage",
      "foundation-native-image/harmony/src/main/cpp/FoundationImagePackage.h",
      "foundation::image::ImagePackage",
      "FoundationImagePackage",
    ],
    [
      "FoundationNetwork",
      "foundation-native-http/harmony/include/FoundationHttpPackage.h",
      "foundation::http::HttpPackage",
      "FoundationHttpPackage",
    ],
    [
      "FoundationFiles",
      "foundation-native-files/harmony/src/main/cpp/FoundationFilesPackage.h",
      "foundation::files::FilesPackage",
      "FoundationFilesPackage",
    ],
    [
      "FoundationAppInfo",
      "foundation-native-app-info/harmony/src/main/cpp/FoundationAppInfoPackage.h",
      "foundation::appinfo::AppInfoPackage",
      "FoundationAppInfoPackage",
    ],
    [
      "FoundationLifecycle",
      "foundation-native-lifecycle/harmony/src/main/cpp/FoundationLifecyclePackage.h",
      "foundation::lifecycle::LifecyclePackage",
      "FoundationLifecyclePackage",
    ],
    [
      "FoundationSecurity",
      "foundation-native-security/harmony/src/main/cpp/FoundationSecurityPackage.h",
      "foundation::security::SecurityPackage",
      "FoundationSecurityPackage",
    ],
    [
      "FoundationPermissions",
      "foundation-native-permissions/harmony/src/main/cpp/FoundationPermissionsPackage.h",
      "foundation::permissions::PermissionsPackage",
      "FoundationPermissionsPackage",
    ],
    [
      "FoundationAppStore",
      "foundation-native-app-store/harmony/src/main/cpp/FoundationAppStorePackage.h",
      "foundation::appstore::AppStorePackage",
      "FoundationAppStorePackage",
    ],
  ]) {
    const code = fs.readFileSync(path.join(root, "packages", header), "utf8");
    const admitted = [
      ...code.matchAll(/name\s*==\s*"(Foundation[A-Za-z]+)"/g),
    ].map((x) => x[1]);
    assert.deepEqual(admitted, [module]);
    assert(code.includes("return nullptr;"));
    assert.equal(
      nativeProvider.split("std::make_shared<" + cppPackage + ">").length - 1,
      1,
      cppPackage,
    );
    assert.equal(
      arkProvider.split("new " + etsPackage + "(").length - 1,
      1,
      etsPackage,
    );
    assert(
      !names.includes(module),
      "legacy delegate must not duplicate " + module,
    );
    assert(!ark.includes(".set('" + module + "'"));
    names.push(module);
  }
  assert.deepEqual(
    [...names].sort(),
    expected.sort(),
    "composed native registry retains every public bridge and rejects unknown names",
  );
});

test("actual host adapter freezes Production empty before OS and cannot borrow generated internal targets", async () => {
  const f = library(true, [
    {
      targetId: "internal-page",
      distribution: "internal",
      uri: "https://releases.example.test/foundation",
    },
  ]);
  f.configureHostAppStore();
  f.configureHostAppStore();
  assert.deepEqual(f.FoundationAppStoreConfiguration.snapshot(), {
    scope: {
      appId: "",
      binaryAppId: "",
      environment: "",
      platform: "",
      channel: "",
    },
    targets: [],
  });
  let calls = 0;
  const module = new f.Module({
    uiAbilityContext: {
      abilityInfo: { bundleName: f.scope.binaryAppId },
      openLink: async () => {
        calls++;
      },
    },
  });
  await assert.rejects(
    module.openAppStore({
      protocolVersion: 1,
      ...f.scope,
      targetId: "internal-page",
      uri: "https://releases.example.test/foundation",
    }),
    (error) => error.code === "E_UNSUPPORTED",
  );
  assert.equal(calls, 0);
});
test("actual host generated catalog initializes before autolinking/package snapshots and remains frozen", () => {
  const f = library(false, [
    {
      targetId: "internal-page",
      distribution: "internal",
      uri: "https://releases.example.test/foundation",
    },
  ]);
  const source = fs.readFileSync(
    path.join(__dirname, "../harmony/entry/src/main/ets/PackageProvider.ets"),
    "utf8",
  );
  const events = [];
  const dependencies = {
    FoundationAppStorePackage: f.FoundationAppStorePackage,
    configureHostAppStore: () => {
      events.push("configure-app-store");
      f.configureHostAppStore();
    },
    configureHostPermissions: () => events.push("configure-permissions"),
    createRNOHPackagesAutolinking: () => {
      events.push("autolink");
      assert.equal(
        f.FoundationAppStoreConfiguration.snapshot().targets[0].targetId,
        "internal-page",
      );
      return [];
    },
    BuildProfile: { FOUNDATION_PRODUCTION: false, DEBUG: true },
    FOUNDATION_INTERNAL_HOST: true,
    hostSecurityErrorFactory: {},
    FoundationHttpHostAdapter: class {},
    HostSessionHttpAccess: class {},
    HostSessionImageIdentityAccess: class {},
  };
  for (const name of [
    "FoundationBootPackage",
    "FoundationSessionPackage",
    "FoundationConnectivityPackage",
    "FoundationAppInfoPackage",
    "FoundationLifecyclePackage",
    "FoundationPermissionsPackage",
    "FoundationSecurityPackage",
    "FoundationFilesPackage",
    "FoundationHttpPackage",
    "FoundationImagePackage",
    "FoundationPackage",
  ])
    dependencies[name] = class {
      constructor() {
        events.push(name);
      }
    };
  const { getRNOHPackages } = evaluate(source, dependencies, [
    "getRNOHPackages",
  ]);
  const packages = getRNOHPackages({});
  assert.equal(events[0], "configure-app-store");
  assert.equal(
    packages.filter((pkg) => pkg instanceof f.FoundationAppStorePackage).length,
    1,
  );
  assert.throws(
    () =>
      f.FoundationAppStoreConfiguration.configure({
        scope: {
          appId: "",
          binaryAppId: "",
          environment: "",
          platform: "",
          channel: "",
        },
        targets: [],
      }),
    /E_CONFIGURATION_FROZEN/,
  );
  getRNOHPackages({});
});
test("host compatibility export has no implementation and normal Production dependency graph includes canonical AppStore/Lifecycle", () => {
  const file = (relative) =>
    fs.readFileSync(path.join(__dirname, "../harmony", relative), "utf8");
  assert.match(
    file("entry/src/main/ets/foundation/FoundationAppStore.ets"),
    /export \{ FoundationAppStore \} from ["']@foundation\/native-app-store["']/,
  );
  assert(
    !file("entry/src/main/ets/foundation/FoundationAppStore.ets").includes(
      "class FoundationAppStore",
    ),
  );
  const manifest = JSON.parse(file("oh-package.json5")),
    production = JSON.parse(file("production/dependencies.json"));
  assert.equal(
    manifest.dependencies["@foundation/native-app-store"],
    "file:../../../packages/foundation-native-app-store/harmony",
  );
  assert.equal(
    production["@foundation/native-app-store"],
    manifest.dependencies["@foundation/native-app-store"],
  );
  assert.equal(
    manifest.overrides["@foundation/native-lifecycle"],
    manifest.dependencies["@foundation/native-lifecycle"],
  );
  assert.equal(
    production["@foundation/native-lifecycle"],
    manifest.dependencies["@foundation/native-lifecycle"],
  );
  const profile = JSON.parse(file("build-profile.json5"));
  const appstore = profile.modules.filter(
    (module) => module.name === "foundation_native_app_store",
  );
  assert.equal(appstore.length, 1);
  assert.deepEqual(appstore[0].targets[0].applyToProducts, [
    "default",
    "production",
  ]);
  assert(
    file("entry/src/main/cpp/CMakeLists.txt").includes(
      "@foundation/native-app-store/src/main/cpp",
    ),
  );
});
