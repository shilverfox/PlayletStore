/** Actual Android policy constructor and authorization with explicit Context/asset
 * ports, real production strict JSON, OkHttp and JCA P256. No device/OS IO claim. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, createHash, sign } from "node:crypto";

const root = path.resolve(import.meta.dirname, "../../..");
const enabled = process.env.FOUNDATION_NATIVE_INSTALLED_POLICY_TESTS === "1";
const canonical = (v) =>
  v && typeof v === "object"
    ? Array.isArray(v)
      ? `[${v.map(canonical).join(",")}]`
      : `{${Object.keys(v)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
          .join(",")}}`
    : JSON.stringify(v);
const sha = (v) => createHash("sha256").update(v).digest("hex");
function jar(directory) {
  for (const e of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, e.name);
    if (e.isFile() && file.endsWith(".jar")) return file;
    if (e.isDirectory()) {
      const found = jar(file);
      if (found) return found;
    }
  }
  return undefined;
}
function command(bin, args, options = {}) {
  const result = spawnSync(bin, args, {
    cwd: root,
    encoding: "utf8",
    timeout: 120000,
    maxBuffer: 8e6,
    ...options,
  });
  assert.equal(
    result.status,
    0,
    result.stdout + result.stderr + String(result.error ?? ""),
  );
  return result.stdout;
}

test(
  "actual native policy separates published DevTools from explicit Main fixture authority",
  { skip: !enabled },
  () => {
    const work = fs.mkdtempSync(
      path.join(os.tmpdir(), "android-installed-policy-"),
    );
    try {
      const cache = path.join(
        os.homedir(),
        ".gradle/caches/modules-2/files-2.1",
      );
      const jars = [
        "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
        "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
        "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
        "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
        "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
        "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
        "org.jetbrains/annotations/13.0",
      ].map((p) => jar(path.join(cache, p)));
      assert.ok(
        jars.every(Boolean),
        "Shared cached Kotlin compiler dependencies required",
      );
      const java = path.join(
        process.env.FOUNDATION_NATIVE_TEST_JDK ??
          "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home",
        "bin/java",
      );
      const classes = path.join(work, "classes");
      const cp = [
        classes,
        jars[1],
        jars.at(-1),
        jar(path.join(cache, "org.json/json/20180813")),
        jar(path.join(cache, "com.squareup.okhttp3/okhttp/4.12.0")),
        jar(path.join(cache, "com.squareup.okio/okio-jvm/3.6.0")),
        path.join(
          process.env.ANDROID_HOME ??
            path.join(os.homedir(), "Library/Android/sdk"),
          "platforms/android-36/android.jar",
        ),
      ].join(path.delimiter);
      const write = (name, text) => {
        const file = path.join(work, name);
        fs.writeFileSync(file, text);
        return file;
      };
      const ports = [
        write(
          "Context.kt",
          `package android.content\nimport java.io.File\nclass Context(directory:File,val filesDir:File){val assets=android.content.res.AssetManager(directory);val applicationContext get()=this;val packageName="org.foundation.policy.fixture"}\n`,
        ),
        write(
          "Assets.kt",
          `package android.content.res\nimport java.io.File\nclass AssetManager(private val directory:File){val opened=mutableListOf<String>();fun open(name:String):java.io.InputStream{opened.add(name);return File(directory,name).inputStream()}}\n`,
        ),
        write(
          "Base64.kt",
          `package android.util\nobject Base64{const val NO_WRAP=2;@JvmStatic fun decode(value:String,flags:Int):ByteArray{check(flags==NO_WRAP);return java.util.Base64.getDecoder().decode(value)}}\n`,
        ),
        write(
          "HttpPorts.kt",
          `package org.foundation.http\ninterface NativeHttpSessionService\ninterface NativeHttpSessionServiceV3\n`,
        ),
      ];
      const session = path.join(
        root,
        "packages/foundation-native-session/android/src/main/java/org/foundation/session",
      );
      const actualInterface =
        /fun interface SessionModuleAuthorizerV3 \{[\s\S]*?\n\}/u.exec(
          fs.readFileSync(
            path.join(session, "SessionHostConfiguration.kt"),
            "utf8",
          ),
        );
      assert.ok(actualInterface);
      ports.push(
        write(
          "ModuleAuthorizer.kt",
          `package org.foundation.session\n${actualInterface[0]}\n`,
        ),
      );
      command(java, [
        "-cp",
        jars.join(path.delimiter),
        "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
        "-no-stdlib",
        "-no-reflect",
        "-classpath",
        cp,
        "-d",
        classes,
        ...ports,
        path.join(session, "FoundationInstalledModulePolicyV3.kt"),
        path.join(
          root,
          "packages/foundation-native-storage/android/src/main/java/org/foundation/storage/FoundationResourceJsonV3.kt",
        ),
        path.join(
          root,
          "packages/foundation-native-storage/android/src/main/java/org/foundation/storage/ResourceSessionAuthorityV3.kt",
        ),
        path.join(
          root,
          "packages/foundation-native-http/android/src/main/java/org/foundation/http/HttpHostConfiguration.kt",
        ),
        path.join(
          root,
          "packages/foundation-native-session/tests/fixtures/android-installed-policy/PolicyCases.kt",
        ),
      ]);
      const compiled = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
      const diagnostic = generateKeyPairSync("ec", {
        namedCurve: "prime256v1",
      });
      const pub = (key) =>
        key.publicKey
          .export({ type: "spki", format: "der" })
          .toString("base64");
      const body = {
        schemaVersion: 1,
        moduleId: "demo_a",
        platform: "android",
        engineId: "hermes",
        bundleFormat: "javascript",
        runtimeId: "android:sha256:" + "a".repeat(64),
        basePackageFingerprint: "b".repeat(64),
        runtimeScope: "build-inputs",
        files: [{ path: "app.js", size: 5, sha256: sha("hello") }],
      };
      const manifest = {
        ...body,
        artifactId: "sha256:" + sha(canonical(body)),
      };
      const envelope = (keyId, key) => ({
        manifest,
        signature: {
          algorithm: "ecdsa-p256-sha256",
          keyId,
          value: sign(
            "sha256",
            Buffer.from(canonical(manifest)),
            key.privateKey,
          ).toString("base64"),
        },
      });
      const service = (appId, channel) => ({
        scope: { appId, environment: "development", channel },
        origin: "https://127.0.0.1:19443",
        provisionOrigin: "https://127.0.0.1:19443",
      });
      const fixture = {
        enabled: true,
        ...service("fixture-app", "diagnostic"),
        provisionUrl: "https://127.0.0.1:19443/provision",
      };
      const allFixtures = {
        "installationFixture.json": { android: { publicKey: pub(diagnostic) } },
        "configFixture.json": fixture,
        "upgradeFixture.json": fixture,
      };
      const defaults = {
        internal: true,
        production: false,
        constructorRejects: false,
        diagnosticKey: false,
        acceptanceKey: false,
        compiledControls: false,
        diagnosticControls: false,
        acceptanceControls: false,
        fixtureOpens: [],
      };
      const cases = [
        ["public-minimal-no-fixtures", {}],
        ["public-compiled-signature-and-controls", { compiledControls: true }],
        [
          "public-present-fixtures-do-not-grant-authority",
          { fixtures: allFixtures },
        ],
        [
          "marker-in-hostModules-is-not-diagnostic-role",
          { misplaced: true, fixtures: allFixtures },
        ],
        [
          "noninternal-cannot-borrow-marker",
          { internal: false, marker: true, fixtures: allFixtures },
        ],
        [
          "production-uses-compiled-policy-without-fixture",
          {
            internal: false,
            production: true,
            marker: true,
            fixtures: allFixtures,
            compiledControls: true,
          },
        ],
        [
          "production-internal-is-rejected-before-assets",
          { production: true, constructorRejects: true },
        ],
        [
          "main-explicit-marker-keeps-signature-and-control-fixtures",
          {
            marker: true,
            fixtures: allFixtures,
            diagnosticKey: true,
            diagnosticControls: true,
            fixtureOpens: Object.keys(allFixtures),
          },
        ],
        [
          "main-explicit-disabled-services-remain-disabled",
          {
            marker: true,
            fixtures: {
              ...allFixtures,
              "configFixture.json": { enabled: false },
              "upgradeFixture.json": { enabled: false },
            },
            diagnosticKey: true,
            fixtureOpens: Object.keys(allFixtures),
          },
        ],
        [
          "marker-missing-installation-fails",
          {
            marker: true,
            constructorRejects: true,
            fixtureOpens: ["installationFixture.json"],
          },
        ],
        [
          "marker-empty-installation-key-fails",
          {
            marker: true,
            fixtures: {
              ...allFixtures,
              "installationFixture.json": { android: { publicKey: "" } },
            },
            constructorRejects: true,
            fixtureOpens: ["installationFixture.json"],
          },
        ],
        [
          "marker-nonstring-installation-key-fails",
          {
            marker: true,
            fixtures: {
              ...allFixtures,
              "installationFixture.json": { android: { publicKey: 123 } },
            },
            constructorRejects: true,
            fixtureOpens: ["installationFixture.json"],
          },
        ],
        [
          "marker-missing-config-fails",
          {
            marker: true,
            fixtures: {
              "installationFixture.json":
                allFixtures["installationFixture.json"],
            },
            constructorRejects: true,
            fixtureOpens: ["installationFixture.json", "configFixture.json"],
          },
        ],
        [
          "marker-malformed-config-fails",
          {
            marker: true,
            fixtures: { ...allFixtures, "configFixture.json": "{broken" },
            constructorRejects: true,
            fixtureOpens: ["installationFixture.json", "configFixture.json"],
          },
        ],
        [
          "marker-missing-config-enabled-fails",
          {
            marker: true,
            fixtures: { ...allFixtures, "configFixture.json": {} },
            constructorRejects: true,
            fixtureOpens: ["installationFixture.json", "configFixture.json"],
          },
        ],
        [
          "marker-nonboolean-config-enabled-fails",
          {
            marker: true,
            fixtures: {
              ...allFixtures,
              "configFixture.json": { enabled: "false" },
            },
            constructorRejects: true,
            fixtureOpens: ["installationFixture.json", "configFixture.json"],
          },
        ],
        [
          "marker-missing-upgrade-fails",
          {
            marker: true,
            fixtures: {
              "installationFixture.json":
                allFixtures["installationFixture.json"],
              "configFixture.json": fixture,
            },
            constructorRejects: true,
            fixtureOpens: Object.keys(allFixtures),
          },
        ],
        [
          "marker-malformed-upgrade-fails",
          {
            marker: true,
            fixtures: { ...allFixtures, "upgradeFixture.json": {} },
            constructorRejects: true,
            fixtureOpens: Object.keys(allFixtures),
          },
        ],
        [
          "marker-nonboolean-upgrade-enabled-fails",
          {
            marker: true,
            fixtures: {
              ...allFixtures,
              "upgradeFixture.json": { enabled: "true" },
            },
            constructorRejects: true,
            fixtureOpens: Object.keys(allFixtures),
          },
        ],
        [
          "marker-fixture-cannot-replace-compiled-key",
          {
            marker: true,
            conflict: true,
            fixtures: allFixtures,
            constructorRejects: true,
            fixtureOpens: ["installationFixture.json"],
          },
        ],
        [
          "explicit-acceptance-remains-independent-of-diagnostics",
          { acceptance: true, acceptanceKey: true, acceptanceControls: true },
        ],
        [
          "main-acceptance-does-not-require-config-fallback",
          {
            marker: true,
            acceptance: true,
            acceptanceKey: true,
            acceptanceControls: true,
            diagnosticKey: true,
            fixtures: {
              "installationFixture.json":
                allFixtures["installationFixture.json"],
              "upgradeFixture.json": { enabled: false },
            },
            fixtureOpens: ["installationFixture.json", "upgradeFixture.json"],
          },
        ],
      ];
      for (const [name, change] of cases) {
        const dir = path.join(work, name),
          assets = path.join(dir, "assets");
        fs.mkdirSync(assets, { recursive: true });
        const json = (file, value) =>
          fs.writeFileSync(file, JSON.stringify(value));
        const settings = { ...defaults, ...change, name };
        json(path.join(dir, "case.json"), settings);
        const host = {
          schemaVersion: 1,
          hostModules: [
            "host-session",
            "host-configuration",
            "host-upgrade",
            "host-release",
            ...(change.misplaced ? ["host-native-diagnostics"] : []),
          ],
          internalModules: [
            "debug-host",
            ...(change.marker ? ["host-native-diagnostics"] : []),
          ],
          artifactPublicKeys: {
            compiled: pub(compiled),
            ...(change.conflict ? { "diagnostic-only": pub(compiled) } : {}),
          },
          controlServices: settings.compiledControls
            ? {
                configuration: service("reviewed-app", "stable"),
                upgrade: service("reviewed-app", "stable"),
                release: service("reviewed-app", "stable"),
              }
            : {},
        };
        json(path.join(assets, "native-host-manifest.json"), host);
        json(path.join(assets, "host-modules.json"), {
          schemaVersion: 1,
          modules: {
            demo_a: {
              runtimeIdentity: "demo_a:v1",
              expose: "./App",
              entryRoute: "App",
              usages: ["debug"],
            },
          },
        });
        json(
          path.join(assets, "module-host-acceptance.json"),
          change.acceptance
            ? {
                schemaVersion: 1,
                enabled: true,
                release: {
                  artifactPublicKeys: { "acceptance-key": pub(diagnostic) },
                },
                scope: service("acceptance-app", "qualification").scope,
                configuration: {
                  origin: "https://127.0.0.1:19443",
                  provisionOrigin: "https://127.0.0.1:19443",
                },
              }
            : { schemaVersion: 1, enabled: false },
        );
        json(path.join(assets, "native-runtime-compatibility.json"), {
          schemaVersion: 1,
          platform: "android",
          engineId: body.engineId,
          bundleFormat: body.bundleFormat,
          runtimeId: body.runtimeId,
          basePackageFingerprint: body.basePackageFingerprint,
          profile: settings.production ? "production" : "module-acceptance",
          runtimeScope: "build-inputs",
        });
        for (const [file, value] of Object.entries(change.fixtures ?? {}))
          fs.writeFileSync(
            path.join(assets, file),
            typeof value === "string" ? value : JSON.stringify(value),
          );
        for (const [file, value] of Object.entries({
          "compiled-envelope": envelope("compiled", compiled),
          "wrong-signature-envelope": envelope("compiled", diagnostic),
          "unknown-key-envelope": envelope("unreviewed", compiled),
          "diagnostic-envelope": envelope("diagnostic-only", diagnostic),
          "acceptance-envelope": envelope("acceptance-key", diagnostic),
        }))
          json(path.join(dir, file + ".json"), value);
        const result = JSON.parse(
          command(java, [
            "-cp",
            cp,
            "org.foundation.session.PolicyCasesKt",
            dir,
          ]),
        );
        assert.equal(result.case, name);
        assert.equal(result.passed, true);
        console.log(JSON.stringify(result));
      }
      assert.equal(cases.length, 22);
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);
