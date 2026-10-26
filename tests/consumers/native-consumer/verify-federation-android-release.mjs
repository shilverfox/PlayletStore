import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const sha = (b) => createHash("sha256").update(b).digest("hex");
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
function frozenArchives(ledger, expectedSHA) {
  const bytes = fs.readFileSync(ledger);
  assert.equal(sha(bytes), expectedSHA, "Native receipt ledger identity");
  const archives = JSON.parse(bytes);
  assert.equal(archives.length, 26);
  const names = new Set();
  for (const a of archives) {
    assert.ok(!names.has(a.name));
    names.add(a.name);
    assert.ok(path.isAbsolute(a.path));
    assert.ok(
      fs.lstatSync(a.path).isFile() && !fs.lstatSync(a.path).isSymbolicLink(),
    );
    const data = fs.readFileSync(a.path);
    assert.equal(data.length, a.bytes);
    assert.equal(
      "sha512-" + createHash("sha512").update(data).digest("base64"),
      a.integrity,
    );
  }
  return archives;
}
function publishedMembers(app, archives) {
  const result = [];
  for (const name of [
    "@foundation/federation-build",
    "@foundation/core",
    "@foundation/connectivity",
  ]) {
    const a = archives.find((item) => item.name === name);
    assert.ok(a);
    const base = path.join(app, "node_modules", name);
    assert.equal(fs.lstatSync(base).isSymbolicLink(), false);
    for (const member of a.files) {
      const expected = spawnSync("tar", ["-xOf", a.path, "package/" + member], {
        maxBuffer: 20e6,
      });
      assert.equal(expected.status, 0);
      const bytes = fs.readFileSync(path.join(base, member));
      assert.deepEqual(bytes, expected.stdout);
      result.push({ package: name, path: member, sha256: sha(bytes) });
    }
  }
  return result;
}
function regularFiles(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((item) => {
    const f = path.join(directory, item.name);
    if (item.isSymbolicLink()) return [];
    return item.isDirectory() ? regularFiles(f) : [f];
  });
}
export function verifyAndroidRelease({
  nativeReport,
  ledgerPath,
  outputDirectory,
  javaHome,
  gradle,
  androidSDK,
  consumerName = "FederationNativeAlpha",
}) {
  nativeReport = path.resolve(nativeReport);
  ledgerPath = path.resolve(ledgerPath);
  outputDirectory = path.resolve(outputDirectory);
  if (fs.existsSync(outputDirectory))
    throw Error("New output directory required");
  const previous = read(nativeReport);
  assert.equal(previous.status, "PASSED_NATIVE_BUILDS_NO_OS_RUN");
  assert.equal(previous.consumers.length, 2);
  assert.equal(previous.liveWorkRetained, true);
  const archives = frozenArchives(ledgerPath, previous.ledger.sha256);
  const consumer = previous.consumers.find(
    (item) => item.name === consumerName,
  );
  assert.ok(consumer);
  assert.ok(fs.statSync(consumer.app).isDirectory());
  const identity = read(path.join(consumer.app, "consumer.json"));
  assert.equal(identity.applicationId, consumer.applicationId);
  assert.equal(identity.bundler, "federation");
  const app = consumer.app,
    source = fs.readFileSync(fileURLToPath(import.meta.url));
  fs.mkdirSync(outputDirectory, { recursive: true });
  const result = {
    status: "RUNNING",
    startedAt: new Date().toISOString(),
    scope:
      "Additional Android Release native Gradle bundle/Hermes integration for the selected native receipt identity; unsigned product, no install or OS execution.",
    consumerName,
    nativeReceipt: {
      path: nativeReport,
      sha256: sha(fs.readFileSync(nativeReport)),
    },
    applicationId: consumer.applicationId,
    app,
    commands: [],
  };
  let serial = 0;
  function run(command, args, label) {
    const log = path.join(outputDirectory, `${++serial}-${label}.log`),
      fd = fs.openSync(log, "wx");
    try {
      const r = spawnSync(command, args, {
        cwd: app,
        env: {
          ...process.env,
          JAVA_HOME: path.resolve(javaHome),
          ANDROID_HOME: path.resolve(androidSDK),
          ANDROID_SDK_ROOT: path.resolve(androidSDK),
          GRADLE_USER_HOME: undefined,
          RAYON_NUM_THREADS: "2",
          FOUNDATION_MODULE: undefined,
          FOUNDATION_HOST_ENTRY: undefined,
          FOUNDATION_FEDERATION_REMOTE: undefined,
        },
        stdio: ["ignore", fd, fd],
        timeout: 60 * 60 * 1000,
      });
      result.commands.push({ command, args, log, status: r.status });
      if (r.error || r.status !== 0) throw Error(label + " failed; see " + log);
    } finally {
      fs.closeSync(fd);
    }
    return log;
  }
  try {
    const members = publishedMembers(app, archives);
    fs.writeFileSync(
      path.join(outputDirectory, "published-inputs-before.json"),
      JSON.stringify(members, null, 2) + "\n",
    );
    const inputs = [
      "android/app/build.gradle",
      "android/settings.gradle",
      "android/gradle.properties",
      "rspack.config.mjs",
      "federation/modules.json",
      "index.js",
      "federation/host.js",
      "federation/remote.js",
      "babel.config.cjs",
      "react-native.config.cjs",
      "package.json",
      "package-lock.json",
    ].map((f) => ({
      path: f,
      sha256: sha(fs.readFileSync(path.join(app, f))),
      utf8Source: fs.readFileSync(path.join(app, f), "utf8"),
    }));
    fs.writeFileSync(
      path.join(outputDirectory, "application-inputs.json"),
      JSON.stringify(inputs, null, 2) + "\n",
    );
    const lock = read(path.join(app, "package-lock.json"));
    for (const name of [
      "@foundation/federation-build",
      "@foundation/core",
      "@foundation/connectivity",
    ]) {
      const archive = archives.find((a) => a.name === name);
      assert.equal(
        lock.packages["node_modules/" + name].integrity,
        archive.integrity,
      );
    }
    const log = run(
      path.resolve(gradle),
      ["-p", "android", ":app:assembleRelease", "--console=plain", "--info"],
      "assemble-release",
    );
    const text = fs.readFileSync(log, "utf8");
    assert.match(text, /createBundleReleaseJsAndAssets/);
    assert.match(text, /rspack\.config\.mjs/);
    assert.match(text, /hermesc/);
    assert.doesNotMatch(text, /Compilation failed|ERROR in /);
    const apk = path.join(
      app,
      "android/app/build/outputs/apk/release/app-release-unsigned.apk",
    );
    assert.ok(fs.statSync(apk).size > 0);
    const archivedAPK = path.join(
      outputDirectory,
      "android-release-unsigned.apk",
    );
    fs.copyFileSync(apk, archivedAPK);
    const embedded = spawnSync(
      "unzip",
      ["-p", apk, "assets/index.android.bundle"],
      { maxBuffer: 50e6 },
    );
    assert.equal(embedded.status, 0);
    assert.ok(embedded.stdout.length > 0);
    const embeddedPath = path.join(outputDirectory, "embedded-hermes.bundle");
    fs.writeFileSync(embeddedPath, embedded.stdout);
    const generated = path.join(
      app,
      "android/app/build/generated/assets/react/release/index.android.bundle",
    );
    assert.deepEqual(
      fs.readFileSync(generated),
      embedded.stdout,
      "APK embeds actual Gradle/Hermes task bundle",
    );
    const formatLog = run("file", [embeddedPath], "embedded-format");
    assert.match(
      fs.readFileSync(formatLog, "utf8"),
      /Hermes JavaScript bytecode/,
    );
    const mapFiles = regularFiles(path.join(app, "android/app/build")).filter(
      (f) => f.endsWith(".map") && /sourcemaps|generated/.test(f),
    );
    assert.ok(mapFiles.length > 0);
    const maps = [];
    for (const original of mapFiles) {
      const target = path.join(
        outputDirectory,
        path
          .relative(path.join(app, "android/app/build"), original)
          .replaceAll(path.sep, "__"),
      );
      fs.copyFileSync(original, target);
      const map = read(original);
      if (Array.isArray(map.sources)) {
        const core = map.sources.filter((s) =>
          s.includes("@foundation/core/dist/index.js"),
        );
        for (const s of map.sources)
          assert.doesNotMatch(
            s,
            /foundation-core\/src\/|@foundation\/core\/src\//,
          );
        maps.push({
          original,
          archived: target,
          sha256: sha(fs.readFileSync(original)),
          coreSources: core,
          coreCount: core.length,
        });
      }
    }
    assert.ok(
      maps.some((m) => m.coreCount === 1),
      "Actual Gradle map contains single public Core dist",
    );
    for (const input of inputs)
      assert.equal(
        sha(fs.readFileSync(path.join(app, input.path))),
        input.sha256,
      );
    assert.deepEqual(publishedMembers(app, archives), members);
    frozenArchives(ledgerPath, previous.ledger.sha256);
    assert.equal(
      sha(fs.readFileSync(fileURLToPath(import.meta.url))),
      sha(source),
    );
    Object.assign(result, {
      status: "PASSED_RELEASE_BUNDLE_NO_OS_RUN",
      apk: {
        path: archivedAPK,
        sha256: sha(fs.readFileSync(archivedAPK)),
        unsigned: true,
      },
      embeddedBundle: {
        path: embeddedPath,
        sha256: sha(embedded.stdout),
        bytes: embedded.stdout.length,
        magicHex: embedded.stdout.subarray(0, 8).toString("hex"),
        exactlyEqualsGradleTaskOutput: true,
      },
      maps,
      publishedAndApplicationInputsUnchanged: true,
    });
  } catch (error) {
    result.status = "FAILED";
    result.error = String(error?.stack ?? error);
    throw error;
  } finally {
    result.completedAt = new Date().toISOString();
    fs.writeFileSync(
      path.join(outputDirectory, "executed-inputs.json"),
      JSON.stringify(
        {
          tool: {
            path: fileURLToPath(import.meta.url),
            sha256: sha(source),
            utf8Source: source.toString("utf8"),
          },
        },
        null,
        2,
      ) + "\n",
    );
    fs.writeFileSync(
      path.join(outputDirectory, "verification.json"),
      JSON.stringify(result, null, 2) + "\n",
    );
  }
  return result;
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const a = process.argv.slice(2),
    o = {};
  for (let i = 0; i < a.length; i += 2) {
    if (!a[i].startsWith("--") || !a[i + 1])
      throw Error("Named arguments required");
    o[a[i].slice(2)] = a[i + 1];
  }
  for (const key of [
    "native-report",
    "ledger",
    "output",
    "java-home",
    "gradle",
    "android-sdk",
  ])
    if (!o[key]) throw Error("Missing --" + key);
  verifyAndroidRelease({
    nativeReport: o["native-report"],
    ledgerPath: o.ledger,
    outputDirectory: o.output,
    javaHome: o["java-home"],
    gradle: o.gradle,
    androidSDK: o["android-sdk"],
    consumerName: o.consumer,
  });
}
