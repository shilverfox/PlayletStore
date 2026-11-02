import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateKeyPairSync } from "node:crypto";
import { generate } from "../../../tools/native-consumer/generate.mjs";
import { candidateSigningPolicyHash } from "@foundation/federation-build/runtime-identity";
import ts from "typescript";
import { renderDevtoolsEntry } from "../../../tools/native-consumer/devtools-templates.mjs";
import {
  assertCurrentSdkCoordinates,
  currentSdkVersion,
} from "./current-sdk-packages.mjs";
function fixture(work) {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-devtools-profile-"),
  );
  try {
    return work(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
function input(root) {
  const id = "org.example.devtools";
  const dir = path.join(root, "reviewed");
  fs.mkdirSync(dir);
  const write = (name, value) =>
    fs.writeFileSync(path.join(dir, name), JSON.stringify(value));
  const policies = {
    android: {
      formatVersion: 1,
      protocolVersion: 1,
      platform: "android-device",
      appId: id,
      signingCertificateSha256: "a".repeat(64),
    },
    ios: {
      formatVersion: 1,
      protocolVersion: 1,
      platform: "ios-device",
      appId: id,
      appIdentifierPrefix: "FIXTURETEAM",
      accessGroup: "FIXTURETEAM." + id,
      teamIdentifier: "FIXTURETEAM",
    },
  };
  for (const [platform, value] of Object.entries(policies))
    write(platform + ".json", value);
  write("host-policy.json", {
    schemaVersion: 1,
    applicationId: id,
    resourceProtocol: 3,
    authentication: "anonymous-only",
    candidateSigningPolicies: Object.fromEntries(
      Object.entries(policies).map(([p, v]) => [
        p,
        { file: p + ".json", hash: candidateSigningPolicyHash(v) },
      ]),
    ),
  });
  const key = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
    .publicKey.export({ type: "spki", format: "der" })
    .toString("base64");
  write("native-host-manifest.json", {
    schemaVersion: 1,
    hostModules: ["host-session"],
    internalModules: ["debug-host"],
    artifactPublicKeys: { test: key },
    controlServices: {},
  });
  write("host-modules.json", {
    schemaVersion: 1,
    modules: {
      demo: {
        runtimeIdentity: "demo:v1",
        expose: "./App",
        entryRoute: "App",
        usages: ["debug"],
      },
    },
  });
  write("module-host-acceptance.json", { schemaVersion: 1, enabled: false });
  write("native-devtools.json", {
    schemaVersion: 1,
    appId: id,
    sdkVersion: "1.0.0",
    sdkCapabilities: [],
    trustedSessionOrigins: ["https://debug.example"],
    trustedArtifactOrigins: ["https://artifacts.example"],
    artifactBaseUrls: { demo: "https://artifacts.example/demo/" },
    identities: { demo: { identity: "demo:v1", expose: "./App" } },
    allowLoopbackHttp: false,
  });
  return {
    base: "foundation",
    bundler: "federation",
    devtools: "true",
    name: "DebugConsumer",
    "application-id": id,
    platforms: "android,ios",
    registry: "https://packages.example.test",
    "foundation-native-policy-directory": dir,
    "foundation-base-url": "https://api.example/",
    destination: path.join(root, "app"),
  };
}
test("generated Debug uses optional SDK and native V3; Release retains camera-free entry and lifecycle bridge", () =>
  fixture((root) => {
    const options = input(root);
    generate(options);
    const read = (p) =>
      fs.readFileSync(path.join(options.destination, p), "utf8");
    assert.match(
      read("index.devtools.js"),
      /@foundation\/native-debug\/devtools/,
    );
    for (const entry of ["index.js", "index.devtools.js"])
      assert.ok(
        read(entry).startsWith('import "react-native-url-polyfill/auto";\n'),
      );
    assert.equal(
      JSON.parse(read("package.json")).dependencies[
        "react-native-url-polyfill"
      ],
      "4.0.0",
    );
    assert.doesNotMatch(read("index.js"), /devtools|Remote|loadRemote/);
    assert.match(
      read("rspack.config.mjs"),
      /mode === "production" \? "\.\/index.js" : "\.\/index.devtools.js"/,
    );
    assert.match(read("rspack.config.mjs"), /remotes: \{\}/);
    assert.match(
      read("android/app/build.gradle"),
      /debugImplementation project\(':foundation-native-debug-bridge'\)/,
    );
    assert.doesNotMatch(
      read("android/app/build.gradle"),
      /(?:releaseImplementation|implementation) project\(':foundation-native-debug-bridge'\)/,
    );
    const prefix = "android/app/src/";
    const folder = "java/org/example/devtools/";
    assert.match(
      read(prefix + "debug/" + folder + "FoundationDevtoolsAdapter.kt"),
      /org.foundation.debugtools.FoundationDebugPackage/,
    );
    assert.doesNotMatch(
      read(prefix + "release/" + folder + "FoundationDevtoolsAdapter.kt"),
      /org.foundation.debugtools|Camera/,
    );
    assert.doesNotMatch(
      read("ios/DebugConsumer/Info.plist"),
      /NSCameraUsageDescription/,
    );
    assert.match(
      read("ios/DebugConsumer/Info-Debug.plist"),
      /NSCameraUsageDescription/,
    );
    const pbx = read("ios/DebugConsumer.xcodeproj/project.pbxproj");
    const debug = pbx
      .match(/name = Debug; buildSettings = \{[^}]*INFOPLIST_FILE[^}]*\}/g)
      .join("");
    const release = pbx
      .match(/name = Release; buildSettings = \{[^}]*INFOPLIST_FILE[^}]*\}/g)
      .join("");
    assert.match(debug, /Info-Debug.plist/);
    assert.doesNotMatch(release, /Info-Debug|FOUNDATION_DEVTOOLS_ENABLED=1/);
    assert.match(
      read("ios/Podfile"),
      /FoundationNativeDebug\/Bridge.*configurations => \['Debug'\]/,
    );
    assert.match(
      read("ios/DebugConsumer/FoundationResourceHost.inc"),
      /#if !FOUNDATION_DEVTOOLS_ENABLED/,
    );
    assert.match(read("App.tsx"), /onResourceHost\?\.\(host\)/);
    assert.equal(
      JSON.parse(read("consumer.json")).devtools.nativeRuntimeVerified,
      false,
    );
  }));
test("wrong native declarations or unsecured iOS origins fail before creating consumer", () => {
  for (const mutation of ["identity", "http"])
    fixture((root) => {
      const options = input(root);
      const p = path.join(
        options["foundation-native-policy-directory"],
        "native-devtools.json",
      );
      const config = JSON.parse(fs.readFileSync(p));
      if (mutation === "identity") config.identities.demo.identity = "other";
      else config.allowLoopbackHttp = true;
      fs.writeFileSync(p, JSON.stringify(config));
      assert.throws(() => generate(options), /DevTools|devtools/i);
      assert.equal(fs.existsSync(options.destination), false);
    });
});
test("DevTools cannot silently activate on default V2, Metro or Connectivity", () =>
  fixture((root) => {
    const options = input(root);
    for (const change of [
      { "foundation-native-policy-directory": undefined },
      { bundler: "metro" },
      { base: "connectivity" },
    ]) {
      assert.throws(
        () => generate({ ...options, ...change }),
        /DevTools|devtools|Foundation|foundation/,
      );
      assert.equal(fs.existsSync(options.destination), false);
    }
  }));

test("generated DevTools status renders finite public snapshot codes without exposing arbitrary diagnostics", () =>
  fixture((root) => {
    const options = input(root);
    generate(options);
    const filename = path.join(options.destination, "index.devtools.js");
    assert.equal(
      fs.readFileSync(filename, "utf8"),
      renderDevtoolsEntry({
        name: options.name,
        identity: options["application-id"],
      }),
    );
    const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      fileName: filename,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText;
    const renderStatus = (snapshot) => {
      let Component,
        index = 0;
      const values = [null, snapshot, "", ""];
      const React = {
        Component: class {},
        createElement: (type, props, ...children) => ({
          type,
          props,
          children,
        }),
        useState: () => [
          values[index++],
          () => assert.fail("render must not mutate state"),
        ],
        useRef: () => ({ current: null }),
        useCallback: (callback) => callback,
        useEffect: () => {},
      };
      const ports = {
        "./federation/bootstrap": {},
        "react-native-url-polyfill/auto": {},
        react: React,
        "react-native": {
          AppRegistry: {
            registerComponent(name, factory) {
              assert.equal(name, "DebugConsumer");
              Component = factory();
            },
          },
          Text: "Text",
          TextInput: "TextInput",
          View: "View",
          Button: "Button",
          NativeModules: {},
        },
        "@callstack/repack/client": { ScriptManager: { shared: {} } },
        "@module-federation/enhanced/runtime": {},
        "@foundation/native-debug/devtools": {
          createDevtoolsController: () =>
            assert.fail("no controller IO while rendering"),
        },
        "./App": () => null,
      };
      const module = { exports: {} };
      Function(
        "require",
        "module",
        "exports",
        source,
      )(
        (name) => {
          assert.ok(Object.hasOwn(ports, name));
          return ports[name];
        },
        module,
        module.exports,
      );
      const tree = Component(),
        text = [];
      const visit = (value) => {
        if (typeof value === "string") text.push(value);
        else if (value?.children) value.children.forEach(visit);
      };
      visit(tree);
      return text.find((value) => value.startsWith("Debug:"));
    };
    for (const errorCode of [
      "invalid-session",
      "session-expired",
      "debug-session-failed",
      "reload-required",
      "debug-cleanup-failed",
      "render-failed",
    ])
      assert.equal(
        renderStatus({ status: "error", errorCode }),
        `Debug: error · ${errorCode} `,
      );
    assert.equal(
      renderStatus({
        status: "error",
        errorCode: "debug-session-failed",
        phase: "module-register",
        causeCode: "E_DEBUG_RECEIPT",
      }),
      "Debug: error · debug-session-failed · module-register / E_DEBUG_RECEIPT ",
    );
    assert.equal(
      renderStatus({
        status: "error",
        errorCode: "debug-session-failed",
        phase: "https://private.invalid/token",
        causeCode: "E_PRIVATE_TOKEN",
      }),
      "Debug: error · debug-session-failed ",
    );
    assert.equal(renderStatus({ status: "idle" }), "Debug: idle ");
    const secret = "https://private.invalid/session?token=do-not-print";
    assert.equal(
      renderStatus({ status: "error", errorCode: secret }),
      "Debug: error · debug-session-failed ",
    );
    assert.equal(
      renderStatus({
        status: "error",
        errorCode: {
          toString() {
            throw Error(secret);
          },
        },
      }),
      "Debug: error · debug-session-failed ",
    );
  }));

for (const profile of ["foundation", "devtools", "release", "module"]) {
  test(`registry ${profile} generation selects current manifest/BOM coordinates`, () =>
    fixture((root) => {
      const options = input(root);
      const policyDirectory = options["foundation-native-policy-directory"];
      const hostFile = path.join(policyDirectory, "native-host-manifest.json");
      const host = JSON.parse(fs.readFileSync(hostFile, "utf8"));
      host.hostModules.push("host-release");
      if (profile === "foundation" || profile === "release")
        host.internalModules = [];
      host.controlServices.release = {
        scope: {
          appId: "logical-service",
          environment: "production",
          channel: "stable",
        },
        origin: "https://release.example",
        provisionOrigin: "https://release.example",
      };
      fs.writeFileSync(hostFile, JSON.stringify(host));
      const modulesFile = path.join(policyDirectory, "host-modules.json");
      const modules = JSON.parse(fs.readFileSync(modulesFile, "utf8"));
      modules.modules.demo.usages = ["debug", "release"];
      fs.writeFileSync(modulesFile, JSON.stringify(modules));
      if (profile === "foundation") options.bundler = "metro";
      if (profile === "foundation" || profile === "release")
        delete options.devtools;
      if (profile === "release" || profile === "module")
        options["release-runtime"] = "true";
      const result = generate(options);
      assert.equal(result.nativeRuntimeVerified, false);
      const manifest = JSON.parse(
        fs.readFileSync(path.join(options.destination, "package.json"), "utf8"),
      );
      const selected = assertCurrentSdkCoordinates(manifest);
      console.log(
        JSON.stringify({
          currentBomRegistryProfile: profile,
          coordinates: Object.fromEntries(
            selected
              .sort()
              .map((name) => [
                name,
                manifest.dependencies?.[name] ??
                  manifest.devDependencies?.[name] ??
                  manifest.optionalDependencies?.[name],
              ]),
          ),
        }),
      );
      assert.equal(
        selected.includes("@foundation/native-debug"),
        profile === "devtools" || profile === "module",
      );
      assert.equal(
        selected.includes("@foundation/release-runtime"),
        profile === "release" || profile === "module",
      );
      assert.equal(
        manifest.dependencies["@foundation/native-deeplink"],
        currentSdkVersion("@foundation/native-deeplink"),
      );
      if (profile === "module") {
        assert.ok(
          fs.existsSync(
            path.join(options.destination, "federation/bootstrap.js"),
          ),
        );
        assert.ok(
          fs.existsSync(path.join(options.destination, "index.devtools.js")),
        );
        assert.ok(
          fs.existsSync(path.join(options.destination, "release-native.ts")),
        );
      }
    }));
}
