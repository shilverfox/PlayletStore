import { deepLinkAndroidRelativeSource, deepLinkKotlinClass } from "../../../packages/tooling/tests/deeplink-native-sources.mjs";
/** Full native TU/JCA + independent Node reference; no device, production
 * key/provider/Files/WAL/Session integration, or authorization. */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createHash, createDecipheriv } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
const ROOT = path.resolve(import.meta.dirname, "../../..");
const enabled = process.env.FOUNDATION_ANDROID_INBOX_CRYPTO_TESTS === "1";
const work = mkdtempSync(path.join(tmpdir(), "c05-inbox-crypto-tests-"));
const production = [
  "FoundationDeepLinkInboxCodecV1.kt",
  "FoundationDeepLinkInboxCryptoV1.kt",
].map((x) => deepLinkAndroidRelativeSource(x));
const runner =
  "tests/native/mobile-host/test-tools/DeepLinkInboxCryptoRunner.kt";
const generator =
  "tests/native/mobile-host/test-tools/generate-c05-inbox-crypto-v1.mjs";
const golden =
  "tests/native/mobile-host/test-tools/c05-inbox-crypto-v1.json";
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
test(
  "independent Node synthetic reference exact regeneration and all AEAD opens",
  { skip: !enabled },
  () => {
    const v = JSON.parse(
      command(process.execPath, [path.join(ROOT, generator), "--check"]),
    );
    assert.equal(v.positive, 24);
    assert.equal(v.negative, 30);
    const f = JSON.parse(readFileSync(path.join(ROOT, golden), "utf8"));
    const key = Buffer.from(f.keyHex, "hex");
    let opened = 0;
    for (const x of [...f.positives, ...f.negatives]) {
      const raw = Buffer.from(x.frameBase64, "base64"),
        header = raw.subarray(0, 10);
      assert.equal(header.toString("ascii", 0, 4), "FDIB");
      assert.equal(raw.length - 10, header.readUInt32BE(6));
      const aad = Buffer.from(x.aadHex, "hex");
      const d = createDecipheriv("aes-256-gcm", key, raw.subarray(10, 22));
      d.setAAD(aad);
      d.setAuthTag(raw.subarray(-16));
      const clear = Buffer.concat([d.update(raw.subarray(22, -16)), d.final()]);
      assert.equal(clear.length, x.plainBytes);
      if (x.plainBase64)
        assert.deepEqual(clear, Buffer.from(x.plainBase64, "base64"));
      assert.equal(hashBuffer(raw), x.frameSha256);
      opened++;
    }
    assert.equal(opened, 54);
    process.stdout.write(
      JSON.stringify({
        ...v,
        independentNodeAeADOpens: opened,
        publicSyntheticKeyOnly: true,
      }) + "\n",
    );
  },
);
const hashBuffer = (b) => createHash("sha256").update(b).digest("hex");
test(
  "complete native Crypto+old Codec JCA and strict opaque/preflight/canonical contracts",
  { skip: !enabled },
  () => {
    const e = env();
    const v = JSON.parse(
      command(java, [
        "-cp",
        e.classes + ":" + e.cp,
        deepLinkKotlinClass("DeepLinkInboxCryptoRunnerKt"),
        path.join(ROOT, golden),
      ]),
    );
    assert.equal(v.passed, v.cases.length);
    assert.equal(v.passed, 444);
    assert.equal(v.nodeReferencePositiveVectors, 24);
    assert.equal(v.nodeReferenceNegativeVectors, 30);
    assert.equal(v.androidKeystoreExecuted, false);
    assert.equal(v.authorityGranted, false);
    process.stdout.write(JSON.stringify(v) + "\n");
  },
);
test(
  "two complete production TUs compile against real Android SDK; no stub or model TU",
  { skip: !enabled },
  () => {
    const e = env();
    command(java, [
      ...e.compiler,
      "-classpath",
      [e.jars[1], e.jars.at(-1), e.android].join(":"),
      "-d",
      path.join(work, "sdk-classes"),
      ...production.map((x) => path.join(ROOT, x)),
    ]);
    process.stdout.write(
      JSON.stringify({
        productionTUs: 2,
        newProductionTUs: 1,
        platform: e.platform,
        androidJarSha256: hash(e.android),
        androidArtExecuted: false,
        androidKeystoreExecuted: false,
      }) + "\n",
    );
  },
);
