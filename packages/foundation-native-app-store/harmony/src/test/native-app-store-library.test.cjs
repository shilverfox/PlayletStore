const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { stripTypeScriptTypes } = require("node:module");
const root = path.resolve(__dirname, "../../../..");
const ets = path.resolve(__dirname, "../main/ets");
const lifecycle = path.join(
  root,
  "foundation-native-lifecycle/harmony/src/main/ets/FoundationLifecycle.ets",
);
const repository = path.resolve(root, "..");
const oldSource = fs.readFileSync(
  path.join(__dirname, "fixtures/FoundationAppStore.ets.txt"),
  "utf8",
);
assert.equal(
  require("node:crypto").createHash("sha256").update(oldSource).digest("hex"),
  "ced557ed07d7aa6ef562570a4cc00048c4b5e22c36ca97bf48de01f857c581fd",
  "frozen pre-extraction source fixture",
);
function evaluate(raw, parameters, exported) {
  const source = stripTypeScriptTypes(
    raw.replace(/^import[\s\S]*?;\s*$/gm, ""),
  ).replace(/\bexport\s+/g, "");
  return new Function(
    ...Object.keys(parameters),
    source + "\nreturn {" + exported.join(",") + "};",
  )(...Object.values(parameters));
}
const scope = {
  appId: "inventory",
  binaryAppId: "org.example.inventory",
  environment: "development",
  platform: "harmony",
  channel: "internal",
};
const target = {
  ...scope,
  targetId: "internal-page",
  uri: "https://example.test/app",
  distribution: "internal",
};
const config = () => ({ scope: { ...scope }, targets: [{ ...target }] });
const request = (change = {}) => ({
  protocolVersion: 1,
  ...scope,
  targetId: target.targetId,
  uri: target.uri,
  ...change,
});
function fixture(configuration = config(), packageOptions = false) {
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
    fs.readFileSync(lifecycle, "utf8"),
    {
      UITurboModule,
      window,
      util: { generateRandomUUID: () => "port-process" },
    },
    ["HostLifecycle"],
  );
  const { FoundationAppStoreConfiguration: Configuration } = evaluate(
    fs.readFileSync(
      path.join(ets, "FoundationAppStoreConfiguration.ets"),
      "utf8",
    ),
    {},
    ["FoundationAppStoreConfiguration"],
  );
  if (configuration !== undefined && configuration !== null)
    Configuration.configure(configuration);
  const { FoundationAppStore: Module } = evaluate(
    fs.readFileSync(path.join(ets, "FoundationAppStore.ets"), "utf8"),
    {
      UITurboModule,
      HostLifecycle,
      FoundationAppStoreConfiguration: Configuration,
    },
    ["FoundationAppStore"],
  );
  const { FoundationAppStorePackage: Package } = evaluate(
    fs.readFileSync(path.join(ets, "FoundationAppStorePackage.ets"), "utf8"),
    {
      RNOHPackage,
      FoundationAppStore: Module,
      FoundationAppStoreConfiguration: Configuration,
    },
    ["FoundationAppStorePackage"],
  );
  const calls = [];
  const context = {
    abilityInfo: { name: "EntryAbility", bundleName: scope.binaryAppId },
    openLink: async (...args) => {
      calls.push(args);
    },
  };
  const stage = {},
    page = {};
  HostLifecycle.registerStage(context, stage);
  HostLifecycle.attachPage(context, page);
  HostLifecycle.ability(context, true);
  HostLifecycle.stageEvent(context, stage, window.WindowStageEventType.ACTIVE);
  const module = packageOptions
    ? new Package({})
        .getUITurboModuleFactoryByNameMap()
        .get("FoundationAppStore")({ uiAbilityContext: context })
    : new Module({ uiAbilityContext: context });
  const { FoundationAppStore: OldModule } = evaluate(
    oldSource,
    {
      UITurboModule,
      HostLifecycle,
      appStoreScope: configuration?.scope ?? { ...scope },
      appStoreTargets: configuration?.targets ?? [],
    },
    ["FoundationAppStore"],
  );
  return {
    Module,
    OldModule,
    Package,
    Configuration,
    HostLifecycle,
    window,
    context,
    stage,
    page,
    module,
    calls,
  };
}
const rejected = (code) => (e) => e.code === code && e.message === code;
test("default package freezes empty policy and performs zero OS calls; request/closed error priority preserved", async () => {
  const f = fixture(null, true);
  await assert.rejects(
    f.module.openAppStore(request()),
    rejected("E_UNSUPPORTED"),
  );
  await assert.rejects(
    f.module.openAppStore(request({ extra: true })),
    rejected("E_INVALID_ARGUMENT"),
  );
  assert.equal(f.calls.length, 0);
  assert.throws(
    () => f.Configuration.configure(config()),
    /E_CONFIGURATION_FROZEN/,
  );
  f.module.__onDestroy__();
  await assert.rejects(f.module.openAppStore(null), rejected("E_DISPOSED"));
});
test("native configuration copies nested input and snapshots; fixed-key equal values idempotent, changed values reject", () => {
  const original = config();
  const f = fixture(original);
  original.scope.appId = "mutated";
  original.targets[0].uri = "https://evil.test/";
  original.targets.push({ ...target, targetId: "extra" });
  const snapshot = f.Configuration.snapshot();
  assert.deepEqual(snapshot, config());
  snapshot.scope.appId = "changed";
  snapshot.targets[0].uri = "https://changed.test";
  snapshot.targets.length = 0;
  assert.deepEqual(f.Configuration.snapshot(), config());
  f.Configuration.configure({
    targets: [
      {
        distribution: target.distribution,
        uri: target.uri,
        targetId: target.targetId,
        ...scope,
      },
    ],
    scope: {
      channel: scope.channel,
      platform: scope.platform,
      environment: scope.environment,
      binaryAppId: scope.binaryAppId,
      appId: scope.appId,
    },
  });
  assert.throws(
    () => f.Configuration.configure({ scope: { ...scope }, targets: [] }),
    /E_CONFIGURATION_FROZEN/,
  );
  assert.equal(new f.Package({}).getUITurboModuleFactoryByNameMap().size, 1);
  assert.deepEqual(f.Configuration.snapshot(), config());
});
test("invalid native configure does not freeze default; explicit empty config does and package omission adopts", () => {
  const source = fs.readFileSync(
    path.join(ets, "FoundationAppStoreConfiguration.ets"),
    "utf8",
  );
  const { FoundationAppStoreConfiguration: C } = evaluate(source, {}, [
    "FoundationAppStoreConfiguration",
  ]);
  assert.throws(
    () => C.configure({ scope: { ...scope }, targets: [], extra: true }),
    /E_INVALID_CONFIGURATION/,
  );
  C.configure(config());
  assert.deepEqual(C.snapshot(), config());
  const f = fixture({
    scope: {
      appId: "",
      binaryAppId: "",
      environment: "",
      platform: "",
      channel: "",
    },
    targets: [],
  });
  assert.throws(
    () => f.Configuration.configure(config()),
    /E_CONFIGURATION_FROZEN/,
  );
  assert.doesNotThrow(() => new f.Package({}));
});
test("actual library and captured legacy source retain valid internal dispatch and exact receipt", async () => {
  const f = fixture();
  const old = new f.OldModule({ uiAbilityContext: f.context });
  const expected = {
    schemaVersion: 1,
    opened: true,
    platform: "harmony",
    channel: "internal",
    targetId: "internal-page",
  };
  assert.deepEqual(await old.openAppStore(request()), expected);
  assert.deepEqual(await f.module.openAppStore(request()), expected);
  assert.deepEqual(f.calls, [
    [target.uri, { appLinkingOnly: false }],
    [target.uri, { appLinkingOnly: false }],
  ]);
});
test("new canonical foreground admission rejects foreign same-name context and detached page accepted by legacy guard", async () => {
  const f = fixture();
  const foreign = { ...f.context };
  assert.throws(() => f.HostLifecycle.capture(foreign), /E_BACKGROUND/);
  assert.equal(
    (
      await new f.OldModule({ uiAbilityContext: foreign }).openAppStore(
        request(),
      )
    ).opened,
    true,
  );
  await assert.rejects(
    new f.Module({ uiAbilityContext: foreign }).openAppStore(request()),
    rejected("E_BACKGROUND"),
  );
  f.HostLifecycle.detachPage(f.context, f.page);
  assert.equal(
    (
      await new f.OldModule({ uiAbilityContext: f.context }).openAppStore(
        request(),
      )
    ).opened,
    true,
  );
  await assert.rejects(
    f.module.openAppStore(request()),
    rejected("E_BACKGROUND"),
  );
});
test("new canonical admission requires active current stage and exactly one attached page", async () => {
  const f = fixture();
  const secondPage = {};
  f.HostLifecycle.attachPage(f.context, secondPage);
  await assert.rejects(
    f.module.openAppStore(request()),
    rejected("E_BACKGROUND"),
  );
  f.HostLifecycle.detachPage(f.context, secondPage);
  f.HostLifecycle.registerStage(f.context, {});
  await assert.rejects(
    f.module.openAppStore(request()),
    rejected("E_BACKGROUND"),
  );
  assert.equal(f.calls.length, 0);
});
test("old and new exact request, actual binary, full scope and trusted URI rejects are preserved", async () => {
  const f = fixture();
  const old = new f.OldModule({ uiAbilityContext: f.context });
  for (const [input, code] of [
    [null, "E_INVALID_ARGUMENT"],
    [request({ extra: true }), "E_INVALID_ARGUMENT"],
    [request({ protocolVersion: true }), "E_INVALID_ARGUMENT"],
    [request({ uri: 7 }), "E_INVALID_ARGUMENT"],
    [request({ uri: "line\nbreak" }), "E_INVALID_ARGUMENT"],
    ...[
      "appId",
      "binaryAppId",
      "environment",
      "platform",
      "channel",
      "targetId",
      "uri",
    ].map((k) => [request({ [k]: "wrong" }), "E_TARGET_REJECTED"]),
  ]) {
    await assert.rejects(old.openAppStore(input), rejected(code));
    await assert.rejects(f.module.openAppStore(input), rejected(code));
  }
  f.context.abilityInfo.bundleName = "org.example.wrong";
  await assert.rejects(
    f.module.openAppStore(request()),
    rejected("E_TARGET_REJECTED"),
  );
  assert.equal(f.calls.length, 0);
});
test("internal-only HTTPS rules and duplicate target rejection remain native enforced", async () => {
  for (const uri of [
    "http://example.test/x",
    "https://user:pass@example.test/x",
    "https://example.test/x?token=x",
    "https://example.test/x#fragment",
  ]) {
    const c = config();
    c.targets[0].uri = uri;
    const f = fixture(c);
    await assert.rejects(
      f.module.openAppStore(request({ uri })),
      rejected("E_TARGET_REJECTED"),
    );
    assert.equal(f.calls.length, 0);
  }
  for (const change of ["public", "duplicate"]) {
    const c = config();
    if (change === "public") c.targets[0].distribution = "public";
    else c.targets.push({ ...target });
    const f = fixture(c);
    await assert.rejects(
      f.module.openAppStore(request()),
      rejected("E_TARGET_REJECTED"),
    );
    assert.equal(f.calls.length, 0);
  }
});
test("physical gate spans module instances and survives legitimate OS background until completion", async () => {
  const f = fixture();
  const second = new f.Module({ uiAbilityContext: f.context });
  let finish;
  f.context.openLink = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  const first = f.module.openAppStore(request());
  await assert.rejects(second.openAppStore(request()), rejected("E_BUSY"));
  f.HostLifecycle.ability(f.context, false);
  finish();
  assert.equal((await first).opened, true);
  f.HostLifecycle.ability(f.context, true);
  f.HostLifecycle.stageEvent(
    f.context,
    f.stage,
    f.window.WindowStageEventType.ACTIVE,
  );
  f.context.openLink = async () => {};
  assert.equal((await second.openAppStore(request())).opened, true);
});
test("destroy suppresses late result without freeing physical gate; OS rejection releases gate", async () => {
  const f = fixture();
  const second = new f.Module({ uiAbilityContext: f.context });
  let finish;
  f.context.openLink = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  const first = f.module.openAppStore(request());
  f.module.__onDestroy__();
  await assert.rejects(second.openAppStore(request()), rejected("E_BUSY"));
  finish();
  await assert.rejects(first, rejected("E_DISPOSED"));
  f.context.openLink = async () => {
    throw Error("private OS details");
  };
  await assert.rejects(
    second.openAppStore(request()),
    rejected("E_UNAVAILABLE"),
  );
  f.context.openLink = async () => {};
  assert.equal((await second.openAppStore(request())).opened, true);
});
test("independent native metadata exposes only one async method; package adopt does not reconfigure default", () => {
  const f = fixture();
  const factories = new f.Package({}).getUITurboModuleFactoryByNameMap();
  assert.deepEqual([...factories.keys()], ["FoundationAppStore"]);
  const header = fs.readFileSync(
    path.join(ets, "../cpp/FoundationAppStorePackage.h"),
    "utf8",
  );
  assert.deepEqual(
    [...header.matchAll(/ARK_ASYNC_METHOD_METADATA\((\w+),(\d+)\)/g)].map(
      (x) => [x[1], x[2]],
    ),
    [["openAppStore", "1"]],
  );
  assert(header.includes("return nullptr;"));
  assert(!header.includes("configure"));
  const index = fs.readFileSync(
    path.resolve(ets, "../../../Index.ets"),
    "utf8",
  );
  assert(index.includes("FoundationAppStoreConfiguration"));
  assert(index.includes("FoundationAppStorePackage"));
});
