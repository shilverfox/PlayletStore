import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateKeyPairSync } from "node:crypto";
import {
  generate,
  parseArgs,
} from "../../../tools/native-consumer/generate.mjs";
import { candidateSigningPolicyHash } from "@foundation/federation-build/runtime-identity";
import { currentSdkVersion } from "./current-sdk-packages.mjs";

function fixture(work) {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-release-profile-"),
  );
  try {
    const directory = path.join(root, "policy");
    fs.mkdirSync(directory);
    const write = (name, value) =>
      fs.writeFileSync(path.join(directory, name), JSON.stringify(value));
    const id = "org.example.release";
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
    for (const [p, v] of Object.entries(policies)) write(p + ".json", v);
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
    const host = {
      schemaVersion: 1,
      hostModules: ["host-session", "host-release"],
      internalModules: [],
      artifactPublicKeys: { test: key },
      controlServices: {
        release: {
          scope: {
            appId: "logical-service",
            environment: "production",
            channel: "stable",
          },
          origin: "https://release.example",
          provisionOrigin: "https://release.example",
        },
      },
    };
    write("native-host-manifest.json", host);
    write("host-modules.json", {
      schemaVersion: 1,
      modules: {
        sample: {
          runtimeIdentity: "sample:v1",
          expose: "./App",
          entryRoute: "App",
          usages: ["release"],
        },
      },
    });
    write("module-host-acceptance.json", { schemaVersion: 1, enabled: false });
    const options = {
      base: "foundation",
      bundler: "federation",
      "release-runtime": "true",
      name: "ReleaseConsumer",
      "application-id": id,
      platforms: "android,ios",
      registry: "https://registry.example",
      destination: path.join(root, "app"),
      "foundation-native-policy-directory": directory,
    };
    return work({
      root,
      directory,
      write,
      host,
      options,
      read: (p) => fs.readFileSync(path.join(options.destination, p), "utf8"),
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
test("explicit Release profile shares native owners, real evaluator and public IO; no OTA qualification is fabricated", () =>
  fixture(({ options, read }) => {
    generate(options);
    const main = read(
      "android/app/src/main/java/org/example/release/MainApplication.kt",
    );
    assert(
      main.indexOf("configureReleaseFailureJournal(true)") <
        main.indexOf("beginHostBoot(this)"),
    );
    const android = read(
      "android/app/src/main/java/org/example/release/FoundationResourceHost.kt",
    );
    assert.match(
      android,
      /FoundationSessionReleaseHostV3.configure\(this.context, authority, network, policy\)/,
    );
    assert.match(
      android,
      /NativeScriptLoader\(caller\).evaluate\(bytes, source\)/,
    );
    const ios = read("ios/ReleaseConsumer/FoundationResourceHost.inc");
    assert.match(
      ios,
      /FoundationSessionConfigureReleaseV3\(authority, network, policy/,
    );
    assert.match(ios, /moduleForName:"FoundationSession"\] == caller/);
    assert.match(ios, /unstable_evaluateScript:text scriptSourceUrl:url/);
    const host = read("ios/ReleaseConsumer/FoundationBaseHost.mm");
    assert(
      host.indexOf("FoundationConfigureReleaseFailureJournal(YES)") <
        host.indexOf("[FoundationBootLedger beginHostBoot]"),
    );
    const binding = read("release-native.ts");
    assert.match(binding, /@foundation\/release-runtime\/native-io-v3/);
    assert(binding.split("\n").length < 40);
    assert.doesNotMatch(
      binding,
      /fetch\(|credentials|stage\(|NativeModuleStorage|ReleaseRuntime\(/,
    );
    assert.equal(
      JSON.parse(read("package.json")).dependencies[
        "@foundation/release-runtime"
      ],
      currentSdkVersion("@foundation/release-runtime"),
    );
    assert.deepEqual(JSON.parse(read("consumer.json")).releaseRuntime, {
      enabled: true,
      publicSdk: true,
      nativeCompositionVerified: false,
      fullOtaVerified: false,
    });
  }));
test("Release mode requires reviewed native grants and rejects unsupported platforms or bundlers before writing", () =>
  fixture(({ options, host, write }) => {
    assert.equal(
      parseArgs(["--release-runtime", "true"])["release-runtime"],
      "true",
    );
    for (const patch of [
      { "release-runtime": "yes" },
      { bundler: "metro" },
      { platforms: "harmony" },
      { "foundation-native-policy-directory": undefined },
    ]) {
      assert.throws(() => generate({ ...options, ...patch }));
      assert.equal(fs.existsSync(options.destination), false);
    }
    for (const modified of [
      { ...host, hostModules: ["host-session"] },
      { ...host, controlServices: {} },
      { ...host, artifactPublicKeys: {} },
    ]) {
      write("native-host-manifest.json", modified);
      assert.throws(() => generate(options), /requires compiled/);
      assert.equal(fs.existsSync(options.destination), false);
    }
  }));
test("default and explicitly disabled profiles retain no Release SDK, native initialization or binding", () =>
  fixture(({ options, read }) => {
    generate({ ...options, "release-runtime": "false" });
    assert.equal(
      fs.existsSync(path.join(options.destination, "release-native.ts")),
      false,
    );
    assert.equal(
      JSON.parse(read("package.json")).dependencies[
        "@foundation/release-runtime"
      ],
      undefined,
    );
    assert.doesNotMatch(
      read(
        "android/app/src/main/java/org/example/release/FoundationResourceHost.kt",
      ),
      /FoundationSessionReleaseHostV3/,
    );
    assert.doesNotMatch(
      read("ios/ReleaseConsumer/FoundationResourceHost.inc"),
      /FoundationSessionConfigureReleaseV3/,
    );
    assert.equal(JSON.parse(read("consumer.json")).releaseRuntime, undefined);
  }));
