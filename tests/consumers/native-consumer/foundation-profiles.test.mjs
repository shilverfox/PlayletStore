import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { generate } from "../../../tools/native-consumer/generate.mjs";
import { candidateSigningPolicyHash } from "@foundation/federation-build/runtime-identity";
import { currentSdkVersion } from "./current-sdk-packages.mjs";

const require = createRequire(import.meta.url);
const React = require("react");
const { create, act } = require("react-test-renderer");
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const core = require("@foundation/core");
const fixed = {
  "@foundation/boot": currentSdkVersion("@foundation/boot"),
  "@foundation/session": currentSdkVersion("@foundation/session"),
  "@foundation/native-network": currentSdkVersion("@foundation/native-network"),
  "@foundation/native-boot": currentSdkVersion("@foundation/native-boot"),
  "@foundation/native-session": currentSdkVersion("@foundation/native-session"),
  "@foundation/native-http": currentSdkVersion("@foundation/native-http"),
  "@foundation/native-storage": currentSdkVersion("@foundation/native-storage"),
  "@foundation/native-security": currentSdkVersion(
    "@foundation/native-security",
  ),
  "@foundation/native-files": currentSdkVersion("@foundation/native-files"),
  "@foundation/scoped-storage": currentSdkVersion("@foundation/scoped-storage"),
  "@foundation/security": currentSdkVersion("@foundation/security"),
  "@foundation/native-image": currentSdkVersion("@foundation/native-image"),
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
function reviewedNativePolicy(root, identity) {
  const directory = path.join(root, "reviewed-native-policy");
  fs.mkdirSync(directory);
  const android = {
    formatVersion: 1,
    protocolVersion: 1,
    platform: "android-device",
    appId: identity,
    signingCertificateSha256: "a".repeat(64),
  };
  const ios = {
    formatVersion: 1,
    protocolVersion: 1,
    platform: "ios-device",
    appId: identity,
    appIdentifierPrefix: "FIXTURETEAM",
    accessGroup: "FIXTURETEAM." + identity,
    teamIdentifier: "FIXTURETEAM",
  };
  const write = (name, value) =>
    fs.writeFileSync(
      path.join(directory, name),
      JSON.stringify(value, null, 2) + "\n",
    );
  write("android-signing.json", android);
  write("ios-signing.json", ios);
  const host = {
    schemaVersion: 1,
    applicationId: identity,
    resourceProtocol: 3,
    authentication: "anonymous-only",
    candidateSigningPolicies: Object.fromEntries(
      Object.entries({ android, ios }).map(([platform, value]) => [
        platform,
        {
          file: platform + "-signing.json",
          hash: candidateSigningPolicyHash(value),
        },
      ]),
    ),
  };
  write("host-policy.json", host);
  write("native-host-manifest.json", {
    schemaVersion: 1,
    hostModules: ["host-session"],
    internalModules: [],
    artifactPublicKeys: {},
    controlServices: {},
  });
  write("host-modules.json", { schemaVersion: 1, modules: {} });
  write("module-host-acceptance.json", { schemaVersion: 1, enabled: false });
  return { directory, host, write };
}
function compiled(source, filename, modules) {
  // These tests isolate readiness/remote admission. The host-only bootstrap's
  // actual registration and resolver behavior execute in federation-bootstrap.test.mjs.
  modules = {
    "./bootstrap": {},
    "react-native-url-polyfill/auto": {},
    ...modules,
  };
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
      resourceProtocol: 2,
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
    "./foundation-site": {
      foundationSite: {
        environment: "production",
        baseUrl: null,
        authentication: "anonymous-only",
      },
    },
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
      currentSdkVersion("@foundation/native-deeplink"),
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
      "0.1.0-next.3",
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
      "image",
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
      "@foundation/native-deeplink": currentSdkVersion(
        "@foundation/native-deeplink",
      ),
      "@foundation/core": currentSdkVersion("@foundation/core"),
      "@foundation/federation-build": currentSdkVersion(
        "@foundation/federation-build",
      ),
      "@foundation/release-contracts": currentSdkVersion(
        "@foundation/release-contracts",
      ),
    };
    for (const [name, version] of Object.entries(packages)) {
      const stage = path.join(root, "stage");
      fs.mkdirSync(path.join(stage, "package"), { recursive: true });
      const metadata = {
        name,
        version,
        ...(name === "@foundation/boot"
          ? {
              dependencies: {
                "@foundation/release-contracts": currentSdkVersion(
                  "@foundation/release-contracts",
                ),
              },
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
        dependencies: {
          "@foundation/core":
            currentSdkVersion("@foundation/core") + "-conflict",
        },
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

test("mobile Foundation generates public V3 composition and reviewed site inputs without enabling native Candidate", () =>
  fixture(async ({ options }) => {
    generate({
      ...options,
      "foundation-base-url": "https://api.example.test/v1/",
      "foundation-environment": "staging",
    });
    assert.match(
      read(options, "resource-host-v3.ts"),
      /from "@foundation\/session\/host-v3"/,
    );
    assert.match(
      read(options, "resource-host-v3.ts"),
      /from "@foundation\/native-network\/v3"/,
    );
    assert.match(
      read(options, "resource-host-v3.ts"),
      /from "@foundation\/scoped-storage\/v3"/,
    );
    assert.match(read(options, "resource-host-v3.ts"), /new QueryClient/);
    assert.match(
      read(options, "foundation-site.ts"),
      /"https:\/\/api.example.test\/v1\/"/,
    );
    assert.match(read(options, "foundation-site.ts"), /"staging"/);
    assert.match(
      read(options, "android/app/build.gradle"),
      /'FOUNDATION_CANDIDATE_KEY_PROVIDER_ENABLED', 'false'/,
    );
    assert.match(
      read(
        options,
        "android/app/src/main/java/org/example/combineda/FoundationResourceHost.kt",
      ),
      /anonymousOnly = provider == null/,
    );
    assert.match(
      read(options, "ios/CombinedA/FoundationResourceHost.inc"),
      /anonymousOnly:provider == nil/,
    );
    assert.match(
      read(options, "RESOURCE_HOST_V3.md"),
      /not generated, signed, or attested/,
    );
    const receipt = JSON.parse(read(options, "consumer.json"));
    assert.equal(receipt.resourceProtocol, "native-binary-constant");
    assert.equal(receipt.v3.nativeCompositionVerified, false);
  }));
for (const input of [
  "http://api.example.test/",
  "https://user:password@api.example.test/",
  "https://api.example.test/?token=secret",
  "https://api.example.test/path",
])
  test(
    "Foundation site rejects unreviewed or ambiguous endpoint " + input,
    () =>
      fixture(async ({ options }) => {
        assert.throws(
          () => generate({ ...options, "foundation-base-url": input }),
          /reviewed HTTPS/,
        );
        assert.equal(fs.existsSync(options.destination), false);
      }),
  );

test("generated mobile protocol selection never probes or falls back when binary constant is unavailable or V3 fails", () =>
  fixture(async ({ options }) => {
    generate(options);
    let oldAttach = 0,
      ready = 0,
      v3 = 0;
    const consumer = compiled(read(options, "consumer.ts"), "consumer.ts", {
      "@foundation/boot": {
        createNativeBoot: () => ({
          attach: async () => bootState,
          markHostReady: async () => {
            ready++;
            return { ...bootState, hostPending: false };
          },
        }),
      },
      "@foundation/session/fenced-v2": {
        validatePublicSessionV2: (value) => value,
      },
      "./resource-host-v3": {
        attachResourceHostV3: async () => {
          v3++;
          throw Error("actual-v3-refused");
        },
      },
    });
    const old = {
      getCapabilities: async () => capabilities,
      attach: async () => {
        oldAttach++;
        return sessionState;
      },
    };
    await assert.rejects(
      consumer.attachBase({}, old),
      /resource protocol unavailable/,
    );
    assert.equal(oldAttach, 0);
    await assert.rejects(
      consumer.attachBase(
        {},
        { ...old, resourceProtocol: 3 },
        { native: {}, site: {}, signal: new AbortController().signal },
      ),
      /actual-v3-refused/,
    );
    assert.equal(v3, 1);
    assert.equal(oldAttach, 0);
    assert.equal(ready, 0);
    const value = await consumer.attachBase(
      {},
      { ...old, resourceProtocol: 2 },
    );
    assert.equal(value.resourceProtocol, 2);
    assert.equal(oldAttach, 1);
    assert.equal(ready, 1);
  }));

test("generated V3 adapter delegates actual ownership to public SDK and requires matching authentication and all native domains", () =>
  fixture(async ({ options }) => {
    generate(options);
    let hostOptions, networkOptions;
    class Query {
      async cancelQueries() {}
      clear() {}
      getQueryCache() {
        return { getAll: () => [] };
      }
      getMutationCache() {
        return { getAll: () => [] };
      }
    }
    const resource = compiled(
      read(options, "resource-host-v3.ts"),
      "resource-host-v3.ts",
      {
        "@tanstack/react-query": { QueryClient: Query },
        "@foundation/session/host-v3": {
          createHostSessionV3: async (input) => {
            hostOptions = input;
            return { fixture: true };
          },
        },
        "@foundation/native-network/v3": {
          createFencedNativeSessionNetworkProviderV3: async (
            _binding,
            input,
          ) => {
            networkOptions = input;
            return { fixture: true };
          },
        },
        "@foundation/security": {
          createNativeDigest: (binding) => (value) => binding.sha256(value),
        },
      },
    );
    const lifecycle = Object.fromEntries(
      [
        "getLifecycleCapabilitiesV3",
        "admitIdentityV3",
        "beginIdentityCleanupV3",
        "completeIdentityCleanupV3",
        "inspectRetiredIdentityV3",
        "compactIdentityMetadataV3",
      ].map((method) => [method, async () => {}]),
    );
    const native = {
      FoundationNetwork: {
        ...lifecycle,
        ...Object.fromEntries(
          [
            "requestV3",
            "downloadV3",
            "uploadV3",
            "pickUploadV3",
            "releaseTransferV3",
            "cancel",
            "cancelScope",
          ].map((method) => [method, async () => {}]),
        ),
      },
      FoundationFiles: {
        ...lifecycle,
        ...Object.fromEntries(
          [
            "openStorageLeaseV3",
            "readStorageV3",
            "writeStorageAtomicV3",
            "inspectStorageWriteV3",
          ].map((method) => [method, async () => {}]),
        ),
      },
      FoundationImage: { ...lifecycle },
      FoundationDebug: { ...lifecycle },
      FoundationSecurity: { sha256: async () => "a".repeat(64) },
    };
    const input = {
      native,
      session: { authenticationMode: "anonymous-only" },
      site: {
        environment: "production",
        baseUrl: "https://api.example.test/",
        authentication: "anonymous-only",
      },
      bootId: "boot-real",
      signal: new AbortController().signal,
    };
    await resource.attachResourceHostV3(input);
    assert.equal(networkOptions.moduleId, "host-session");
    assert.equal(hostOptions.storage, native.FoundationFiles);
    assert.equal(hostOptions.domains.debug, native.FoundationDebug);
    assert.equal(hostOptions.native, input.session);
    assert(hostOptions.createQuery() instanceof Query);
    assert.throws(
      () =>
        hostOptions.beforeRestore({
          ...sessionState,
          accountId: "old-business",
          phase: "authenticated",
        }),
      /real authentication/,
    );
    await assert.rejects(
      resource.attachResourceHostV3({
        ...input,
        site: { ...input.site, baseUrl: null },
      }),
      /real site baseUrl/,
    );
    await assert.rejects(
      resource.attachResourceHostV3({
        ...input,
        native: { ...native, FoundationDebug: undefined },
      }),
      /FoundationDebug V3 unavailable/,
    );
    await assert.rejects(
      resource.attachResourceHostV3({
        ...input,
        session: { authenticationMode: "trusted-provider" },
      }),
      /modes differ/,
    );
  }));

test("native V3 shell delegates real four-domain owners and generates actual build identity hooks", () =>
  fixture(async ({ options }) => {
    generate(options);
    const kotlin = read(
      options,
      "android/app/src/main/java/org/example/combineda/FoundationResourceHost.kt",
    );
    for (const owner of [
      "FoundationStorageLifecycleOwnerV3",
      "FoundationImageLifecycleOwnerV3",
      "FoundationNetworkLifecycleOwnerV3",
      "FoundationDebugPhysicalRuntime.owner",
    ])
      assert.ok(kotlin.includes(owner));
    assert.match(kotlin, /initializeResourceOwners\(context\)/);
    assert.match(
      kotlin,
      /if \(BuildConfig\.FOUNDATION_CANDIDATE_KEY_PROVIDER_ENABLED\)/,
    );
    assert.match(
      read(options, "android/app/build.gradle"),
      /apply from: 'foundation-runtime.gradle'/,
    );
    assert.match(
      read(options, "android/app/foundation-runtime.gradle"),
      /generate\$\{cap\}BuildConfig/,
    );
    assert.match(
      read(options, "android/app/foundation-runtime.gradle"),
      /runtime-identity\.mjs/,
    );
    const ios = read(options, "ios/CombinedA/FoundationResourceHost.inc");
    assert.match(ios, /FoundationInstalledModulePolicyV3/);
    assert.match(ios, /FoundationSessionInitializeResourceOwnersV3/);
    assert.match(ios, /FoundationSessionDebugLifecycleV3/);
    assert.match(ios, /FoundationImageExistingSessionInstallationProvider/);
    assert.match(
      read(options, "ios/CombinedA.xcodeproj/project.pbxproj"),
      /Foundation runtime build identity/,
    );
    assert.match(
      read(options, "scripts/foundation-runtime-ios.mjs"),
      /produceRuntimeIdentity/,
    );
    assert.match(
      read(options, "scripts/foundation-runtime-ios.mjs"),
      /TARGET_BUILD_DIR/,
    );
    assert.doesNotMatch(
      read(options, "scripts/foundation-runtime-ios.mjs"),
      /installationFixture|android:sha256:/,
    );
    assert.equal(
      JSON.parse(read(options, "foundation-native-policy-inputs.json"))
        .resourceProtocol,
      2,
    );
    assert.equal(
      JSON.parse(read(options, "native-policy/native-host-manifest.json"))
        .artifactPublicKeys.constructor,
      Object,
    );
    assert.equal(
      JSON.parse(read(options, "package.json")).devDependencies[
        "@foundation/federation-build"
      ],
      "0.1.0-next.3",
    );
  }));

test("V3 requires explicit matching pre-reviewed platform policies and preserves policy resource bytes", () =>
  fixture(async ({ root, options }) => {
    const policy = reviewedNativePolicy(root, options["application-id"]);
    generate({
      ...options,
      "foundation-native-policy-directory": policy.directory,
    });
    assert.equal(
      JSON.parse(read(options, "consumer.json")).generatedNativeDefault,
      3,
    );
    assert.match(
      read(options, "android/app/build.gradle"),
      /'FOUNDATION_CANDIDATE_KEY_PROVIDER_ENABLED', 'true'/,
    );
    assert.ok(
      read(options, "android/app/build.gradle").includes(
        policy.host.candidateSigningPolicies.android.hash,
      ),
    );
    assert.ok(
      read(options, "ios/CombinedA/Info.plist").includes(
        policy.host.candidateSigningPolicies.ios.hash,
      ),
    );
    assert.match(
      read(options, "ios/CombinedA/Foundation.entitlements"),
      /FIXTURETEAM\.org\.example\.combineda/,
    );
    assert.match(
      read(options, "ios/CombinedA.xcodeproj/project.pbxproj"),
      /CODE_SIGN_ENTITLEMENTS/,
    );
    assert.equal(
      read(options, "native-policy/native-host-manifest.json"),
      fs.readFileSync(
        path.join(policy.directory, "native-host-manifest.json"),
        "utf8",
      ),
    );
    assert.equal(
      JSON.parse(read(options, "foundation-native-policy-inputs.json")).inputs
        .length,
      6,
    );
  }));

for (const mutation of ["appId", "hash", "platform", "group", "diagnostics"]) {
  test("V3 rejects invalid reviewed native input: " + mutation, () =>
    fixture(async ({ root, options }) => {
      const policy = reviewedNativePolicy(root, options["application-id"]);
      if (mutation === "appId") policy.host.applicationId = "org.other.app";
      if (mutation === "hash")
        policy.host.candidateSigningPolicies.android.hash = "b".repeat(64);
      if (mutation === "platform")
        delete policy.host.candidateSigningPolicies.ios;
      if (mutation === "group") {
        const file = path.join(policy.directory, "ios-signing.json");
        const value = JSON.parse(fs.readFileSync(file));
        value.accessGroup = "OTHER.org.example.combineda";
        policy.write("ios-signing.json", value);
      }
      if (mutation === "diagnostics")
        policy.write("module-host-acceptance.json", {
          schemaVersion: 1,
          enabled: true,
        });
      policy.write("host-policy.json", policy.host);
      assert.throws(() =>
        generate({
          ...options,
          "foundation-native-policy-directory": policy.directory,
        }),
      );
      assert.equal(fs.existsSync(options.destination), false);
    }),
  );
}
