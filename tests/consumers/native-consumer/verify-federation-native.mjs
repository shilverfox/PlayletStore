import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { validateSuppliedArchives } from "../../../tools/delivery/consumer-smoke.mjs";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const readJSON = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const writeJSON = (file, value) =>
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
function files(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(directory, e.name);
    if (e.isSymbolicLink()) return [];
    if (e.isDirectory())
      return [
        "build",
        ".gradle",
        ".cxx",
        ".cache",
        "Pods",
        "dist",
        "node_modules",
      ].includes(e.name)
        ? []
        : files(full);
    const b = fs.readFileSync(full);
    return [{ path: full, bytes: b.length, sha256: sha(b) }];
  });
}
function dexClasses(bytes) {
  const count = bytes.readUInt32LE(96),
    offset = bytes.readUInt32LE(100),
    types = bytes.readUInt32LE(68),
    strings = bytes.readUInt32LE(60);
  const out = [];
  for (let i = 0; i < count; i++) {
    const type = bytes.readUInt32LE(offset + i * 32),
      stringIndex = bytes.readUInt32LE(types + type * 4);
    let p = bytes.readUInt32LE(strings + stringIndex * 4);
    while (bytes[p++] & 128) {}
    const end = bytes.indexOf(0, p);
    out.push(bytes.subarray(p, end).toString("utf8"));
  }
  return out;
}
function exactInstalled(app, archives) {
  const lock = readJSON(path.join(app, "package-lock.json"));
  const records = [];
  for (const a of archives) {
    const directory = path.join(app, "node_modules", a.name);
    assert.equal(fs.lstatSync(directory).isSymbolicLink(), false);
    assert.equal(
      lock.packages["node_modules/" + a.name].integrity,
      a.integrity,
    );
    for (const member of a.files) {
      const expected = spawnSync("tar", ["-xOf", a.path, "package/" + member], {
        maxBuffer: 20e6,
      });
      assert.equal(expected.status, 0);
      const b = fs.readFileSync(path.join(directory, member));
      assert.deepEqual(b, expected.stdout);
      records.push({ package: a.name, path: member, sha256: sha(b) });
    }
  }
  return records;
}

export function assertNativeStats(stats) {
  assert.ok(stats && typeof stats === "object");
  assert.ok(Object.hasOwn(stats, "errorsCount"));
  assert.equal(typeof stats.errorsCount, "number");
  assert.equal(stats.errorsCount, 0);
  assert.ok(Object.hasOwn(stats, "errors") && Array.isArray(stats.errors));
  assert.equal(stats.errors.length, 0);
  for (const child of stats.children ?? []) assertNativeStats(child);
}
export function assertTrackedInput(file) {
  assert.ok(fs.existsSync(file), "Tracked input removed: " + file);
  assert.ok(fs.statSync(file).isFile(), "Tracked input is not a file: " + file);
}

export function assertRegistrationJava(source) {
  let code = "",
    state = "code";
  for (let i = 0; i < source.length; i++) {
    const c = source[i],
      next = source[i + 1];
    if (state === "line") {
      if (c === "\n") {
        state = "code";
        code += "\n";
      }
      continue;
    }
    if (state === "block") {
      if (c === "*" && next === "/") {
        state = "code";
        i++;
      }
      continue;
    }
    if (state === "string" || state === "char") {
      if (c === "\\") {
        i++;
        continue;
      }
      if ((state === "string" && c === '"') || (state === "char" && c === "'"))
        state = "code";
      continue;
    }
    if (c === "/" && next === "/") {
      state = "line";
      i++;
      code += " ";
      continue;
    }
    if (c === "/" && next === "*") {
      state = "block";
      i++;
      code += " ";
      continue;
    }
    if (c === '"' || c === "'") {
      state = c === '"' ? "string" : "char";
      code += " ";
      continue;
    }
    code += c;
  }
  for (const [namespace, name] of [
    ["com.callstack.repack", "ScriptManagerPackage"],
    ["org.foundation.connectivity", "FoundationConnectivityPackage"],
  ]) {
    const prefix = namespace.replaceAll(".", "\\.");
    const qualified = [
      ...code.matchAll(
        new RegExp(
          "\\bnew\\s+" + prefix + "\\." + name + "\\s*\\(\\s*\\)",
          "g",
        ),
      ),
    ].length;
    const imported = new RegExp(
      "\\bimport\\s+" + prefix + "\\." + name + "\\s*;",
    ).test(code);
    const short = [
      ...code.matchAll(new RegExp("\\bnew\\s+" + name + "\\s*\\(\\s*\\)", "g")),
    ].length;
    assert.equal(
      qualified + (imported ? short : 0),
      1,
      "Exactly one registered " + namespace + "." + name,
    );
  }
}

export function verifyNativeFederation({
  ledgerPath,
  outputDirectory,
  javaHome,
  gradle,
  androidSDK,
  resumeReport,
}) {
  ledgerPath = path.resolve(ledgerPath);
  outputDirectory = path.resolve(outputDirectory);
  javaHome = path.resolve(javaHome);
  gradle = path.resolve(gradle);
  androidSDK = path.resolve(androidSDK);
  if (fs.existsSync(outputDirectory))
    throw Error("Fresh output directory required");
  const source = fs.readFileSync(fileURLToPath(import.meta.url));
  const ledger = fs.readFileSync(ledgerPath);
  const preparation = resumeReport
    ? readJSON(path.resolve(resumeReport))
    : undefined;
  if (preparation) assert.equal(preparation.ledger.sha256, sha(ledger));
  const capturedCatalog = {
    packages: JSON.parse(ledger).map((item) => ({
      name: item.name,
      manifest: { version: item.version },
    })),
  };
  const archives = validateSuppliedArchives(
    JSON.parse(ledger),
    preparation ? capturedCatalog : undefined,
  );
  const names = [
    "@foundation/native-consumer",
    "@foundation/federation-build",
    "@foundation/core",
    "@foundation/connectivity",
  ];
  const selected = names.map((name) => archives.find((a) => a.name === name));
  assert.ok(selected.every(Boolean));
  if (preparation) {
    assert.equal(preparation.ledger.sha256, sha(ledger));
    assert.ok(preparation.liveWorkRetained);
    assert.ok(fs.statSync(preparation.work).isDirectory());
    assert.match(path.basename(preparation.work), /^foundation-fed-native-/);
    assert.equal(
      fs.realpathSync(path.dirname(preparation.work)),
      fs.realpathSync(os.tmpdir()),
    );
  }
  fs.mkdirSync(outputDirectory, { recursive: true });
  const work =
    preparation?.work ??
    fs.mkdtempSync(path.join(os.tmpdir(), "foundation-fed-native-"));
  const environment = {
    ...process.env,
    JAVA_HOME: javaHome,
    ANDROID_HOME: androidSDK,
    ANDROID_SDK_ROOT: androidSDK,
    RCT_NEW_ARCH_ENABLED: "1",
    RAYON_NUM_THREADS: "2",
    FOUNDATION_MODULE: undefined,
    FOUNDATION_HOST_ENTRY: undefined,
    FOUNDATION_FEDERATION_REMOTE: undefined,
    GRADLE_USER_HOME: undefined,
    COPYFILE_DISABLE: "1",
  };
  const report = {
    status: "RUNNING",
    scope: preparation
      ? "Continuation of the recorded installed R3 workspace; Alpha Android is inherited after exact input/APK checks, remaining native commands execute here. Not one fresh four-build run. No device or OS behavior assertion."
      : "Fresh installed R3 Federation CLI consumers; Android Debug + iOS Release simulator native builds only. No device install/launch or OS behavior assertion.",
    ledger: { path: ledgerPath, sha256: sha(ledger) },
    work,
    preparationReceipt: resumeReport
      ? {
          path: path.resolve(resumeReport),
          sha256: sha(fs.readFileSync(resumeReport)),
          scope:
            "Continue exact prior installed/generated workspace; Alpha Android inherited only after input/identity/APK-byte revalidation",
        }
      : null,
    commands: [],
    consumers: [],
  };
  let serial = 0;
  function run(command, args, cwd, label, extra = {}) {
    const log = path.join(
      outputDirectory,
      `${String(++serial).padStart(2, "0")}-${label}.log`,
    );
    const fd = fs.openSync(log, "wx");
    const item = {
      command,
      args,
      cwd,
      label,
      log,
      startedAt: new Date().toISOString(),
    };
    report.commands.push(item);
    writeJSON(path.join(outputDirectory, "progress.json"), {
      stage: label,
      startedAt: item.startedAt,
      work,
      driverPID: process.pid,
    });
    try {
      const r = spawnSync(command, args, {
        cwd,
        env: { ...environment, ...extra },
        stdio: ["ignore", fd, fd],
        timeout: 60 * 60 * 1000,
      });
      item.status = r.status;
      item.error = r.error?.message;
      item.finishedAt = new Date().toISOString();
      if (r.error || r.status !== 0)
        throw Error("Failed " + label + "; see " + log);
    } finally {
      fs.closeSync(fd);
    }
    return log;
  }
  function archiveData(target, value) {
    writeJSON(path.join(outputDirectory, target), value);
  }
  try {
    run(path.join(javaHome, "bin/java"), ["-version"], work, "java-version");
    run(gradle, ["--version"], work, "gradle-version");
    run("xcodebuild", ["-version"], work, "xcode-version");
    run(
      "xcrun",
      ["--sdk", "iphonesimulator", "--show-sdk-path"],
      work,
      "sdk-version",
    );
    run("pod", ["--version"], work, "pod-version");
    const cliRoot = path.join(work, "cli");
    if (!preparation) {
      fs.mkdirSync(cliRoot);
      writeJSON(path.join(cliRoot, "package.json"), { private: true });
      run(
        "npm",
        [
          "install",
          "--prefer-offline",
          "--ignore-scripts",
          "--no-audit",
          "--no-fund",
          selected[0].path,
        ],
        cliRoot,
        "install-cli",
      );
    }
    const bin = path.join(
      cliRoot,
      "node_modules/.bin/foundation-native-consumer",
    );
    exactInstalled(cliRoot, [selected[0]]);
    const apps = [];
    for (const suffix of ["Alpha", "Beta"]) {
      const name = "FederationNative" + suffix,
        id = "org.example.federationnative" + suffix.toLowerCase(),
        app = path.join(work, name),
        evidence = path.join(outputDirectory, name);
      fs.mkdirSync(evidence);
      if (!preparation) {
        run(
          bin,
          [
            "--destination",
            app,
            "--name",
            name,
            "--application-id",
            id,
            "--platforms",
            "android,ios",
            "--package",
            selected[3].path,
            "--bundler",
            "federation",
            "--federation-package",
            selected[1].path,
            "--core-package",
            selected[2].path,
          ],
          cliRoot,
          "generate-" + suffix,
        );
      } else {
        const identity = readJSON(path.join(app, "consumer.json"));
        assert.equal(identity.name, name);
        assert.equal(identity.applicationId, id);
        assert.equal(identity.bundler, "federation");
      }
      writeJSON(
        path.join(evidence, "generated-inputs.json"),
        files(app).map((f) => ({
          ...f,
          path: path.relative(app, f.path),
          utf8Source: fs.readFileSync(f.path, "utf8"),
        })),
      );
      if (!preparation && apps.length) {
        run(
          "cp",
          [
            "-cR",
            path.join(apps[0].app, "node_modules"),
            path.join(app, "node_modules"),
          ],
          work,
          "apfs-clone-dependencies-" + suffix,
        );
        fs.copyFileSync(
          path.join(apps[0].app, "package-lock.json"),
          path.join(app, "package-lock.json"),
        );
      }
      if (!preparation) {
        run(
          "npm",
          [
            "install",
            "--prefer-offline",
            "--ignore-scripts",
            "--no-audit",
            "--no-fund",
          ],
          app,
          "install-" + suffix,
        );
      }
      fs.copyFileSync(
        path.join(app, "package-lock.json"),
        path.join(evidence, "package-lock.json"),
      );
      const members = exactInstalled(app, selected.slice(1));
      writeJSON(path.join(evidence, "installed-members-before.json"), members);
      const record = { name, id, app, evidence, members };
      apps.push(record);
    }
    for (const entry of apps) {
      const { name, id, app, evidence } = entry;
      const nativeRoots = [
        "@callstack/repack",
        "@react-native/gradle-plugin",
        "react-native",
      ];
      const consumed = [];
      for (const pkg of nativeRoots) {
        const base = path.join(app, "node_modules", pkg);
        for (const f of files(base))
          consumed.push({
            ...f,
            package: pkg,
            path: path.relative(app, f.path),
          });
      }
      writeJSON(
        path.join(evidence, "native-tool-inputs-before.json"),
        consumed,
      );
      const authored = files(app);
      writeJSON(
        path.join(evidence, "application-inputs-before.json"),
        authored.map((f) => ({ ...f, path: path.relative(app, f.path) })),
      );
      run(
        process.execPath,
        [
          path.join(
            app,
            "node_modules/@react-native-community/cli/build/bin.js",
          ),
          "config",
        ],
        app,
        "autolink-" + name,
      );
      let inheritedAndroid;
      if (preparation && name === "FederationNativeAlpha") {
        const previous = path.join(
          path.dirname(path.resolve(resumeReport)),
          name,
        );
        const before = [
          ...readJSON(path.join(previous, "native-tool-inputs-before.json")),
          ...readJSON(path.join(previous, "application-inputs-before.json")),
        ];
        for (const f of before) {
          assert.equal(
            sha(fs.readFileSync(path.join(app, f.path))),
            f.sha256,
            "Resume actual build input changed: " + f.path,
          );
        }
        const command =
          preparation.commands.find(
            (item) => item.label === "android-debug-" + name,
          ) ??
          readJSON(path.join(previous, "inherited-android-build.json"))
            .originalCommand;
        assert.equal(command.status, 0);
        assert.match(fs.readFileSync(command.log, "utf8"), /BUILD SUCCESSFUL/);
        const previousAPK = path.join(previous, "android-debug.apk"),
          currentAPK = path.join(
            app,
            "android/app/build/outputs/apk/debug/app-debug.apk",
          );
        assert.equal(
          sha(fs.readFileSync(previousAPK)),
          sha(fs.readFileSync(currentAPK)),
        );
        inheritedAndroid = {
          originalCommand: command,
          originalAPK: previousAPK,
          sha256: sha(fs.readFileSync(previousAPK)),
          inputsVerified: before.length,
        };
        writeJSON(
          path.join(evidence, "inherited-android-build.json"),
          inheritedAndroid,
        );
      } else {
        run(
          gradle,
          ["-p", "android", ":app:assembleDebug", "--console=plain"],
          app,
          "android-debug-" + name,
        );
      }
      const apk = path.join(
        app,
        "android/app/build/outputs/apk/debug/app-debug.apk",
      );
      assert.ok(fs.statSync(apk).size > 0);
      fs.copyFileSync(apk, path.join(evidence, "android-debug.apk"));
      const listing = spawnSync("unzip", ["-Z1", apk], { encoding: "utf8" });
      assert.equal(listing.status, 0);
      const descriptors = [];
      for (const dex of listing.stdout
        .split("\n")
        .filter((s) => /^classes[0-9]*\.dex$/.test(s))) {
        const r = spawnSync("unzip", ["-p", apk, dex], { maxBuffer: 100e6 });
        assert.equal(r.status, 0);
        descriptors.push(...dexClasses(r.stdout));
      }
      const classes = [
        "Lcom/callstack/repack/ScriptManagerModule;",
        "Lcom/callstack/repack/ScriptManagerPackage;",
        "Lorg/foundation/connectivity/FoundationConnectivityModule;",
        "Lorg/foundation/connectivity/FoundationConnectivityPackage;",
      ];
      const counts = Object.fromEntries(
        classes.map((c) => [c, descriptors.filter((v) => v === c).length]),
      );
      for (const n of Object.values(counts)) assert.equal(n, 1);
      writeJSON(path.join(evidence, "android-dex-classdefs.json"), {
        scope:
          "Parsed DEX class_def table descriptors, not binary string matches",
        counts,
        classes: descriptors,
      });
      run(
        path.join(androidSDK, "build-tools/36.0.0/aapt2"),
        ["dump", "badging", apk],
        app,
        "android-manifest-" + name,
      );
      const packageList = path.join(
        app,
        "android/app/build/generated/autolinking/src/main/java/com/facebook/react/PackageList.java",
      );
      assert.ok(fs.existsSync(packageList));
      const registration = fs.readFileSync(packageList, "utf8");
      assertRegistrationJava(registration);
      writeJSON(path.join(evidence, "android-registration.json"), {
        path: packageList,
        sha256: sha(registration),
        utf8Source: registration,
      });
      run("pod", ["install"], path.join(app, "ios"), "pods-" + name);
      fs.copyFileSync(
        path.join(app, "ios/Podfile.lock"),
        path.join(evidence, "Podfile.lock"),
      );
      const dd = path.join(work, "derived-" + name),
        stats = path.join(evidence, "ios-repack-stats.json"),
        map = path.join(evidence, "ios-native.map");
      run(
        "xcodebuild",
        [
          "-workspace",
          path.join(app, "ios", name + ".xcworkspace"),
          "-scheme",
          name,
          "-configuration",
          "Release",
          "-sdk",
          "iphonesimulator",
          "-destination",
          "generic/platform=iOS Simulator",
          "-derivedDataPath",
          dd,
          "ARCHS=arm64",
          "ONLY_ACTIVE_ARCH=YES",
          "CODE_SIGNING_ALLOWED=NO",
          "build",
        ],
        app,
        "ios-release-" + name,
        {
          SOURCEMAP_FILE: map,
          EXTRA_PACKAGER_ARGS: "--json " + stats + " --stats verbose",
        },
      );
      const built = path.join(
        dd,
        "Build/Products/Release-iphonesimulator",
        name + ".app",
      );
      assert.ok(fs.existsSync(path.join(built, "main.jsbundle")));
      const copy = path.join(work, "products", name + ".app");
      fs.mkdirSync(path.dirname(copy), { recursive: true });
      run("cp", ["-cR", built, copy], work, "retain-ios-product-" + name);
      run(
        "tar",
        [
          "-czf",
          path.join(evidence, "ios-release.app.tgz"),
          "-C",
          path.dirname(built),
          path.basename(built),
        ],
        work,
        "archive-ios-" + name,
      );
      const symbolsLog = run(
          "nm",
          ["-gU", path.join(built, name)],
          work,
          "ios-symbols-" + name,
        ),
        symbols = fs.readFileSync(symbolsLog, "utf8");
      for (const symbol of [
        "_OBJC_CLASS_$_ScriptManager",
        "_OBJC_CLASS_$_FoundationConnectivity",
      ])
        assert.equal(
          symbols
            .split("\n")
            .filter((line) => line.trim().endsWith(" " + symbol)).length,
          1,
          symbol,
        );
      const info = spawnSync(
        "plutil",
        ["-convert", "json", "-o", "-", path.join(built, "Info.plist")],
        { encoding: "utf8" },
      );
      assert.equal(info.status, 0);
      assert.equal(JSON.parse(info.stdout).CFBundleIdentifier, id);
      const nativeStats = readJSON(stats);
      assertNativeStats(nativeStats);
      assert.ok(fs.statSync(map).size > 0);
      const inputChanges = [];
      for (const f of consumed) {
        const current = path.join(app, f.path);
        if (
          !fs.existsSync(current) ||
          sha(fs.readFileSync(current)) !== f.sha256
        )
          inputChanges.push(f.path);
      }
      assert.deepEqual(inputChanges, []);
      const after = exactInstalled(app, selected.slice(1));
      assert.deepEqual(after, entry.members);
      writeJSON(path.join(evidence, "installed-members-after.json"), after);
      const authoredChanges = [];
      for (const f of authored) {
        assertTrackedInput(f.path);
        if (sha(fs.readFileSync(f.path)) !== f.sha256)
          authoredChanges.push({
            path: path.relative(app, f.path),
            before: f.sha256,
            after: sha(fs.readFileSync(f.path)),
            utf8After: fs.readFileSync(f.path, "utf8"),
          });
      }
      writeJSON(
        path.join(evidence, "application-input-changes.json"),
        authoredChanges,
      );
      for (const change of authoredChanges)
        assert.ok(
          change.path === `ios/${name}/Info.plist` ||
            change.path === `ios/${name}.xcodeproj/project.pbxproj`,
          change.path,
        );
      fs.rmSync(dd, { recursive: true, force: true });
      report.consumers.push({
        name,
        applicationId: id,
        app,
        android: {
          apk: path.join(evidence, "android-debug.apk"),
          sha256: sha(fs.readFileSync(apk)),
          classDefCounts: counts,
          embeddedJS: false,
          inheritedBuild: inheritedAndroid ?? null,
        },
        ios: {
          archive: path.join(evidence, "ios-release.app.tgz"),
          sha256: sha(
            fs.readFileSync(path.join(evidence, "ios-release.app.tgz")),
          ),
          retainedApp: copy,
          executableSHA256: sha(fs.readFileSync(path.join(copy, name))),
          bundleSHA256: sha(fs.readFileSync(path.join(copy, "main.jsbundle"))),
          compilerStats: stats,
          map,
          derivedDataRemoved: !fs.existsSync(dd),
        },
        publishedMemberBytesUnchanged: true,
        nativeToolAuthoredInputsUnchanged: true,
        applicationInputChanges: authoredChanges.map((x) => x.path),
        nativeRuntimeVerified: false,
      });
    }
    validateSuppliedArchives(
      JSON.parse(fs.readFileSync(ledgerPath)),
      capturedCatalog,
    );
    assert.equal(
      sha(fs.readFileSync(fileURLToPath(import.meta.url))),
      sha(source),
    );
    report.status = "PASSED_NATIVE_BUILDS_NO_OS_RUN";
  } catch (error) {
    report.status = "FAILED";
    report.error = String(error?.stack ?? error);
    throw error;
  } finally {
    report.liveWorkRetained = fs.existsSync(work);
    report.scopeLimits = [
      "No device launch/install, native bridge invocation or OS lifecycle/network behavior is claimed.",
      "Android Debug has no embedded JS and needs the real Repack development server later.",
      "Unsigned iOS Release simulator product contains its standard Repack/Hermes bundle; runtime/signing remains separate.",
      "Temporary app/dependency trees retained only for Root-authorized follow-up OS acceptance; shared caches untouched.",
    ];
    writeJSON(path.join(outputDirectory, "executed-inputs.json"), {
      tool: {
        path: fileURLToPath(import.meta.url),
        sha256: sha(source),
        utf8Source: source.toString("utf8"),
      },
      ledgerSHA256: sha(ledger),
    });
    writeJSON(path.join(outputDirectory, "verification.json"), report);
    writeJSON(path.join(outputDirectory, "progress.json"), {
      status: report.status,
      work,
      liveWorkRetained: report.liveWorkRetained,
    });
  }
  return report;
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const args = process.argv.slice(2),
    options = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!args[i]?.startsWith("--") || !args[i + 1])
      throw Error(
        "Expected --ledger --output --java-home --gradle --android-sdk",
      );
    options[args[i].slice(2)] = args[i + 1];
  }
  for (const key of ["ledger", "output", "java-home", "gradle", "android-sdk"])
    if (!options[key]) throw Error("Missing --" + key);
  verifyNativeFederation({
    ledgerPath: options.ledger,
    outputDirectory: options.output,
    javaHome: options["java-home"],
    gradle: options.gradle,
    androidSDK: options["android-sdk"],
    resumeReport: options["resume-report"],
  });
}
