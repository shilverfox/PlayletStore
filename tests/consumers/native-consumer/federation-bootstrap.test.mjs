import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ts from "typescript";
import { generate } from "../../../tools/native-consumer/generate.mjs";
import { candidateSigningPolicyHash } from "@foundation/federation-build/runtime-identity";
import { generateKeyPairSync } from "node:crypto";
const root = path.resolve(import.meta.dirname, "../../..");
const mobileRepackMetadata = path.join(
  root,
  "apps/mobile/node_modules/@callstack/repack/package.json",
);
function evaluate(source, filename, modules, development = false) {
  const output = ts.transpileModule(source, {
    fileName: filename,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
      jsx: ts.JsxEmit.React,
    },
  }).outputText;
  const module = { exports: {} };
  Function(
    "require",
    "module",
    "exports",
    "__DEV__",
    output,
  )(
    (id) => {
      assert.ok(Object.hasOwn(modules, id), `Unexpected dependency: ${id}`);
      return modules[id];
    },
    module,
    module.exports,
    development,
  );
  return module.exports;
}
function actualScript() {
  // The installed 5.4.2 URL helpers execute unchanged. Unused imports are
  // explicit ports; no ScriptManager, network or native loading is modeled here.
  assert.equal(
    JSON.parse(fs.readFileSync(mobileRepackMetadata, "utf8")).version,
    "5.4.2",
  );
  const directory = path.dirname(mobileRepackMetadata);
  const filename = path.join(directory, "dist/modules/ScriptManager/Script.js");
  return evaluate(fs.readFileSync(filename, "utf8"), filename, {
    shallowequal: () => false,
    "./NativeScriptManager.js": {},
    "./normalizePublicKey.js": {},
  }).Script;
}
function resolver(development, platform, actualMethods) {
  const calls = [],
    scriptIds = [];
  // Opaque URL functions are explicit Repack ports, not a mirror of URL logic.
  // Core tests prove exact pass-through without needing mobile dependencies.
  const urls = {
    dev: () => assert.fail("core test must not evaluate the opaque dev URL"),
    file: () => assert.fail("core test must not evaluate the opaque file URL"),
  };
  const Script = actualMethods ?? {
    getDevServerURL: () => urls.dev,
    getFileSystemURL: () => urls.file,
  };
  let resolve;
  const shared = {
    addResolver(fn, options) {
      assert.equal(options.key, "foundation-host-main-chunks");
      resolve = fn;
    },
  };
  evaluate(
    fs.readFileSync(
      path.join(
        root,
        "tools/native-consumer/templates/federation/bootstrap.js",
      ),
      "utf8",
    ),
    "bootstrap.js",
    {
      "@callstack/repack/client": {
        Script: {
          getDevServerURL(id) {
            calls.push("dev");
            scriptIds.push(id);
            return Script.getDevServerURL(id);
          },
          getFileSystemURL(id) {
            calls.push("file");
            scriptIds.push(id);
            return Script.getFileSystemURL(id);
          },
        },
        ScriptManager: { shared },
      },
      "react-native": { Platform: { OS: platform } },
    },
    development,
  );
  return { resolve, calls, scriptIds, urls };
}
test("host main chunks pass the dev-server URL port unchanged with platform query", () => {
  for (const platform of ["android", "ios"]) {
    const { resolve, calls, scriptIds, urls } = resolver(true, platform),
      locator = resolve("resource-host-v3_ts", "main");
    assert.equal(locator.url, urls.dev);
    assert.equal(locator.cache, false);
    assert.deepEqual(locator.query, { platform });
    assert.deepEqual(calls, ["dev"]);
    assert.deepEqual(scriptIds, ["resource-host-v3_ts"]);
  }
});
test("production main chunks are embedded-only with no HTTP or container fallback", () => {
  for (const platform of ["android", "ios"]) {
    const { resolve, calls, scriptIds, urls } = resolver(false, platform),
      locator = resolve("resource-host-v3_ts", "main");
    assert.equal(locator.url, urls.file);
    assert.deepEqual(Object.keys(locator), ["url"]);
    assert.deepEqual(calls, ["file"]);
    assert.deepEqual(scriptIds, ["resource-host-v3_ts"]);
  }
});
test(
  "available installed Repack 5.4.2 URL helpers preserve actual development and embedded path semantics",
  {
    skip:
      !fs.existsSync(mobileRepackMetadata) &&
      "Optional apps/mobile Repack peer is not installed; core bootstrap port tests still run",
  },
  () => {
    const Script = actualScript();
    for (const platform of ["android", "ios"]) {
      const development = resolver(true, platform, Script).resolve(
        "resource-host-v3_ts",
        "main",
      );
      assert.equal(
        development.url({
          p: `http://actual-dev-host:8123/${platform}/`,
          u: (id) => id + ".chunk.bundle",
        }),
        `http://actual-dev-host:8123/${platform}/resource-host-v3_ts.chunk.bundle`,
      );
      const production = resolver(false, platform, Script).resolve(
        "resource-host-v3_ts",
        "main",
      );
      assert.equal(
        production.url({
          get p() {
            assert.fail("production read network public path");
          },
          u: (id) => id + ".chunk.bundle",
        }),
        "file:///resource-host-v3_ts.chunk.bundle",
      );
    }
  },
);
test("remote callers, containers and unsafe paths receive no host resolver grant", () => {
  for (const development of [true, false]) {
    const { resolve, calls } = resolver(development, "android");
    for (const caller of [undefined, "demo_a", "demo_b", "main/other", ""])
      assert.equal(resolve("safe_chunk", caller), undefined);
    for (const id of [
      "../secret",
      "safe/other",
      "safe\\other",
      "x..y",
      ".",
      "..",
      "file:///a",
      "https://a/x",
      "a?x",
      "a#x",
      "a%2fb",
      "a\n",
      "",
    ])
      assert.equal(resolve(id, "main"), undefined);
    assert.deepEqual(calls, []);
  }
});
test("generated Foundation/Federation entries register host resolver before App or registry; Metro does not include it", () => {
  const temporary = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-bootstrap-generation-"),
  );
  try {
    const options = {
      base: "foundation",
      name: "BootstrapHost",
      "application-id": "org.foundation.bootstrap",
      platforms: "android,ios",
      registry: "https://packages.example.test",
    };
    const metro = path.join(temporary, "metro"),
      federation = path.join(temporary, "federation");
    generate({ ...options, destination: metro });
    generate({ ...options, bundler: "federation", destination: federation });
    const reviewed = path.join(temporary, "synthetic-policy");
    fs.mkdirSync(reviewed);
    const put = (name, value) =>
      fs.writeFileSync(path.join(reviewed, name), JSON.stringify(value));
    const policies = {
      android: {
        formatVersion: 1,
        protocolVersion: 1,
        platform: "android-device",
        appId: options["application-id"],
        signingCertificateSha256: "a".repeat(64),
      },
      ios: {
        formatVersion: 1,
        protocolVersion: 1,
        platform: "ios-device",
        appId: options["application-id"],
        appIdentifierPrefix: "FIXTURETEAM",
        accessGroup: "FIXTURETEAM." + options["application-id"],
        teamIdentifier: "FIXTURETEAM",
      },
    };
    for (const [platform, value] of Object.entries(policies))
      put(platform + ".json", value);
    put("host-policy.json", {
      schemaVersion: 1,
      applicationId: options["application-id"],
      resourceProtocol: 3,
      authentication: "anonymous-only",
      candidateSigningPolicies: Object.fromEntries(
        Object.entries(policies).map(([platform, value]) => [
          platform,
          { file: platform + ".json", hash: candidateSigningPolicyHash(value) },
        ]),
      ),
    });
    const publicKey = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
      .publicKey.export({ type: "spki", format: "der" })
      .toString("base64");
    put("native-host-manifest.json", {
      schemaVersion: 1,
      hostModules: ["host-session"],
      internalModules: ["debug-host"],
      artifactPublicKeys: { synthetic: publicKey },
      controlServices: {},
    });
    put("host-modules.json", {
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
    put("module-host-acceptance.json", { schemaVersion: 1, enabled: false });
    put("native-devtools.json", {
      schemaVersion: 1,
      appId: options["application-id"],
      sdkVersion: "1.0.0",
      sdkCapabilities: [],
      trustedSessionOrigins: ["https://fixture.invalid"],
      trustedArtifactOrigins: ["https://fixture.invalid"],
      artifactBaseUrls: { demo: "https://fixture.invalid/demo/" },
      identities: { demo: { expose: "./App", identity: "demo:v1" } },
      allowLoopbackHttp: false,
    });
    const devtools = path.join(temporary, "devtools");
    generate({
      ...options,
      bundler: "federation",
      devtools: "true",
      "foundation-native-policy-directory": reviewed,
      destination: devtools,
    });
    assert.equal(
      fs.existsSync(path.join(metro, "federation/bootstrap.js")),
      false,
    );
    assert.doesNotMatch(
      fs.readFileSync(path.join(metro, "index.js"), "utf8"),
      /repack|bootstrap|ScriptManager/,
    );
    const generatedBootstrap = fs.readFileSync(
      path.join(federation, "federation/bootstrap.js"),
      "utf8",
    );
    assert.doesNotMatch(
      fs.readFileSync(path.join(federation, "federation/remote.js"), "utf8"),
      /bootstrap|addResolver/,
    );
    for (const [filename, source] of [
      ["index.js", fs.readFileSync(path.join(federation, "index.js"), "utf8")],
      [
        "federation/host.js",
        fs.readFileSync(path.join(federation, "federation/host.js"), "utf8"),
      ],
      [
        "index.devtools.js",
        fs.readFileSync(path.join(devtools, "index.devtools.js"), "utf8"),
      ],
      [
        "index.js (DevTools production)",
        fs.readFileSync(path.join(devtools, "index.js"), "utf8"),
      ],
    ]) {
      let registered = false,
        appLoaded = false,
        polyfillReady = false;
      const native = {
        AppRegistry: {
          registerComponent() {
            assert.equal(registered, true);
          },
        },
        Platform: { OS: "android" },
      };
      const client = {
        Script: {
          getDevServerURL: () =>
            assert.fail("entry registration must not fetch a chunk"),
          getFileSystemURL: () =>
            assert.fail("entry registration must not load a chunk"),
        },
        ScriptManager: {
          shared: {
            addResolver() {
              registered = true;
            },
          },
        },
      };
      const bootstrap = () => {
        evaluate(generatedBootstrap, "bootstrap.js", {
          "react-native": native,
          "@callstack/repack/client": client,
          "react-native-url-polyfill/auto": {},
        });
        return {};
      };
      const modules = {
        "react-native-url-polyfill/auto": {},
        react: { Component: class {} },
        "react-native": native,
        "@foundation/core": {},
        "@module-federation/enhanced/runtime": {},
        "@callstack/repack/client": client,
        "@foundation/native-debug/devtools": {
          createDevtoolsController() {
            assert.fail("controller eagerly created");
          },
        },
        "./modules.json": {},
        "./bootstrap": null,
        "./federation/bootstrap": null,
        "./App": null,
        "../App": null,
        "./federation/host": null,
      };
      const modulePorts = new Proxy(modules, {
        get(target, key) {
          if (key === "react-native-url-polyfill/auto") {
            polyfillReady = true;
            return {};
          }
          if (key === "./bootstrap" || key === "./federation/bootstrap") {
            assert.equal(polyfillReady, true, filename);
            return bootstrap();
          }
          if (["./App", "../App", "./federation/host"].includes(key)) {
            assert.equal(polyfillReady, true, filename);
            assert.equal(registered, true, filename);
            appLoaded = true;
            return () => null;
          }
          return target[key];
        },
      });
      evaluate(source, filename, modulePorts);
      assert.equal(registered, true, filename);
      assert.equal(appLoaded, true, filename);
    }
    assert.match(
      fs.readFileSync(
        path.join(federation, "android/app/foundation-runtime.gradle"),
        "utf8",
      ),
      /sourceInputs.add\('federation'\)/,
    );
    assert.match(
      fs.readFileSync(
        path.join(federation, "scripts/foundation-runtime-ios.mjs"),
        "utf8",
      ),
      /sourceInputs.push\("federation"\)/,
    );
    const packageFiles = JSON.parse(
      fs.readFileSync(
        path.join(root, "tools/native-consumer/package.json"),
        "utf8",
      ),
    ).files;
    assert.ok(packageFiles.includes("templates/federation/bootstrap.js"));
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
});
