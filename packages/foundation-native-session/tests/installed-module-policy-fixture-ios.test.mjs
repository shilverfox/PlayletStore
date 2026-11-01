import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { spawnSync } from "./native-port-process.mjs";
const root = path.resolve(import.meta.dirname, "../../..");
const enabled =
  process.platform === "darwin" &&
  process.env.FOUNDATION_NATIVE_INSTALLED_POLICY_TESTS === "1";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const canonical = (value) =>
  Array.isArray(value)
    ? "[" + value.map(canonical).join(",") + "]"
    : value && typeof value === "object"
      ? "{" +
        Object.keys(value)
          .sort()
          .map((key) => JSON.stringify(key) + ":" + canonical(value[key]))
          .join(",") +
        "}"
      : JSON.stringify(value);

test(
  "actual iOS public internal policy isolates diagnostic fixtures by compiled internal role",
  { skip: !enabled },
  async (t) => {
    const work = mkdtempSync(
      path.join(tmpdir(), "foundation-ios-policy-fixture-"),
    );
    try {
      const contents = path.join(work, "Policy.app/Contents"),
        resources = path.join(contents, "Resources"),
        binary = path.join(contents, "MacOS/policy"),
        include = path.join(work, "include");
      mkdirSync(resources, { recursive: true });
      mkdirSync(path.dirname(binary));
      mkdirSync(include);
      writeFileSync(
        path.join(contents, "Info.plist"),
        '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>org.foundation.PolicyFixture</string><key>CFBundleExecutable</key><string>policy</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>',
      );
      for (const [label, name] of [
        ["Http", "http"],
        ["Storage", "storage"],
      ])
        symlinkSync(
          path.join(root, `packages/foundation-native-${name}/ios`),
          path.join(include, "FoundationNative" + label),
          "dir",
        );
      const source = path.join(
          root,
          "packages/foundation-native-session/ios/FoundationInstalledModulePolicyV3.mm",
        ),
        helper = path.join(
          import.meta.dirname,
          "installed-module-policy-fixture-ios.mm",
        );
      const args = [
        "clang++",
        "-std=c++20",
        "-fobjc-arc",
        "-framework",
        "Foundation",
        "-framework",
        "Security",
        "-I",
        include,
        `-DFOUNDATION_INSTALLED_POLICY_SOURCE="${source}"`,
        helper,
        path.join(
          root,
          "packages/foundation-native-storage/ios/FoundationResourceJsonV3.mm",
        ),
        "-x",
        "objective-c++",
        path.join(
          root,
          "packages/foundation-native-storage/ios/ResourceSessionAuthorityV3.m",
        ),
        "-o",
        binary,
      ];
      const compiled = spawnSync("xcrun", args, {
        cwd: root,
        encoding: "utf8",
        timeout: 120000,
      });
      assert.equal(compiled.status, 0, compiled.stderr);
      const sdk = spawnSync(
        "xcrun",
        ["--sdk", "iphonesimulator", "--show-sdk-path"],
        { encoding: "utf8" },
      );
      assert.equal(sdk.status, 0, sdk.stderr);
      const target = spawnSync(
        "xcrun",
        [
          "clang++",
          "-std=c++20",
          "-fobjc-arc",
          "-fsyntax-only",
          "-target",
          "arm64-apple-ios15.1-simulator",
          "-isysroot",
          sdk.stdout.trim(),
          "-I",
          include,
          `-DFOUNDATION_INSTALLED_POLICY_SOURCE="${source}"`,
          helper,
        ],
        { cwd: root, encoding: "utf8", timeout: 120000 },
      );
      assert.equal(target.status, 0, target.stderr);
      const { privateKey, publicKey } = generateKeyPairSync("ec", {
          namedCurve: "prime256v1",
        }),
        pub = publicKey
          .export({ type: "spki", format: "der" })
          .toString("base64");
      const scope = {
        appId: "org.foundation.PolicyFixture",
        environment: "production",
        channel: "stable",
      };
      const service = {
        scope,
        origin: "https://fixture.invalid",
        provisionOrigin: "https://fixture.invalid",
      };
      const body = {
        schemaVersion: 1,
        moduleId: "demo",
        platform: "ios",
        engineId: "hermes",
        bundleFormat: "javascript",
        runtimeId: "ios:sha256:" + "a".repeat(64),
        basePackageFingerprint: "b".repeat(64),
        runtimeScope: "build-inputs",
        files: [{ path: "app.js", size: 5, sha256: sha("hello") }],
      };
      const manifest = {
        ...body,
        artifactId: "sha256:" + sha(canonical(body)),
      };
      const asset = (name, value) =>
        writeFileSync(
          path.join(resources, name + ".json"),
          JSON.stringify(value),
        );
      const envelope = (keyId) => ({
        manifest,
        signature: {
          algorithm: "ecdsa-p256-sha256",
          keyId,
          value: sign(
            "sha256",
            Buffer.from(canonical(manifest)),
            privateKey,
          ).toString("base64"),
        },
      });
      const reset = ({
        marker = false,
        hostMarker = false,
        controls = false,
        external = false,
        acceptance = false,
      } = {}) => {
        for (const name of [
          "installationFixture",
          "configFixture",
          "upgradeFixture",
        ])
          rmSync(path.join(resources, name + ".json"), { force: true });
        asset("native-host-manifest", {
          schemaVersion: 1,
          hostModules: [
            "host-session",
            "host-configuration",
            ...(hostMarker ? ["host-native-diagnostics"] : []),
          ],
          internalModules: marker
            ? ["debug-host", "host-native-diagnostics"]
            : ["debug-host"],
          artifactPublicKeys: { compiled: pub },
          controlServices: controls ? { configuration: service } : {},
        });
        asset("host-modules", {
          schemaVersion: 1,
          modules: {
            demo: {
              runtimeIdentity: "demo:v1",
              expose: "./App",
              entryRoute: "App",
              usages: [],
            },
          },
        });
        asset(
          "module-host-acceptance",
          acceptance
            ? {
                enabled: true,
                release: { artifactPublicKeys: { accepted: pub } },
                scope,
                configuration: {
                  origin: service.origin,
                  provisionOrigin: service.provisionOrigin,
                },
              }
            : { enabled: false },
        );
        asset("native-runtime-compatibility", {
          schemaVersion: 1,
          platform: "ios",
          engineId: "hermes",
          bundleFormat: "javascript",
          runtimeId: body.runtimeId,
          basePackageFingerprint: body.basePackageFingerprint,
          profile: external ? "production" : "module-acceptance",
          runtimeScope: "build-inputs",
        });
        asset("testEnvelope", envelope(acceptance ? "accepted" : "compiled"));
      };
      const fixtures = () => {
        asset("installationFixture", { ios: { publicKey: pub } });
        asset("configFixture", { enabled: false });
        asset("upgradeFixture", { enabled: false });
      };
      const run = (expected, allowed = false, external = false) => {
        const result = spawnSync(
          binary,
          [external ? "external" : "internal", allowed ? "allowed" : "denied"],
          { cwd: root, encoding: "utf8", timeout: 10000 },
        );
        assert.equal(result.status, expected, result.stderr || result.stdout);
      };
      await t.test(
        "public debug-host only starts without fixtures; compiled P256 works; no control grant",
        () => {
          reset();
          run(0);
        },
      );
      await t.test(
        "hostModules marker does not opt in and malformed present fixtures confer no privilege",
        () => {
          reset({ hostMarker: true });
          for (const name of [
            "installationFixture",
            "configFixture",
            "upgradeFixture",
          ])
            writeFileSync(path.join(resources, name + ".json"), "not JSON");
          run(0);
        },
      );
      await t.test(
        "compiled keys and configured control services remain independent",
        () => {
          reset({ controls: true });
          run(0, true);
        },
      );
      await t.test(
        "explicit acceptance keys and configuration work without diagnostic marker or files",
        () => {
          reset({ acceptance: true });
          run(0, true);
        },
      );
      await t.test(
        "external production ignores internal diagnostic marker",
        () => {
          reset({ marker: true, external: true });
          run(0, false, true);
        },
      );
      await t.test(
        "explicit Main marker requires every fixture and does not silently default",
        () => {
          for (const missing of [
            "installationFixture",
            "configFixture",
            "upgradeFixture",
          ]) {
            reset({ marker: true });
            fixtures();
            rmSync(path.join(resources, missing + ".json"));
            run(2);
          }
        },
      );
      await t.test(
        "explicit Main marker rejects invalid JSON, missing key, and non-Boolean enabled",
        () => {
          for (const bad of [
            "installationFixture",
            "configFixture",
            "upgradeFixture",
          ]) {
            reset({ marker: true });
            fixtures();
            writeFileSync(path.join(resources, bad + ".json"), "{broken");
            run(2);
          }
          for (const value of [
            { ios: {} },
            { ios: { publicKey: "" } },
            { ios: { publicKey: 1 } },
          ]) {
            reset({ marker: true });
            fixtures();
            asset("installationFixture", value);
            run(2);
          }
          for (const name of ["configFixture", "upgradeFixture"])
            for (const value of [{}, { enabled: 1 }, { enabled: "false" }]) {
              reset({ marker: true });
              fixtures();
              asset(name, value);
              run(2);
            }
        },
      );
      await t.test(
        "Main marker with valid fixtures retains diagnostic key and configured origin",
        () => {
          reset({ marker: true });
          fixtures();
          asset("testEnvelope", envelope("diagnostic-only"));
          asset("configFixture", {
            enabled: true,
            scope,
            origin: service.origin,
            provisionUrl: "https://fixture.invalid/provision",
          });
          run(0, true);
        },
      );
      await t.test(
        "invalid compiled or diagnostic signatures still reject",
        () => {
          reset();
          asset("testEnvelope", {
            ...envelope("compiled"),
            signature: {
              algorithm: "ecdsa-p256-sha256",
              keyId: "compiled",
              value: Buffer.alloc(70).toString("base64"),
            },
          });
          run(2);
          reset({ marker: true });
          fixtures();
          asset("installationFixture", { ios: { publicKey: "not-a-key" } });
          asset("testEnvelope", envelope("diagnostic-only"));
          run(2);
        },
      );
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  },
);
