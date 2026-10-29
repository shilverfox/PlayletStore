import { deepLinkIosRoot, deepLinkIosSource } from "../../../packages/tooling/tests/deeplink-native-sources.mjs";
/** Complete ObjC++ validator + public CryptoKit Swift TU. Explicit opt-in;
 * no device/App/key discovery/Files/WAL/Session or production caller. */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createHash, createDecipheriv } from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  mkdtempSync,
  mkdirSync,
  copyFileSync,
  rmSync,
  readdirSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
const root = path.resolve(import.meta.dirname, "../../..");
const enabled = process.env.FOUNDATION_IOS_INBOX_CRYPTO_TESTS === "1";
const work = mkdtempSync(path.join(tmpdir(), "c05-ios-inbox-crypto-"));
const native = deepLinkIosRoot;
const fixture = path.join(
  root,
  "tests/native/mobile-host/test-tools/c05-inbox-crypto-v1.json",
);
const runner = path.join(
  root,
  "tests/native/mobile-host/test-tools/DeepLinkInboxCryptoIOSRunner.mm",
);
const generator = path.join(
  root,
  "tests/native/mobile-host/test-tools/generate-c05-inbox-crypto-v1.mjs",
);
const hash = (b) => createHash("sha256").update(b).digest("hex");
const inputs = [
  ...[
    "FoundationDeepLinkInboxCryptoV1.h",
    "FoundationDeepLinkInboxCryptoV1.mm",
    "FoundationDeepLinkInboxCryptoKitV1.swift",
    "FoundationDeepLinkInboxCodecV1.h",
  ].map((x) => deepLinkIosSource(x)),
  fixture,
  runner,
  generator,
];
const before = inputs.map((p) => [p, hash(readFileSync(p))]);
const commands = [];
function command(bin, args, options = {}) {
  const r = spawnSync(bin, args, {
    cwd: root,
    encoding: "utf8",
    timeout: 180000,
    ...options,
  });
  commands.push({
    bin,
    args,
    status: r.status,
    stdout: r.stdout,
    stderr: r.stderr,
    error: r.error?.message,
  });
  assert.equal(r.status, 0, r.stderr || r.stdout || String(r.error));
  return r.stdout.trim();
}
function artifactWalk(dir, relative = "") {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const r = path.join(relative, e.name),
      p = path.join(dir, e.name);
    if (e.isDirectory()) artifactWalk(p, r);
    else if (e.isFile()) {
      const dest = path.join(
        process.env.FOUNDATION_IOS_INBOX_CRYPTO_EVIDENCE_DIR,
        r,
      );
      mkdirSync(path.dirname(dest), { recursive: true });
      copyFileSync(p, dest);
    }
  }
}
after(() => {
  try {
    for (const [p, h] of before) assert.equal(hash(readFileSync(p)), h, p);
    writeFileSync(
      path.join(work, "commands.json"),
      JSON.stringify(commands, null, 2) + "\n",
    );
    if (enabled && process.env.FOUNDATION_IOS_INBOX_CRYPTO_EVIDENCE_DIR)
      artifactWalk(work);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
const golden = JSON.parse(readFileSync(fixture, "utf8"));
function decrypt(raw, aad, key) {
  const d = createDecipheriv("aes-256-gcm", key, raw.subarray(10, 22));
  d.setAAD(aad);
  d.setAuthTag(raw.subarray(-16));
  return Buffer.concat([d.update(raw.subarray(22, -16)), d.final()]);
}
function aad(scope, head) {
  const parts = [
    Buffer.from("foundation-deeplink-inbox-aead-v1\0", "ascii"),
    head,
  ];
  for (const text of [
    scope.appId,
    scope.inboxInstallation,
    scope.platform,
    "native-deep-link-inbox-active-v1",
  ]) {
    const b = Buffer.from(text, "ascii"),
      n = Buffer.alloc(4);
    n.writeUInt32BE(b.length);
    parts.push(n, b);
  }
  return Buffer.concat(parts);
}
test(
  "frozen cross-platform reference exact regeneration and independent Node AEAD bytes",
  { skip: !enabled },
  () => {
    const generated = JSON.parse(
      command(process.execPath, [generator, "--check"]),
    );
    assert.equal(generated.positive, 24);
    assert.equal(generated.negative, 30);
    let count = 0;
    for (const v of [...golden.positives, ...golden.negatives]) {
      const raw = Buffer.from(v.frameBase64, "base64");
      assert.equal(raw.length - 10, raw.readUInt32BE(6));
      assert.equal(hash(raw), v.frameSha256);
      const a = aad(v.scope, raw.subarray(0, 10));
      assert.equal(a.toString("hex"), v.aadHex);
      const clear = decrypt(raw, a, Buffer.from(golden.keyHex, "hex"));
      assert.equal(clear.length, v.plainBytes);
      if (v.plainBase64)
        assert.deepEqual(clear, Buffer.from(v.plainBase64, "base64"));
      count++;
    }
    assert.equal(count, 54);
    process.stdout.write(
      JSON.stringify({
        independentNodeReferenceAEADOpens: count,
        frozenFixtureSHA256: hash(readFileSync(fixture)),
        publicSyntheticKeyOnly: true,
      }) + "\n",
    );
  },
);
const clangBase = [
  "clang++",
  "-std=c++17",
  "-fobjc-arc",
  "-fobjc-exceptions",
  "-fobjc-arc-exceptions",
  "-fexceptions",
  "-I",
  native,
];
function compile(dir, { sdk, target } = {}) {
  mkdirSync(dir, { recursive: true });
  const s = sdk
    ? command("xcrun", ["--sdk", sdk, "--show-sdk-path"])
    : undefined;
  const swiftTarget = s ? ["-target", target, "-sdk", s] : [];
  const clangTarget = s ? ["-target", target, "-isysroot", s] : [];
  const bridge = path.join(dir, "FoundationOnly-Bridging-Header.h");
  writeFileSync(bridge, "#import <Foundation/Foundation.h>\n");
  command("xcrun", [
    "swiftc",
    "-parse-as-library",
    "-emit-object",
    "-module-name",
    "FoundationInboxCryptoV1",
    "-import-objc-header",
    bridge,
    "-emit-objc-header-path",
    path.join(dir, "InboxCrypto-Swift.h"),
    ...swiftTarget,
    deepLinkIosSource("FoundationDeepLinkInboxCryptoKitV1.swift"),
    "-o",
    path.join(dir, "CryptoKit.o"),
  ]);
  command("xcrun", [
    ...clangBase,
    ...clangTarget,
    "-c",
    deepLinkIosSource("FoundationDeepLinkInboxCryptoV1.mm"),
    "-o",
    path.join(dir, "Crypto.o"),
  ]);
  // This source imports the actual emitted header, requiring compiler-checked
  // Objective-C class/selector/error/result ABI, not source-string matching.
  const contract = path.join(dir, "GeneratedHeaderContract.mm");
  writeFileSync(
    contract,
    '#import "InboxCrypto-Swift.h"\nNSData *HeaderContract(NSData *p, NSData *k, NSData *a, NSError **e) { NSData *s=[FDIInboxCryptoKitV1 sealActive:p key:k aad:a error:e]; return [FDIInboxCryptoKitV1 openActive:s key:k aad:a error:e]; }\n',
  );
  command("xcrun", [
    ...clangBase,
    ...clangTarget,
    "-Werror",
    "-I",
    dir,
    "-c",
    contract,
    "-o",
    path.join(dir, "HeaderContract.o"),
  ]);
  return { s, swiftTarget, clangTarget };
}
test(
  "complete native CryptoKit+old Codec host execution and independent Node opens of native random seals",
  { skip: !enabled },
  () => {
    const dir = path.join(work, "host");
    compile(dir);
    command("xcrun", [
      ...clangBase,
      "-I",
      dir,
      "-c",
      runner,
      "-o",
      path.join(dir, "Runner.o"),
    ]);
    const bin = path.join(dir, "runner");
    command("xcrun", [
      "swiftc",
      ...["CryptoKit.o", "Crypto.o", "HeaderContract.o", "Runner.o"].map((x) =>
        path.join(dir, x),
      ),
      "-Xlinker",
      "-lc++",
      "-framework",
      "Foundation",
      "-framework",
      "CryptoKit",
      "-o",
      bin,
    ]);
    const output = path.join(dir, "native-result.json");
    command(bin, [fixture, output]);
    const r = JSON.parse(readFileSync(output, "utf8"));
    assert.equal(r.passed, 392);
    assert.equal(r.passed, r.cases.length);
    assert.equal(new Set(r.cases).size, r.passed);
    assert.equal(r.deviceExecuted, false);
    assert.equal(r.iOSKeychainExecuted, false);
    assert.equal(r.authorityGranted, false);
    for (const v of r.randomFrames) {
      const raw = Buffer.from(v.frameBase64, "base64");
      assert.deepEqual(
        decrypt(
          raw,
          aad(v.scope, raw.subarray(0, 10)),
          Buffer.from(golden.keyHex, "hex"),
        ),
        Buffer.from(v.plainBase64, "base64"),
      );
    }
    assert.equal(r.randomFrames.length, 12);
    const inaccessible = path.join(dir, "CannotConstructCandidate.mm");
    writeFileSync(
      inaccessible,
      '#import "FoundationDeepLinkInboxCryptoV1.h"\nvoid x(){FDIE1::CryptoCandidate c(nil,FDIC1::Scope(@"x",@"11111111-1111-4111-8111-111111111111",@"ios"),nil);}\n',
    );
    const rejected = spawnSync(
      "xcrun",
      [...clangBase, "-c", inaccessible, "-o", path.join(dir, "forged.o")],
      { encoding: "utf8" },
    );
    writeFileSync(
      path.join(dir, "private-constructor-rejected.log"),
      rejected.stderr,
    );
    assert.notEqual(rejected.status, 0);
    assert.match(rejected.stderr, /private constructor/u);
    process.stdout.write(
      JSON.stringify({
        nativeNamedCases: r.passed,
        independentNodeOpensOfNativeRandomFrames: 12,
        privateConstructorCompilerRejected: true,
        deviceExecuted: false,
      }) + "\n",
    );
  },
);
test(
  "three real SDK complete Swift+ObjC++ objects, generated-header contract and mixed dylib links",
  { skip: !enabled },
  () => {
    const targets = [
      ["iphonesimulator", "arm64-apple-ios15.1-simulator"],
      ["iphonesimulator", "x86_64-apple-ios15.1-simulator"],
      ["iphoneos", "arm64-apple-ios15.1"],
    ];
    const links = [];
    for (const [sdk, target] of targets) {
      const dir = path.join(work, target);
      const e = compile(dir, { sdk, target });
      const file = path.join(dir, "InboxCrypto.dylib");
      command("xcrun", [
        "swiftc",
        "-emit-library",
        ...e.swiftTarget,
        ...["CryptoKit.o", "Crypto.o", "HeaderContract.o"].map((x) =>
          path.join(dir, x),
        ),
        "-Xlinker",
        "-lc++",
        "-framework",
        "Foundation",
        "-framework",
        "CryptoKit",
        "-o",
        file,
      ]);
      const symbols = command("xcrun", ["nm", file]);
      assert.match(symbols, /_OBJC_CLASS_\$_FDIInboxCryptoKitV1/u);
      links.push({
        sdk,
        target,
        sha256: hash(readFileSync(file)),
        bytes: readFileSync(file).length,
      });
    }
    writeFileSync(
      path.join(work, "sdk-links.json"),
      JSON.stringify(links, null, 2) + "\n",
    );
    process.stdout.write(
      JSON.stringify({
        completeSDKMixedLinks: links,
        deviceExecuted: false,
        productionTUsPerSDK: 2,
        testBackend: false,
      }) + "\n",
    );
  },
);
