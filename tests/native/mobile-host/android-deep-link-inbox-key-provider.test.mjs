import { deepLinkAndroidRelativeSource, deepLinkKotlinClass } from "../../../packages/tooling/tests/deeplink-native-sources.mjs";
/** Full native S2a TUs + JCA, model backend/host JSON and real SDK compile.
 * No device, real KeyStore execution, Files/bootstrap/Session integration. */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createHash, createDecipheriv, createHmac } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
const ROOT = path.resolve(import.meta.dirname, "../../..");
const enabled = process.env.FOUNDATION_ANDROID_INBOX_KEY_TESTS === "1";
const work = mkdtempSync(path.join(tmpdir(), "c05-inbox-key-tests-"));
const production = [
  "FoundationDeepLinkInboxCodecV1.kt",
  "FoundationDeepLinkInboxCryptoV1.kt",
  "FoundationDeepLinkInboxBootstrapCodecV1.kt",
  "FoundationDeepLinkInboxKeyProviderV1.kt",
  "FoundationDeepLinkInboxNamespaceV1.kt",
].map((x) => deepLinkAndroidRelativeSource(x));
const runner =
  "tests/native/mobile-host/test-tools/DeepLinkInboxKeyProviderRunner.kt";
const generator =
  "tests/native/mobile-host/test-tools/generate-c05-inbox-bootstrap-v1.mjs";
const golden =
  "tests/native/mobile-host/test-tools/c05-inbox-bootstrap-v1.json";
const hash = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
const before = Object.fromEntries(
  [...production, runner, generator, golden].map((p) => [
    p,
    hash(path.join(ROOT, p)),
  ]),
);
after(() => {
  try {
    for (const [p, h] of Object.entries(before))
      assert.equal(hash(path.join(ROOT, p)), h, p);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
const java =
  process.env.FOUNDATION_NATIVE_TEST_JAVA ??
  "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home/bin/java";
function command(bin, args) {
  const r = spawnSync(bin, args, {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 120000,
  });
  assert.equal(r.status, 0, r.stderr || r.stdout || String(r.error));
  return r.stdout.trim();
}
function jar(d) {
  for (const x of readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, x.name);
    if (x.isFile() && p.endsWith(".jar")) return p;
    if (x.isDirectory()) {
      const f = jar(p);
      if (f) return f;
    }
  }
}
let prepared;
function env() {
  if (prepared) return prepared;
  const cache =
    process.env.FOUNDATION_KOTLIN_MAVEN_CACHE ??
    path.join(homedir(), ".gradle/caches/modules-2/files-2.1");
  const c = [
    "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
    "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
    "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
    "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
    "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
    "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
    "org.jetbrains/annotations/13.0",
  ];
  const jars = c.map((x) => jar(path.join(cache, x)));
  const json = jar(path.join(cache, "org.json/json/20180813"));
  assert.ok(jars.every(Boolean) && json);
  const sdk =
    process.env.ANDROID_HOME ?? path.join(homedir(), "Library/Android/sdk");
  const platform = readdirSync(path.join(sdk, "platforms"))
    .filter((x) => /^android-\d+$/u.test(x))
    .sort((a, b) => Number(b.slice(8)) - Number(a.slice(8)))[0];
  const android = path.join(sdk, "platforms", platform, "android.jar");
  const cp = [jars[1], jars.at(-1), json, android].join(":");
  const compiler = [
    "-cp",
    jars.join(":"),
    "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
    "-no-stdlib",
    "-no-reflect",
  ];
  const classes = path.join(work, "classes");
  command(java, [
    ...compiler,
    "-classpath",
    cp,
    "-d",
    classes,
    ...production.map((x) => path.join(ROOT, x)),
    path.join(ROOT, runner),
  ]);
  return (prepared = { jars, json, android, platform, cp, compiler, classes });
}
const digest = (b) => createHash("sha256").update(b).digest("hex");
test(
  "independent public synthetic FDII/HMAC/AEAD reference regenerates exactly",
  { skip: !enabled },
  () => {
    const summary = JSON.parse(
      command(process.execPath, [path.join(ROOT, generator), "--check"]),
    );
    assert.equal(summary.positive, 4);
    assert.equal(summary.descriptorNegative, 20);
    const f = JSON.parse(readFileSync(path.join(ROOT, golden), "utf8"));
    for (const v of f.positives) {
      const b = Buffer.from(v.bindingBase64, "base64");
      assert.equal(b.toString("ascii", 0, 4), "FDII");
      assert.equal(b[4], 1);
      const n = b.readUInt32BE(5);
      assert.equal(b.subarray(9, 9 + n).toString(), v.descriptorUtf8);
      const start = 9 + n + 4,
        len = b.readUInt32BE(9 + n);
      assert.equal(start + len + 32, b.length);
      const frame = b.subarray(start, start + len);
      assert.deepEqual(frame, Buffer.from(v.activeFrameBase64, "base64"));
      const input = Buffer.concat([
        Buffer.from("foundation-deeplink-inbox-bootstrap-possession-v1\0"),
        b.subarray(0, -32),
      ]);
      assert.deepEqual(input, Buffer.from(v.possessionInputBase64, "base64"));
      assert.deepEqual(
        createHmac("sha256", Buffer.from(f.authKeyHex, "hex"))
          .update(input)
          .digest(),
        b.subarray(-32),
      );
      assert.equal(digest(b), v.bindingSha256);
      const u = (n) => {
        const b = Buffer.alloc(4);
        b.writeUInt32BE(n);
        return b;
      };
      const texts = [
        v.scope.appId,
        v.scope.inboxInstallation,
        "android",
        "native-deep-link-inbox-active-v1",
      ].flatMap((s) => {
        const b = Buffer.from(s);
        return [u(b.length), b];
      });
      const aad = Buffer.concat([
        Buffer.from("foundation-deeplink-inbox-aead-v1\0"),
        frame.subarray(0, 10),
        ...texts,
      ]);
      const d = createDecipheriv(
        "aes-256-gcm",
        Buffer.from(f.aesKeyHex, "hex"),
        frame.subarray(10, 22),
      );
      d.setAAD(aad);
      d.setAuthTag(frame.subarray(-16));
      assert.equal(
        Buffer.concat([
          d.update(frame.subarray(22, -16)),
          d.final(),
        ]).toString(),
        v.emptyUtf8,
      );
    }
    process.stdout.write(
      JSON.stringify({
        ...summary,
        independentNodeHmacAndAEADOpens: 4,
        publicSyntheticOnly: true,
      }) + "\n",
    );
  },
);
test(
  "complete new native provider/codec with model OS reads and actual JCA",
  { skip: !enabled },
  () => {
    const e = env();
    const r = JSON.parse(
      command(java, [
        "-cp",
        e.classes + ":" + e.cp,
        deepLinkKotlinClass("DeepLinkInboxKeyProviderRunnerKt"),
        path.join(ROOT, golden),
      ]),
    );
    assert.equal(r.passed, r.cases.length);
    assert.equal(new Set(r.cases).size, r.passed);
    assert.ok(r.passed > 200);
    assert.equal(r.androidKeyStoreExecuted, false);
    assert.equal(r.authorityGranted, false);
    assert.equal(r.productionEffectsImplemented, false);
    process.stdout.write(JSON.stringify(r) + "\n");
  },
);
test(
  "five complete production TUs compile against actual Android SDK, no model TU",
  { skip: !enabled },
  () => {
    const e = env();
    command(java, [
      ...e.compiler,
      "-classpath",
      [e.jars[1], e.jars.at(-1), e.android].join(":"),
      "-d",
      path.join(work, "sdk-classes"),
      ...production.map((p) => path.join(ROOT, p)),
    ]);
    const provider = readFileSync(path.join(ROOT, production[3]), "utf8");
    for (const forbidden of [
      /KeyGenerator/u,
      /deleteEntry/u,
      /getEncoded\s*\(/u,
      /\.encoded\b/u,
      /noBackupFilesDir/u,
      /mkdir\s*\(/u,
    ])
      assert.equal(forbidden.test(provider), false);
    process.stdout.write(
      JSON.stringify({
        s2aOriginalNewProductionTUs: 2,
        unifiedNamespaceAdditionalTUs: 1,
        fullProductionTUs: production.length,
        platform: e.platform,
        androidJarSha256: hash(e.android),
        androidARTExecuted: false,
        androidKeyStoreExecuted: false,
      }) + "\n",
    );
  },
);
