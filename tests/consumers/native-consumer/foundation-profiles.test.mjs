import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { generate } from "../../../tools/native-consumer/generate.mjs";

const require = createRequire(import.meta.url);
const React = require("react");
const { create, act } = require("react-test-renderer");
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const core = require("@foundation/core");
const fixed = {
  "@foundation/boot": "0.1.0-next.1",
  "@foundation/session": "0.1.0-next.2",
  "@foundation/native-network": "0.1.0-next.1",
  "@foundation/native-boot": "0.1.0-next.1",
  "@foundation/native-session": "0.1.0-next.1",
  "@foundation/native-http": "0.1.0-next.1",
  "@foundation/native-storage": "0.1.0-next.1",
  "@foundation/native-security": "0.1.0-next.3",
  "@foundation/native-files": "0.1.0-next.0",
};
async function fixture(work) {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-combined-unit-"),
  );
  try {
    return await work({
      root,
      options: {
        base: "foundation",
        name: "CombinedA",
        "application-id": "org.example.combineda",
        destination: path.join(root, "app"),
        registry: "https://packages.example.test",
      },
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
const read = (options, file) =>
  fs.readFileSync(path.join(options.destination, file), "utf8");
function compiled(source, filename, modules) {
  const output = ts.transpileModule(source, {
    fileName: filename,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
  const module = { exports: {} };
  Function(
    "require",
    "module",
    "exports",
    output,
  )(
    (name) => (Object.hasOwn(modules, name) ? modules[name] : require(name)),
    module,
    module.exports,
  );
  return module.exports;
}
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((r, j) => {
    resolve = r;
    reject = j;
  });
  return { promise, resolve, reject };
};
const bootState = {
  schemaVersion: 1,
  revision: 1,
  bootId: "boot-1",
  hostFailures: 0,
  hostPending: true,
  recoveryRequired: false,
  blockedReleaseIds: [],
  reason: "normal",
};
const sessionState = {
  fence: {
    installation: "installation-1",
    bootId: "boot-1",
    realmId: "realm-1",
    environment: "production",
    generation: 0,
    revision: 0,
  },
  accountId: null,
  phase: "anonymous",
  cleanupPending: false,
  expiresAt: null,
};
const capabilities = {
  protocolVersion: 2,
  atomicFence: true,
  secureTombstone: true,
  operationReceipts: true,
};

async function gateHarness(options) {
  generate({ ...options, bundler: "federation" });
  const boot = deferred(),
    caps = deferred(),
    session = deferred(),
    healthy = deferred();
  const calls = [],
    loadRemote = async () => {
      calls.push("remote");
      return {
        foundationModuleIdentity: "CombinedARemote:v1",
        ...core,
        createScope: (identity) => new core.ModuleScope(identity),
      };
    };
  const native = {
    FoundationBoot: {
      getState: () => {
        calls.push("boot");
        return boot.promise;
      },
      markHostReady: (id) => {
        calls.push(["healthy", id]);
        return healthy.promise;
      },
      beginRelease: async () => bootState,
      markRelease: async () => bootState,
    },
    FoundationSession: {
      getCapabilities: (input) => {
        calls.push(["capabilities", input]);
        return caps.promise;
      },
      attach: (input) => {
        calls.push(["attach", input]);
        return session.promise;
      },
    },
  };
  const nativeModule = {
    NativeModules: native,
    View: "View",
    ScrollView: "ScrollView",
    Text: "Text",
    Button: "Button",
    AppRegistry: {
      registerComponent: (_name, factory) => {
        nativeModule.Component = factory();
      },
    },
  };
  const consumer = compiled(read(options, "consumer.ts"), "consumer.ts", {});
  const app = compiled(read(options, "App.tsx"), "App.tsx", {
    "react-native": nativeModule,
    "./consumer": consumer,
  }).default;
  compiled(read(options, "federation/host.js"), "host.js", {
    "react-native": nativeModule,
    "../App": { __esModule: true, default: app },
    "./modules.json": {
      remote: {
        name: "CombinedARemote",
        expose: "./Probe",
        identity: "CombinedARemote:v1",
      },
    },
    "@module-federation/enhanced/runtime": {
      get loadRemote() {
        calls.push("loader");
        return loadRemote;
      },
    },
  });
  let tree;
  await act(async () => {
    tree = create(React.createElement(nativeModule.Component));
  });
  return {
    boot,
    caps,
    session,
    healthy,
    calls,
    tree,
    button: () => tree.root.findByType("Button"),
    async close() {
      await act(async () => tree.unmount());
    },
  };
}

test("Foundation registry mode composes exact public build dependencies and one native registration per platform", () =>
  fixture(async ({ options }) => {
    generate({ ...options, bundler: "federation" });
    const manifest = JSON.parse(read(options, "package.json"));
    assert.equal(
      manifest.dependencies["@foundation/native-deeplink"],
      "0.1.0-next.0",
    );
    assert.match(
      read(options, "android/settings.gradle"),
      /include '\:foundation-native-deeplink'/,
    );
    assert.match(
      read(options, "ios/CombinedA/FoundationBaseHost.mm"),
      /FoundationNativeDeepLink\/FoundationNativeDeepLink.h/,
    );
    for (const [name, version] of Object.entries(fixed))
      assert.equal(manifest.dependencies[name], version);
    assert.equal(manifest.dependencies["@foundation/core"], "0.1.0-next.0");
    assert.equal(
      manifest.devDependencies["@foundation/federation-build"],
      "0.1.0-next.0",
    );
    const configuration = compiled(
      read(options, "react-native.config.cjs"),
      "config.cjs",
      { "@callstack/repack/commands": ["real-command-placeholder-for-unit"] },
    );
    assert.equal(configuration.commands.length, 1);
    for (const name of [
      "boot",
      "session",
      "http",
      "storage",
      "security",
      "files",
      "deeplink",
    ])
      assert.equal(
        configuration.dependencies["@foundation/native-" + name].platforms
          .android,
        null,
      );
    const application = read(
      options,
      "android/app/src/main/java/org/example/combineda/MainApplication.kt",
    );
    for (const name of ["Boot", "Session", "Network", "Security", "Files"])
      assert.equal(
        application.split("add(Foundation" + name + "Package(").length - 1,
        1,
      );
    assert.ok(
      application.indexOf("FoundationSessionHost.configure") <
        application.indexOf("FoundationBootHost.configure"),
    );
    assert.ok(
      application.indexOf("FoundationBootHost.configure") <
        application.indexOf("FoundationBootLedger.beginHostBoot"),
    );
    const project = read(options, "ios/CombinedA.xcodeproj/project.pbxproj");
    assert.equal(
      project.split("fileRef = 000000000000000000000030").length - 1,
      1,
    );
    assert.match(
      project,
      /SWIFT_OBJC_BRIDGING_HEADER = "CombinedA\/FoundationBaseHost.h"/,
    );
    assert.match(
      read(options, "rspack.config.mjs"),
      /from "@foundation\/federation-build"/,
    );
    assert.equal(
      JSON.parse(read(options, "consumer.json")).nativeRuntimeVerified,
      false,
    );
  }));

test("real generated host and App cannot import loader or load a remote before every mock-native Boot/Session/health step", () =>
  fixture(async ({ options }) => {
    const h = await gateHarness(options);
    try {
      const closed = async () => {
        assert.equal(h.button().props.disabled, true);
        await act(async () => h.button().props.onPress());
        assert.equal(h.calls.includes("loader"), false);
        assert.equal(h.calls.includes("remote"), false);
      };
      await closed();
      await act(async () => h.boot.resolve(bootState));
      await closed();
      await act(async () => h.caps.resolve(capabilities));
      await closed();
      assert.deepEqual(
        h.calls.find(
          (value) => Array.isArray(value) && value[0] === "attach",
        )[1],
        { protocolVersion: 2, bootId: "boot-1", environment: "production" },
      );
      await act(async () => h.session.resolve(sessionState));
      await closed();
      await act(async () =>
        h.healthy.resolve({ ...bootState, revision: 2, hostPending: false }),
      );
      assert.equal(h.button().props.disabled, false);
      await act(async () => h.button().props.onPress());
      assert.equal(h.calls.filter((value) => value === "loader").length, 1);
      assert.equal(h.calls.filter((value) => value === "remote").length, 1);
    } finally {
      await h.close();
    }
  }));
for (const mode of [
  "unsupported",
  "native-rejected",
  "blocked",
  "cleanup-pending",
  "unmounted",
])
  test("combined host refuses remote when native Session is " + mode, () =>
    fixture(async ({ options }) => {
      const h = await gateHarness(options);
      let closed = false;
      try {
        await act(async () => h.boot.resolve(bootState));
        if (mode === "unsupported")
          await act(async () =>
            h.caps.resolve({ ...capabilities, atomicFence: false }),
          );
        else {
          await act(async () => h.caps.resolve(capabilities));
          if (mode === "native-rejected")
            await act(async () => h.session.reject(Error("E_SESSION")));
          else if (mode === "unmounted") {
            await h.close();
            closed = true;
            await act(async () => {
              h.session.resolve(sessionState);
              h.healthy.resolve({ ...bootState, hostPending: false });
            });
          } else {
            await act(async () => {
              h.session.resolve({
                ...sessionState,
                ...(mode === "blocked"
                  ? { phase: "blocked" }
                  : { cleanupPending: true }),
              });
              h.healthy.resolve({ ...bootState, hostPending: false });
            });
          }
        }
        if (!closed) {
          assert.equal(h.button().props.disabled, true);
          await act(async () => h.button().props.onPress());
        }
        assert.equal(h.calls.includes("loader"), false);
        assert.equal(h.calls.includes("remote"), false);
      } finally {
        if (!closed) await h.close();
      }
    }),
  );

test("archive mode reads real tgz metadata, closes Federation/Core dependencies and refuses missing or conflicting coordinates", () =>
  fixture(async ({ options, root }) => {
    const directory = path.join(root, "archives");
    fs.mkdirSync(directory);
    const packages = {
      ...fixed,
      "@foundation/native-deeplink": "0.1.0-next.0",
      "@foundation/core": "0.1.0-next.0",
      "@foundation/federation-build": "0.1.0-next.0",
      "@foundation/release-contracts": "0.1.0-next.0",
    };
    for (const [name, version] of Object.entries(packages)) {
      const stage = path.join(root, "stage");
      fs.mkdirSync(path.join(stage, "package"), { recursive: true });
      const metadata = {
        name,
        version,
        ...(name === "@foundation/boot"
          ? {
              dependencies: { "@foundation/release-contracts": "0.1.0-next.0" },
            }
          : {}),
      };
      fs.writeFileSync(
        path.join(stage, "package/package.json"),
        JSON.stringify(metadata),
      );
      execFileSync("tar", [
        "-czf",
        path.join(directory, name.slice(12) + ".tgz"),
        "-C",
        stage,
        "package",
      ]);
      fs.rmSync(stage, { recursive: true });
    }
    const archiveOptions = {
      ...options,
      registry: undefined,
      "foundation-packages-dir": directory,
      bundler: "federation",
    };
    generate(archiveOptions);
    const manifest = JSON.parse(read(options, "package.json"));
    assert.equal(
      Object.keys(manifest.dependencies).filter((name) =>
        name.startsWith("@foundation/"),
      ).length +
        Object.keys(manifest.devDependencies).filter((name) =>
          name.startsWith("@foundation/"),
        ).length,
      Object.keys(packages).length,
    );
    for (const [name, value] of Object.entries({
      ...manifest.dependencies,
      ...manifest.devDependencies,
    }))
      if (name.startsWith("@foundation/"))
        assert.equal(
          value,
          "file:" +
            fs.realpathSync(path.join(directory, name.slice(12) + ".tgz")),
        );
    assert.equal(
      fs.existsSync(path.join(options.destination, "node_modules")),
      false,
    );
    fs.unlinkSync(path.join(directory, "release-contracts.tgz"));
    assert.throws(
      () =>
        generate({
          ...archiveOptions,
          destination: path.join(root, "missing"),
        }),
      /Missing foundation archive/,
    );
    assert.equal(fs.existsSync(path.join(root, "missing")), false);
    const stage = path.join(root, "conflicting-stage");
    fs.mkdirSync(path.join(stage, "package"), { recursive: true });
    fs.writeFileSync(
      path.join(stage, "package/package.json"),
      JSON.stringify({
        name: "@foundation/boot",
        version: fixed["@foundation/boot"],
        dependencies: { "@foundation/core": "0.1.0-next.1" },
      }),
    );
    execFileSync("tar", [
      "-czf",
      path.join(directory, "boot.tgz"),
      "-C",
      stage,
      "package",
    ]);
    assert.throws(
      () =>
        generate({
          ...archiveOptions,
          destination: path.join(root, "conflict"),
        }),
      /Conflicting exact package requirements/,
    );
    assert.equal(fs.existsSync(path.join(root, "conflict")), false);
  }));

test("Harmony refuses Repack and requires all six explicit HARs; generated package factories stay unique", () =>
  fixture(async ({ options, root }) => {
    assert.throws(
      () =>
        generate({ ...options, platforms: "harmony", bundler: "federation" }),
      /Metro\/RNOH/,
    );
    assert.equal(fs.existsSync(options.destination), false);
    const har = path.join(root, "fixture.har");
    fs.writeFileSync(har, "path fixture, no native artifact claim");
    const harOptions = Object.fromEntries(
      ["rnoh", "boot", "session", "http", "security", "files"].map((name) => [
        name + "-har",
        har,
      ]),
    );
    for (const missing of Object.keys(harOptions))
      assert.throws(
        () =>
          generate({
            ...options,
            ...harOptions,
            [missing]: undefined,
            platforms: "harmony",
          }),
        new RegExp(missing),
      );
    generate({ ...options, ...harOptions, platforms: "harmony" });
    for (const name of ["Boot", "Session", "Http", "Security", "Files"]) {
      assert.equal(
        read(options, "harmony/entry/src/main/ets/PackageProvider.ets").split(
          "new Foundation" + name + "Package(",
        ).length - 1,
        1,
      );
      assert.equal(
        read(options, "harmony/entry/src/main/cpp/PackageProvider.cpp").split(
          "foundation::" + name.toLowerCase() + "::" + name + "Package>",
        ).length - 1,
        1,
      );
    }
    const ability = read(
      options,
      "harmony/entry/src/main/ets/entryability/EntryAbility.ets",
    );
    assert.ok(
      ability.indexOf("BootCoordinator.begin") <
        ability.indexOf("SessionService.initialize"),
    );
    assert.ok(
      ability.indexOf("SessionService.initialize") <
        ability.indexOf(
          "AppStorage.setOrCreate('FoundationBootAllowed', true)",
        ),
    );
    for (const file of JSON.parse(read(options, "consumer.json"))
      .harmonyHarInputs)
      assert.equal(file.provenanceVerified, false);
  }));

test("Harmony HTTP bridge converts distinct nominal public interfaces through exact-key typed Session literals", () =>
  fixture(async ({ options, root }) => {
    const har = path.join(root, "fixture.har");
    fs.writeFileSync(har, "shape contract fixture; not native build evidence");
    const inputs = Object.fromEntries(
      ["rnoh", "boot", "session", "http", "security", "files"].map((name) => [
        name + "-har",
        har,
      ]),
    );
    generate({ ...options, ...inputs, platforms: "harmony" });
    assert.equal(
      JSON.parse(read(options, "package.json")).dependencies[
        "@foundation/native-deeplink"
      ],
      undefined,
    );
    const source = read(
      options,
      "harmony/entry/src/main/ets/HostNativeServices.ets",
    );
    const ast = ts.createSourceFile(
      "HostNativeServices.ets",
      source,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    const owner = ast.statements.find(
      (node) =>
        ts.isClassDeclaration(node) &&
        node.name.text === "HostSessionHttpAccess",
    );
    assert.ok(owner);
    for (const [methodName, inputType, resultType, keys] of [
      [
        "identity",
        "HttpSessionIdentity",
        "SessionIdentity",
        ["accountId", "appId", "environment", "generation", "installation"],
      ],
      [
        "fence",
        "HttpSessionFence",
        "SessionFence",
        [
          "bootId",
          "environment",
          "generation",
          "installation",
          "realmId",
          "revision",
        ],
      ],
    ]) {
      const method = owner.members.find(
        (node) => node.name?.getText(ast) === methodName,
      );
      assert.equal(method.parameters[0].type.getText(ast), inputType);
      assert.equal(method.type.getText(ast), resultType);
      const returned = method.body.statements.find(
        ts.isReturnStatement,
      ).expression;
      assert.equal(ts.isObjectLiteralExpression(returned), true);
      assert.deepEqual(
        returned.properties
          .map((property) => property.name.getText(ast))
          .sort(),
        keys,
      );
      assert.ok(
        method.body
          .getText(ast)
          .includes("Object.keys(value).sort().join(',')"),
      );
      assert.ok(method.body.getText(ast).includes(keys.join(",")));
      assert.match(method.body.getText(ast), /throw new SessionError\(/);
      for (const property of returned.properties)
        assert.equal(
          property.initializer.getText(ast),
          "value." + property.name.getText(ast),
        );
    }
    assert.match(
      source,
      /\.withFence<T>\(this\.identity\(identity\), this\.fence\(fence\), authentication, work\)/,
    );
    assert.match(source, /\.retire\(this\.identity\(identity\), work\)/);
    assert.doesNotMatch(
      source,
      /\.withFence<T>\(identity, fence|\bas\s+(?:unknown|SessionIdentity|SessionFence)\b/,
    );
  }));

function httpPublicInclude(options) {
  const cmake = read(options, "harmony/entry/src/main/cpp/CMakeLists.txt");
  const directories = [
    ...cmake.matchAll(
      /"\$\{OH_MODULES_DIR\}\/(@foundation\/native-http\/[^"\n]+)"/g,
    ),
  ].map((match) => match[1]);
  assert.deepEqual(directories, ["@foundation/native-http/include"]);
  assert.match(
    read(options, "harmony/entry/src/main/cpp/PackageProvider.cpp"),
    /^#include "FoundationHttpPackage\.h"$/m,
  );
  return directories[0].slice("@foundation/native-http/".length);
}

test("Harmony CMake resolves the NativeHTTP public header from its package include directory", () =>
  fixture(async ({ options, root }) => {
    const har = path.join(root, "fixture.har");
    fs.writeFileSync(har, "path fixture, not a compiled HAR");
    const inputs = Object.fromEntries(
      ["rnoh", "boot", "session", "http", "security", "files"].map((name) => [
        name + "-har",
        har,
      ]),
    );
    generate({ ...options, ...inputs, platforms: "harmony" });
    assert.equal(
      JSON.parse(read(options, "package.json")).dependencies[
        "@foundation/native-deeplink"
      ],
      undefined,
    );
    const directory = httpPublicInclude(options);
    assert.equal(
      fs.existsSync(
        path.resolve(
          import.meta.dirname,
          "../../../packages/foundation-native-http/harmony",
          directory,
          "FoundationHttpPackage.h",
        ),
      ),
      true,
    );
  }));

test(
  "generated Harmony HTTP include resolves the real published HAR header member",
  {
    skip:
      !process.env.FOUNDATION_HTTP_HAR &&
      "Supply FOUNDATION_HTTP_HAR for actual HAR member validation",
  },
  () =>
    fixture(async ({ options }) => {
      const har = fs.realpathSync(process.env.FOUNDATION_HTTP_HAR);
      const inputs = Object.fromEntries(
        ["rnoh", "boot", "session", "http", "security", "files"].map((name) => [
          name + "-har",
          har,
        ]),
      );
      generate({ ...options, ...inputs, platforms: "harmony" });
      assert.equal(
        JSON.parse(read(options, "package.json")).dependencies[
          "@foundation/native-deeplink"
        ],
        undefined,
      );
      const member =
        "package/" + httpPublicInclude(options) + "/FoundationHttpPackage.h";
      const members = execFileSync("tar", ["-tf", har], { encoding: "utf8" })
        .trim()
        .split("\n");
      assert.equal(members.filter((name) => name === member).length, 1);
      assert.equal(
        members.includes("package/src/main/cpp/FoundationHttpPackage.h"),
        false,
      );
      const header = execFileSync("tar", ["-xOf", har, member]);
      assert.deepEqual(
        header,
        fs.readFileSync(
          path.resolve(
            import.meta.dirname,
            "../../../packages/foundation-native-http/harmony/include/FoundationHttpPackage.h",
          ),
        ),
      );
      assert.match(
        header.toString("utf8"),
        /class HttpPackage final : public rnoh::Package/,
      );
    }),
);
