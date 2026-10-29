import { deepLinkAndroidRelativeSource, deepLinkKotlinClass } from "../../../packages/tooling/tests/deeplink-native-sources.mjs";
/** Actual complete new Kotlin TUs on JVM org.json; separate Android SDK compile.
 * Synthetic scope/native evidence. No ART/device/IO/MAC/Session/React authority. */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const enabled = process.env.FOUNDATION_ANDROID_DEEP_LINK_INGRESS_TESTS === "1";
const relativeSources = [
  deepLinkAndroidRelativeSource("FoundationDeepLinkInboxCodecV1.kt"),
  deepLinkAndroidRelativeSource("FoundationDeepLinkIngressReducerV1.kt"),
  "tests/native/mobile-host/test-tools/DeepLinkIngressRunner.kt",
];
const commonFixture =
  "tests/native/mobile-host/test-tools/c05-ingress-golden-v1-r2.json";
const readonlyInputs = [
  "packages/foundation-debug/src/index.ts",
  "packages/foundation-routing/src/deep-link-inbox-types.ts",
  "packages/foundation-routing/src/deep-link-inbox-codec.ts",
  ...(existsSync(path.join(ROOT, commonFixture)) ? [commonFixture] : []),
];
const hash = (f) =>
  createHash("sha256")
    .update(readFileSync(path.join(ROOT, f)))
    .digest("hex");
const frozen = Object.fromEntries(
  [...relativeSources, ...readonlyInputs].map((f) => [f, hash(f)]),
);
const work = mkdtempSync(path.join(tmpdir(), "native-deep-link-ingress-"));
after(() => {
  try {
    for (const [file, sha] of Object.entries(frozen))
      assert.equal(hash(file), sha, file);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
const java =
  process.env.FOUNDATION_NATIVE_TEST_JAVA ??
  "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home/bin/java";
function run(args) {
  const r = spawnSync(java, args, {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 120000,
  });
  assert.equal(r.status, 0, r.stderr || r.stdout || String(r.error));
  return r.stdout.trim();
}
function jar(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, e.name);
    if (e.isFile() && file.endsWith(".jar")) return file;
    if (e.isDirectory()) {
      const found = jar(file);
      if (found) return found;
    }
  }
}
let environment;
function prepare() {
  if (environment) return environment;
  assert.ok(
    existsSync(path.join(ROOT, commonFixture)),
    "Root must merge final immutable common golden before enabled tests",
  );
  const cache =
    process.env.FOUNDATION_KOTLIN_MAVEN_CACHE ??
    path.join(homedir(), ".gradle/caches/modules-2/files-2.1");
  const artifacts = [
    "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
    "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
    "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
    "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
    "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
    "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
    "org.jetbrains/annotations/13.0",
  ];
  const jars = artifacts.map((p) => jar(path.join(cache, p)));
  const json = jar(path.join(cache, "org.json/json/20180813"));
  assert.ok(jars.every(Boolean) && json);
  const compiler = [
    "-cp",
    jars.join(":"),
    "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
    "-no-stdlib",
    "-no-reflect",
  ];
  const hostClasspath = [jars[1], jars.at(-1), json].join(":");
  const sourcePaths = relativeSources.map((p) => path.join(ROOT, p));
  const classes = path.join(work, "host-classes");
  run([
    ...compiler,
    "-classpath",
    hostClasspath,
    "-d",
    classes,
    ...sourcePaths,
  ]);
  environment = { compiler, jars, hostClasspath, classes, sourcePaths };
  return environment;
}
test(
  "actual new Kotlin ingress codec and pure reducer contracts (host JSONObject, synthetic evidence)",
  { skip: !enabled },
  () => {
    const e = prepare();
    const report = JSON.parse(
      run([
        "-cp",
        `${e.classes}:${e.hostClasspath}`,
        deepLinkKotlinClass("DeepLinkIngressRunnerKt"),
        path.join(ROOT, commonFixture),
      ]),
    );
    assert.equal(report.passed, report.cases.length);
    assert.equal(report.passed, 360);
    assert.equal(report.runtime, "JVM-host-org.json;not-ART");
    for (const flag of [
      "ioOrMacOrFloorVerified",
      "providerRegistered",
      "sessionOrBusinessReady",
    ])
      assert.equal(report[flag], false);
    assert.equal(report.syntheticScopeAndNativeEvidence, true);
    assert.equal(report.sharedAndroidCanonical, 7);
    assert.equal(report.sharedForeignPlatformRejects, 7);
    assert.equal(report.sharedURLs, 59);
    assert.equal(report.sharedNumeric, 17);
    process.stdout.write(JSON.stringify(report) + "\n");
  },
);
test(
  "complete two new production TUs compile against actual Android SDK JSONObject (not ART)",
  { skip: !enabled },
  () => {
    const e = prepare();
    const sdk =
      process.env.ANDROID_HOME ?? path.join(homedir(), "Library/Android/sdk");
    const platform = readdirSync(path.join(sdk, "platforms"))
      .filter((p) => /^android-\d+$/u.test(p))
      .sort((a, b) => Number(b.slice(8)) - Number(a.slice(8)))[0];
    assert.ok(platform);
    const androidJar = path.join(sdk, "platforms", platform, "android.jar");
    run([
      ...e.compiler,
      "-classpath",
      [e.jars[1], e.jars.at(-1), androidJar].join(":"),
      "-d",
      path.join(work, "sdk-classes"),
      ...e.sourcePaths.slice(0, 2),
    ]);
    process.stdout.write(
      JSON.stringify({
        sdk: platform,
        androidJarSHA256: createHash("sha256")
          .update(readFileSync(androidJar))
          .digest("hex"),
        actualProductionTUs: 2,
        deviceExecuted: false,
      }) + "\n",
    );
  },
);
test("documented stricter URI forms are accepted by existing JS validator; no old source changes", async () => {
  const { parseDebugLink } = await import("../../../packages/foundation-debug/src/index.ts");
  const values = [
    "foundation-debug://session?url=https%3Aexample.com",
    "foundation-debug://session?url=https%3A%2F%2Fexample.com#",
    "foundation-debug://@session?url=https%3A%2F%2Fexample.com",
    "foundation-debug://session?url=https%3A%2F%2Fexample.com&",
  ];
  for (const value of values)
    assert.equal(typeof parseDebugLink(value, { enabled: true }), "string");
});

test("actual old JS rejects scoped IPv6 and failed numeric repairs, and normalizes hex IPv4", async () => {
  const { parseDebugLink } = await import("../../../packages/foundation-debug/src/index.ts");
  const build = (target) =>
    `foundation-debug://session?url=${encodeURIComponent(target)}`;
  for (const target of [
    "http://[fe80::1%en0]/s",
    "http://[fe80::1%25en0]/s",
    "http://09/s",
    "http://example.123/s",
    "http://example.0xabc/s",
  ]) {
    assert.throws(() => parseDebugLink(build(target), { enabled: true }));
  }
  assert.equal(
    parseDebugLink(build("http://0x7f000001/s"), { enabled: true }),
    "http://127.0.0.1/s",
  );
  assert.equal(
    parseDebugLink(build("http://127.1/s"), { enabled: true }),
    "http://127.0.0.1/s",
  );
});

test("actual old JS custom-scheme host is literal lowercase while scheme is insensitive", async () => {
  const { parseDebugLink } = await import("../../../packages/foundation-debug/src/index.ts");
  assert.throws(() =>
    parseDebugLink(
      "FOUNDATION-DEBUG://SESSION/?url=HTTPS%3A%2F%2Fexample.com",
      { enabled: true },
    ),
  );
  assert.equal(
    parseDebugLink(
      "FOUNDATION-DEBUG://session/?url=HTTPS%3A%2F%2Fexample.com",
      { enabled: true },
    ),
    "https://example.com/",
  );
});

test("actual old JS rejects invalid IDNA and noncanonical embedded IPv4, while valid A-label is conservatively unsupported by native", async () => {
  const { parseDebugLink } = await import("../../../packages/foundation-debug/src/index.ts");
  const build = (target) =>
    `foundation-debug://session?url=${encodeURIComponent(target)}`;
  for (const target of [
    "http://xn--a/s",
    "http://a.xn--a/s",
    "http://[::ffff:192.168.001.1]/s",
  ])
    assert.throws(() => parseDebugLink(build(target), { enabled: true }));
  assert.equal(
    parseDebugLink(build("http://xn--caf-dma.com/s"), { enabled: true }),
    "http://xn--caf-dma.com/s",
  );
});
