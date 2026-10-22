/** Real local codesign on synthetic Simulator IPA fixtures; never release/device evidence. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { verifyIOSArchive } from "./ci-ios-artifact.mjs";
import { signingPolicyHash } from "./ios-candidate-key-signing-gate.mjs";
const enabled =
  process.platform === "darwin" &&
  process.env.FOUNDATION_CI_IOS_SIGNING_TESTS === "1";
const p = {
  formatVersion: 1,
  protocolVersion: 1,
  platform: "ios-simulator",
  appId: "org.foundation.CIGateTest",
  appIdentifierPrefix: "LOCALTEST",
  accessGroup: "LOCALTEST.org.foundation.CIGateTest",
  teamIdentifier: null,
};
const sha = (b) => createHash("sha256").update(b).digest("hex");
function run(program, args, input, cwd) {
  const r = spawnSync(program, args, {
    input,
    cwd,
    encoding: "utf8",
    timeout: 30000,
  });
  assert.equal(r.status, 0, r.stderr || r.stdout || String(r.error));
  return r.stdout;
}
function plist(file, v) {
  fs.writeFileSync(
    file,
    run(
      "/usr/bin/plutil",
      ["-convert", "xml1", "-o", "-", "-"],
      JSON.stringify(v),
    ),
  );
}
test(
  "actual signed synthetic IPA checks final bytes, Info policy and MachO despite native.json claims",
  { skip: !enabled },
  async (t) => {
    const work = fs.mkdtempSync(
      path.join(os.tmpdir(), "ci-ipa-signing-actual-"),
    );
    t.after(() => fs.rmSync(work, { recursive: true, force: true }));
    fs.writeFileSync(
      path.join(work, "main.c"),
      "int main(void) { return 0; }\n",
    );
    plist(path.join(work, "ent.xml"), {
      "application-identifier": p.appIdentifierPrefix + "." + p.appId,
      "keychain-access-groups": [p.accessGroup],
    });
    run("/usr/bin/derq", [
      "query",
      "--format",
      "xml",
      "--raw",
      "--input",
      path.join(work, "ent.xml"),
      "--output",
      path.join(work, "ent.der"),
    ]);
    const sdk = run("/usr/bin/xcrun", [
      "--sdk",
      "iphonesimulator",
      "--show-sdk-path",
    ]).trim();
    run("/usr/bin/xcrun", [
      "clang",
      "-target",
      "arm64-apple-ios15.1-simulator",
      "-isysroot",
      sdk,
      path.join(work, "main.c"),
      "-Xlinker",
      "-sectcreate",
      "-Xlinker",
      "__TEXT",
      "-Xlinker",
      "__entitlements",
      "-Xlinker",
      path.join(work, "ent.xml"),
      "-Xlinker",
      "-sectcreate",
      "-Xlinker",
      "__TEXT",
      "-Xlinker",
      "__ents_der",
      "-Xlinker",
      path.join(work, "ent.der"),
      "-o",
      path.join(work, "Gate"),
    ]);
    let serial = 0;
    function fixture(flag, extra = {}, tamper = false) {
      const dir = path.join(work, "case-" + ++serial),
        app = path.join(dir, "Payload", "Gate.app");
      fs.mkdirSync(app, { recursive: true });
      fs.copyFileSync(path.join(work, "Gate"), path.join(app, "Gate"));
      const info = {
        CFBundleIdentifier: p.appId,
        CFBundleExecutable: "Gate",
        CFBundlePackageType: "APPL",
        CFBundleSupportedPlatforms: ["iPhoneSimulator"],
        ...(flag === true
          ? {
              FoundationCandidateKeyAccessGroup: p.accessGroup,
              FoundationCandidateKeyAppIdentifierPrefix: p.appIdentifierPrefix,
              FoundationCandidateKeySigningPolicyHash: signingPolicyHash(p),
            }
          : {}),
        ...(flag === undefined
          ? {}
          : { FoundationCandidateKeyProviderEnabled: flag }),
        ...extra,
      };
      plist(path.join(app, "Info.plist"), info);
      run("/usr/bin/codesign", [
        "--force",
        "--sign",
        "-",
        "--timestamp=none",
        app,
      ]);
      if (tamper)
        plist(path.join(app, "Info.plist"), {
          ...info,
          UnexpectedPostSigningChange: true,
        });
      run(
        "/usr/bin/zip",
        ["-q", "-r", "artifact.ipa", "Payload"],
        undefined,
        dir,
      );
      const bytes = fs.readFileSync(path.join(dir, "artifact.ipa"));
      return {
        dir,
        native: {
          platform: "ios",
          binaryAppId: p.appId,
          simulator: false,
          signed: true,
          candidateProviderEnabled: false,
          appPath: app,
          files: [
            {
              role: "binary",
              path: "artifact.ipa",
              size: bytes.length,
              sha256: sha(bytes),
            },
          ],
        },
      };
    }
    for (const flag of [undefined, false])
      await t.test(
        "legacy disabled simulator cannot become release: " + flag,
        () => {
          const f = fixture(flag);
          assert.throws(
            () => verifyIOSArchive(f.dir, f.native, { binaryAppId: p.appId }),
            /simulator forbidden/,
          );
        },
      );
    await t.test(
      "enabled actual Info cannot hide behind false native.json or missing site declaration",
      () => {
        const f = fixture(true);
        assert.throws(
          () => verifyIOSArchive(f.dir, f.native, { binaryAppId: p.appId }),
          /historical pin/,
        );
      },
    );
    await t.test("string enabled is malformed even when signed", () => {
      const f = fixture("true");
      assert.throws(
        () => verifyIOSArchive(f.dir, f.native, { binaryAppId: p.appId }),
        /enabled flag/,
      );
    });
    await t.test(
      "device-labelled Simulator MachO is rejected by the frozen native inspector",
      () => {
        const f = fixture(false, { CFBundleSupportedPlatforms: ["iPhoneOS"] });
        assert.throws(
          () => verifyIOSArchive(f.dir, f.native, { binaryAppId: p.appId }),
          /E_SIGNING_MACHO_PLATFORM/,
        );
      },
    );
    await t.test(
      "post-signing Info change fails actual codesign even with matching archive file SHA",
      () => {
        const f = fixture(false, {}, true);
        assert.throws(
          () => verifyIOSArchive(f.dir, f.native, { binaryAppId: p.appId }),
          /E_SIGNING_ARTIFACT_INSPECTION/,
        );
      },
    );
    await t.test(
      "a good external appPath cannot replace the invalid actual final IPA",
      () => {
        const good = fixture(false),
          bad = fixture(false, {}, true);
        bad.native.appPath = good.native.appPath;
        assert.throws(
          () => verifyIOSArchive(bad.dir, bad.native, { binaryAppId: p.appId }),
          /E_SIGNING_ARTIFACT_INSPECTION/,
        );
      },
    );
    await t.test(
      "actual signed disabled or missing-enabled IPA rejects stale compiled locator/hash",
      () => {
        for (const flag of [false, undefined])
          for (const key of [
            "FoundationCandidateKeyAccessGroup",
            "FoundationCandidateKeyAppIdentifierPrefix",
            "FoundationCandidateKeySigningPolicyHash",
          ]) {
            const f = fixture(flag, { [key]: "stale-signed-value" });
            assert.throws(
              () => verifyIOSArchive(f.dir, f.native, { binaryAppId: p.appId }),
              /partial\/stale/,
            );
          }
      },
    );
  },
);
