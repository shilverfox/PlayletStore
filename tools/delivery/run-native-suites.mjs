import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { directInvocation, root } from "./catalog.mjs";

const platforms = ["android", "ios", "harmony"];
const requirementNames = new Set([
  "jdk",
  "fixed-jdk",
  "kotlin",
  "fixed-kotlin",
  "json-jar",
  "android-diagnostics-inputs",
  "http-jvm-inputs",
  "mobile-runtime-inputs",
  "harmony-runtime-inputs",
  "native-preservation-tools",
  "commit-deps",
  "groovy",
  "android-sdk",
  "android-36",
  "d8",
  "python",
  "xcode",
  "iphoneos",
  "react-pods",
  "gate-responses",
  "recovery-inputs",
  "signing-tools",
  "private-age-root",
]);
export function validateManifest(manifest, base = root, fileSystem = fs) {
  const fs = fileSystem;
  if (
    manifest.schemaVersion !== 1 ||
    !Array.isArray(manifest.suites) ||
    !manifest.suites.length
  )
    throw Error("Invalid native suites manifest");
  const seen = new Set();
  for (const suite of manifest.suites) {
    if (
      typeof suite.file !== "string" ||
      path.isAbsolute(suite.file) ||
      suite.file.split("/").includes("..") ||
      seen.has(suite.file)
    )
      throw Error("Invalid or duplicate suite file");
    seen.add(suite.file);
    const file = path.join(base, suite.file);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile())
      throw Error("Missing suite: " + suite.file);
    const source = fs.readFileSync(file, "utf8");
    if (
      !["native-host", "host"].includes(suite.kind) ||
      !Array.isArray(suite.runs) ||
      !suite.runs.length
    )
      throw Error("Invalid suite runs");
    for (const run of suite.runs) {
      if (
        !Array.isArray(run.platforms) ||
        !run.platforms.length ||
        run.platforms.some((p) => !platforms.includes(p))
      )
        throw Error("Invalid suite platform");
      if (!run.environment || !Object.keys(run.environment).length)
        throw Error("Empty suite gate");
      for (const [key, value] of Object.entries(run.environment)) {
        if (
          !/^[A-Z][A-Z0-9_]+$/.test(key) ||
          typeof value !== "string" ||
          !value ||
          !new RegExp("process\\.env\\." + key + "\\b").test(source)
        )
          throw Error("Gate not read by suite: " + key);
      }
      for (const [key, type] of Object.entries(run.derivedInputs || {})) {
        if (
          !/^[A-Z][A-Z0-9_]+$/.test(key) ||
          !["kotlin-deps", "android-types"].includes(type) ||
          !new RegExp("process\\.env\\." + key + "\\b").test(source) ||
          !run.requirements?.includes(
            (type === "kotlin-deps" ? "deps:" : "types:") + key,
          )
        )
          throw Error("Invalid derived input: " + key);
      }
      if (
        run.derivedInputs &&
        (typeof run.derivedInputs !== "object" ||
          Array.isArray(run.derivedInputs))
      )
        throw Error("Invalid derived inputs");
      if (
        run.workDirectories &&
        (!Array.isArray(run.workDirectories) ||
          run.workDirectories.some(
            (key) =>
              typeof key !== "string" ||
              !/^[A-Z][A-Z0-9_]+$/.test(key) ||
              !new RegExp("process\\.env\\." + key + "\\b").test(source),
          ))
      )
        throw Error("Invalid work directories");
      if (
        !Array.isArray(run.requirements) ||
        run.requirements.some(
          (r) =>
            !requirementNames.has(r) && !/^(deps|types):[A-Z_0-9]+$/.test(r),
        )
      )
        throw Error("Invalid suite requirements");
    }
  }
  return manifest;
}

function globExists(pattern, cwd) {
  return [...fs.globSync(pattern, { cwd })].length > 0;
}
/** Only reads files and invokes version/SDK or existing-archive inspection commands. No installation,
 * device connection, Gradle, hvigor, xcodebuild or native compilation. */
export function probeRequirement(
  name,
  {
    base = root,
    env = process.env,
    spawn = spawnSync,
    homeDirectory = os.homedir(),
  } = {},
) {
  const command = (program, args) => {
    const r = spawn(program, args, { encoding: "utf8", env, timeout: 10000 });
    return !r.error && r.status === 0
      ? (r.stdout || r.stderr || "ok").trim()
      : null;
  };
  const home = homeDirectory,
    fixed = "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home";
  const sdk = env.ANDROID_HOME || path.join(home, "Library/Android/sdk");
  let ok = false,
    detail = name,
    environment;
  try {
    if (name === "commit-deps") {
      if (env.FOUNDATION_S4_COMMIT_DEPS)
        return probeRequirement("deps:FOUNDATION_S4_COMMIT_DEPS", {
          base,
          env,
          spawn,
        });
      const checks = ["jdk", "fixed-kotlin", "json-jar"].map((n) =>
        probeRequirement(n, {
          base,
          env: {
            ...env,
            FOUNDATION_KOTLIN_MAVEN_CACHE: path.join(
              home,
              ".gradle/caches/modules-2/files-2.1",
            ),
          },
          spawn,
        }),
      );
      ok = checks.every((c) => c.available);
      detail = checks.map((c) => c.detail).join("; ");
      environment = checks[0].environment;
    } else if (name === "json-jar") {
      const cache =
        env.FOUNDATION_KOTLIN_MAVEN_CACHE ||
        path.join(home, ".gradle/caches/modules-2/files-2.1");
      detail = path.join(cache, "org.json/json/20180813");
      ok = globExists("**/*.jar", detail);
    } else if (name === "native-preservation-tools") {
      const jdk = probeRequirement("jdk", { base, env, spawn, homeDirectory });
      const jar =
        env.KTFMT_JAR ||
        path.join(home, ".cache/foundation-native-format/ktfmt-0.64.jar");
      const pinned =
        fs.existsSync(jar) &&
        fs.statSync(jar).isFile() &&
        fs.statSync(jar).size <= 96 * 1024 * 1024 &&
        createHash("sha256").update(fs.readFileSync(jar)).digest("hex") ===
          "5b3d5286fd2defcc7dc8e28c21ddf156cc6b2d8682bdcd929ce4333e7a6201f2";
      const bin =
        env.NATIVE_FORMAT_XCODE_BIN ||
        "/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin";
      const clang = command(path.join(bin, "clang"), ["--version"]);
      const formatter = command(path.join(bin, "clang-format"), ["--version"]);
      ok = jdk.available && pinned && Boolean(clang) && Boolean(formatter);
      detail = [
        jdk.detail,
        pinned
          ? "pinned ktfmt0.64 SHA verified"
          : "missing/wrong pinned ktfmt0.64",
        clang ? "actual Clang available" : "missing Clang",
        formatter ? "actual clang-format available" : "missing clang-format",
      ].join("; ");
      if (ok)
        environment = {
          ...jdk.environment,
          KTFMT_JAR: jar,
          NATIVE_FORMAT_XCODE_BIN: bin,
        };
    } else if (
      ["mobile-runtime-inputs", "harmony-runtime-inputs"].includes(name)
    ) {
      // Presence only: malformed selection/binding contents must reach the actual
      // assertions and fail there, never be hidden as missing prerequisites.
      const regular = (file) =>
        fs.existsSync(file) && fs.statSync(file).isFile();
      const missing = [];
      const required = (relative, directory = base) => {
        if (!regular(path.join(directory, relative))) missing.push(relative);
      };
      const generated = (pattern) => {
        if (
          ![...fs.globSync(pattern, { cwd: base })].some((file) =>
            regular(path.join(base, file)),
          )
        )
          missing.push(pattern);
      };
      if (name === "mobile-runtime-inputs") {
        required("apps/mobile/node_modules/react-native/package.json");
        required(
          "apps/mobile/node_modules/react-native/sdks/hermes-engine/version.properties",
        );
        generated(
          "apps/mobile/android/app/build/generated/source/buildConfig/production/**/BuildConfig.java",
        );
        generated("apps/mobile/android/app/build/generated/autolinking/**/*");
        generated("apps/mobile/ios/build/generated/ios/**/*");
        required("apps/mobile/ios/Pods/Manifest.lock");
        required("apps/mobile/ios/Podfile.lock");
        detail =
          "Android and iOS inputs together, regardless of selected --platform; normal locked mobile npm/AGP BuildConfig+autolink/codegen and Pods/codegen prerequisites";
      } else {
        required("apps/harmony/node_modules/react-native/package.json");
        required(
          "apps/harmony/node_modules/@react-native-oh/react-native-harmony/react_native_openharmony.har",
        );
        generated(
          "apps/harmony/harmony/oh_modules/.ohpm/@rnoh+react-native-openharmony@*/oh_modules/@rnoh/react-native-openharmony/src/main/cpp/RNOH/CMakeLists.txt",
        );
        required(
          "apps/harmony/harmony/entry/.cxx/default/default/debug/arm64-v8a/build.ninja",
        );
        required("apps/harmony/.module-build/base.json");
        required("apps/harmony/.release-build/base.graph.json");
        const sdk =
          env.DEVECO_SDK_HOME || "/Applications/DevEco-Studio.app/Contents/sdk";
        for (const relative of [
          "default/sdk-pkg.json",
          "default/openharmony/native/oh-uni-package.json",
          "default/openharmony/ets/oh-uni-package.json",
          "default/openharmony/toolchains/oh-uni-package.json",
          ...[
            "@ohos.file.fs.d.ts",
            "@ohos.net.http.d.ts",
            "@ohos.security.huks.d.ts",
            "@ohos.security.cryptoFramework.d.ts",
            "@ohos.multimedia.image.d.ts",
            "@ohos.multimedia.camera.d.ts",
            "@ohos.systemDateTime.d.ts",
            "@ohos.window.d.ts",
          ].map((file) => "default/openharmony/ets/api/" + file),
        ])
          required(relative, sdk);
        detail =
          "Harmony locked npm/ohpm HAR, official SDK, actual CMake Hermes selection and Metro graphs; no HAP/device claim";
      }
      ok = missing.length === 0;
      detail += missing.length
        ? "; missing " + missing.join(", ")
        : "; required files present (contents validated by suite)";
    } else if (name === "http-jvm-inputs") {
      // Match both HTTP JVM runners' actual cache selection. Models require no
      // Android SDK or RN JNI runtime; only inspect the two pinned transport jars.
      const cache =
        env.FOUNDATION_KOTLIN_MAVEN_CACHE ||
        path.join(home, ".gradle/caches/modules-2/files-2.1");
      const missing = [
        "com.squareup.okhttp3/okhttp/4.9.2",
        "com.squareup.okio/okio/2.9.0",
      ].filter((coordinate) => !globExists(coordinate + "/**/*.jar", cache));
      ok = missing.length === 0;
      detail =
        cache +
        (missing.length
          ? ": missing " + missing.join(", ")
          : ": OkHttp 4.9.2 and Okio 2.9.0 JVM transport jars");
    } else if (name === "android-diagnostics-inputs") {
      // Match the diagnostics harness's actual fixed cache, not an unrelated
      // caller-provided Maven cache. Never download or compile during probing.
      const cache = path.join(home, ".gradle/caches/modules-2/files-2.1");
      const protobuf =
        env.FOUNDATION_PROTOBUF_JAR ??
        path.join(
          home,
          ".local/share/foundation/toolchains/protobuf-javalite-4.36.2/protobuf-javalite-4.36.2.jar",
        );
      const regular = (file) =>
        fs.existsSync(file) && fs.statSync(file).isFile();
      const jsonPresent = [
        ...fs.globSync("org.json/json/20180813/**/*.jar", { cwd: cache }),
      ].some((p) => regular(path.join(cache, p)));
      const aar = [
        ...fs.globSync("com.facebook.react/react-android/0.84.0/**/*.aar", {
          cwd: cache,
        }),
      ]
        .map((p) => path.join(cache, p))
        .find(regular);
      const protobufPinned =
        regular(protobuf) &&
        fs.statSync(protobuf).size <= 8 * 1024 * 1024 &&
        createHash("sha256").update(fs.readFileSync(protobuf)).digest("hex") ===
          "8f4f93d08cb37130ecb0bc69d376d7d27c36ff04ddb1bb27430b06caa9fa062e";
      const classes = aar
        ? command("/usr/bin/unzip", ["-l", aar, "classes.jar"])
        : null;
      const aarPresent = Boolean(
        classes && /(?:^|\s)classes\.jar(?:\s|$)/m.test(classes),
      );
      ok = jsonPresent && protobufPinned && aarPresent;
      detail = [
        jsonPresent ? "fixed JSON jar present" : "missing fixed JSON jar",
        protobufPinned
          ? "protobuf-javalite4.36.2 SHA verified"
          : "protobuf-javalite4.36.2 missing or digest mismatch",
        aarPresent
          ? "RN0.84 AAR classes.jar present"
          : "RN0.84 AAR/classes.jar unavailable",
      ].join("; ");
    } else if (name === "jdk" || name === "fixed-jdk") {
      const jdk =
        name === "fixed-jdk"
          ? fixed
          : env.FOUNDATION_NATIVE_TEST_JDK ||
            (env.FOUNDATION_NATIVE_TEST_JAVA
              ? path.dirname(path.dirname(env.FOUNDATION_NATIVE_TEST_JAVA))
              : env.JAVA_HOME) ||
            command("/usr/libexec/java_home", ["-v", "17"]) ||
            fixed;
      const java = path.join(jdk, "bin/java");
      const version = command(java, ["-version"]);
      ok = Boolean(version && /(?:version |openjdk )"?17[.\s"]/.test(version));
      detail = java + " (JDK 17): " + (version || "unavailable").split("\n")[0];
      const javac = path.join(jdk, "bin/javac");
      const compilerVersion = ok ? command(javac, ["-version"]) : null;
      detail +=
        "; " +
        javac +
        ": " +
        (ok
          ? (compilerVersion || "unavailable").split("\n")[0]
          : "not probed: Java 17 prerequisite failed");
      ok = Boolean(
        ok && compilerVersion && /^javac 17(?:[.\s]|$)/.test(compilerVersion),
      );
      if (ok && name === "jdk")
        environment = {
          JAVA_HOME: jdk,
          FOUNDATION_NATIVE_TEST_JDK: jdk,
          FOUNDATION_NATIVE_TEST_JAVA: java,
        };
    } else if (["kotlin", "fixed-kotlin"].includes(name)) {
      const cache =
        name === "fixed-kotlin"
          ? path.join(home, ".gradle/caches/modules-2/files-2.1")
          : env.FOUNDATION_KOTLIN_MAVEN_CACHE ||
            path.join(home, ".gradle/caches/modules-2/files-2.1");
      const coordinates = [
        "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
        "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
        "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
        "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
        "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
        "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
        "org.jetbrains/annotations/13.0",
      ];
      const missing = coordinates.filter(
        (c) => !globExists(c + "/**/*.jar", cache),
      );
      ok = !missing.length;
      detail =
        cache +
        (missing.length
          ? ": missing " + missing.join(", ")
          : ": Kotlin compiler dependencies");
    } else if (name === "groovy") {
      detail = path.join(home, ".gradle/wrapper/dists");
      ok = globExists("**/groovy-*.jar", detail);
    } else if (name === "android-sdk") {
      detail = sdk + "/platforms/android-*/android.jar";
      ok = globExists("platforms/android-*/android.jar", sdk);
    } else if (name === "android-36") {
      detail = path.join(sdk, "platforms/android-36/android.jar");
      ok = fs.existsSync(detail);
    } else if (name === "d8") {
      detail = sdk + "/build-tools/*/d8";
      ok = globExists("build-tools/*/d8", sdk);
    } else if (name === "python") {
      detail = env.OPS_AGE_PYTHON_EXECUTABLE || "/usr/bin/python3";
      ok = Boolean(command(detail, ["--version"]));
    } else if (name === "xcode" || name === "iphoneos") {
      const target = name === "xcode" ? "iphonesimulator" : "iphoneos";
      detail = "Xcode " + target + " SDK, swiftc, clang++";
      ok =
        process.platform === "darwin" &&
        Boolean(
          command("xcrun", ["--sdk", target, "--show-sdk-path"]) &&
          command("xcrun", ["--find", "swiftc"]) &&
          command("xcrun", ["--find", "clang++"]),
        );
    } else if (name === "react-pods") {
      const paths = [
        "apps/mobile/ios/Pods/Headers/Public/React-Core",
        "apps/mobile/ios/Pods/Headers/Public/Yoga",
        "apps/mobile/ios/Pods/React-Core-prebuilt/React.xcframework/ios-arm64_x86_64-simulator",
      ];
      ok = paths.every((p) => fs.existsSync(path.join(base, p)));
      detail = paths.join(", ");
    } else if (name === "gate-responses") {
      const prefix =
        "artifacts/ios-derived/Build/Intermediates.noindex/Pods.build/Release-iphonesimulator/";
      const responses = ["Boot", "Session"].flatMap((part) =>
        ["arm64", "x86_64"].map((arch) => {
          const suffix = "/af3fcb34312c57c0f52879cdce924b91-common-args.resp";
          const folder =
            prefix + "FoundationNative" + part + ".build/Objects-normal/";
          const requested = folder + arch + suffix;
          return fs.existsSync(path.join(base, requested))
            ? requested
            : folder + "arm64" + suffix;
        }),
      );
      ok = responses.every((p) => fs.existsSync(path.join(base, p)));
      detail =
        responses.join(", ") +
        "; generate separately via npm run ios:simulator:build if absent";
    } else if (name === "recovery-inputs") {
      const paths = [
        "artifacts/p1-batch15b-ios-native-recovery-reason-r1/before-source.json",
        "artifacts/p1-batch15b-ios-native-recovery-reason-r1/before-source.tgz",
        "artifacts/p1-batch15b-ios-local-signed-release-r1/build.log",
      ];
      ok =
        paths.every((p) => fs.existsSync(path.join(base, p))) &&
        ["arm64", "x86_64"].every((arch) =>
          globExists(
            "artifacts/ios-derived/Build/Intermediates.noindex/Boilerplate.build/*-iphonesimulator/Boilerplate.build/Objects-normal/" +
              arch +
              "/Boilerplate.SwiftFileList",
            base,
          ),
        );
      detail =
        "Frozen before-source JSON/tgz/build.log and shared DerivedData SwiftFileList for both architectures; run npm run ios:simulator:build separately if absent";
    } else if (name === "signing-tools") {
      detail =
        "/usr/bin/codesign, /usr/bin/derq, /usr/bin/plutil, /usr/bin/zip";
      ok = detail.split(", ").every((p) => fs.existsSync(p));
    } else if (name.startsWith("deps:") || name.startsWith("types:")) {
      const variable = name.split(":")[1];
      detail = variable + " JSON and referenced input files";
      const data = JSON.parse(fs.readFileSync(env[variable], "utf8"));
      const files = name.startsWith("types:")
        ? [data.path]
        : [
            data.java,
            data.stdlib,
            data.annotations,
            data.json,
            ...data.jars.map((j) => j.path),
          ];
      ok = files.every((p) => typeof p === "string" && fs.existsSync(p));
    } else if (name === "private-age-root") {
      const dir = env.OPS_AGE_TEST_ROOT;
      detail =
        "Pre-provisioned OPS_AGE_TEST_ROOT, private 0700 directories, age binaries/identities and empty work/tests-private/evidence (no existing evidence overwritten)";
      const directories = [
        dir,
        ...["work", "tests-private", "identities", "evidence"].map((p) =>
          path.join(dir, p),
        ),
      ];
      ok =
        directories.every((p) => {
          const st = fs.lstatSync(p);
          return (
            st.isDirectory() &&
            !st.isSymbolicLink() &&
            st.uid === process.getuid() &&
            (st.mode & 0o777) === 0o700
          );
        }) &&
        [
          "bin/age",
          "bin/age-keygen",
          "identities/correct.txt",
          "identities/wrong.txt",
        ].every((p) => fs.existsSync(path.join(dir, p))) &&
        ["work", "tests-private", "evidence"].every(
          (p) => fs.readdirSync(path.join(dir, p)).length === 0,
        );
      if (ok) environment = { TMPDIR: path.join(dir, "tests-private") };
    }
  } catch (error) {
    detail += ": " + error.code;
  }
  return {
    available: Boolean(ok),
    detail,
    ...(environment ? { environment } : {}),
  };
}

// Fixed compiler closure used by both opt-in Kotlin harnesses. JSON is also
// hashed in jars because the harness verifies jars before compiling/running.
export const kotlinCoordinates = [
  "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
  "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
  "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
  "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
  "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
  "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
  "org.jetbrains/annotations/13.0",
  "org.json/json/20180813",
];
export async function probeDerivedInput(
  type,
  {
    base = root,
    env = process.env,
    probe = probeRequirement,
    fileSystem = fs,
  } = {},
) {
  try {
    const sha = (file) =>
      createHash("sha256").update(fileSystem.readFileSync(file)).digest("hex");
    if (type === "android-types") {
      const file = path.join(
        env.ANDROID_HOME || path.join(os.homedir(), "Library/Android/sdk"),
        "platforms/android-36/android.jar",
      );
      return {
        available: true,
        detail: file,
        input: { path: file, sha256: sha(file) },
      };
    }
    if (type !== "kotlin-deps")
      throw Error("Unknown derived input type: " + type);
    const jdk = await probe("jdk", { base, env });
    if (!jdk.available) return jdk;
    const java = jdk.environment?.FOUNDATION_NATIVE_TEST_JAVA;
    if (!java) throw Error("JDK probe did not return its Java executable");
    const cache =
      env.FOUNDATION_KOTLIN_MAVEN_CACHE ||
      path.join(os.homedir(), ".gradle/caches/modules-2/files-2.1");
    const jars = kotlinCoordinates.map((coordinate) => {
      const [, artifact, version] = coordinate.split("/");
      const matches = [
        ...fileSystem.globSync(
          coordinate + "/*/" + artifact + "-" + version + ".jar",
          { cwd: cache },
        ),
      ].sort();
      if (!matches.length) throw Error("Missing jar: " + coordinate);
      const file = path.resolve(cache, matches[0]);
      return { path: file, sha256: sha(file) };
    });
    return {
      available: true,
      detail: java + "; " + jars.map((j) => j.path).join(", "),
      input: {
        java,
        jars,
        stdlib: jars[1].path,
        annotations: jars[6].path,
        json: jars[7].path,
      },
    };
  } catch (error) {
    return { available: false, detail: type + ": " + error.message };
  }
}

export function parseArguments(args) {
  const options = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--list" && options.list === undefined) options.list = true;
    else if (
      arg === "--suite" &&
      args[i + 1] &&
      !args[i + 1].startsWith("--")
    ) {
      options.suites ??= [];
      const file = args[++i];
      if (options.suites.includes(file))
        throw Error("Duplicate native suite selection");
      options.suites.push(file);
    } else if (
      ["--platform", "--report"].includes(arg) &&
      options[arg.slice(2)] === undefined &&
      args[i + 1] &&
      !args[i + 1].startsWith("--")
    )
      options[arg.slice(2)] = args[++i];
    else
      throw Error(
        "Usage: delivery:native [--platform ios|android|harmony] [--suite registered-file ...] [--list] [--report path]",
      );
  }
  if (options.platform && !platforms.includes(options.platform))
    throw Error("Invalid platform");
  return options;
}
export async function runNativeSuites({
  manifest,
  base = root,
  platform,
  suites,
  list = false,
  report,
  env = process.env,
  probe = probeRequirement,
  spawn = spawnSync,
  log = console.log,
  fileSystem = fs,
} = {}) {
  const fs = fileSystem;
  manifest ??= JSON.parse(
    fs.readFileSync(
      path.join(base, "tools/delivery/native-suites.json"),
      "utf8",
    ),
  );
  validateManifest(manifest, base, fs);
  if (
    suites !== undefined &&
    (!Array.isArray(suites) ||
      !suites.length ||
      new Set(suites).size !== suites.length ||
      suites.some(
        (file) => !manifest.suites.some((suite) => suite.file === file),
      ))
  )
    throw Error("Unknown or duplicate native suite selection");
  if (platform && !platforms.includes(platform))
    throw Error("Invalid platform");
  const target = path.resolve(
    base,
    report ||
      "artifacts/native-suites/" +
        new Date().toISOString().replaceAll(":", "-") +
        "-" +
        randomUUID() +
        "/report.json",
  );
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const fd = fs.openSync(target, "wx", 0o600);
  const results = [],
    cache = new Map();
  let execution = 0;
  const gates = manifest.suites.flatMap((s) =>
    s.runs.flatMap((r) => Object.keys(r.environment)),
  );
  try {
    for (const suite of manifest.suites)
      for (const run of suite.runs) {
        if (suites && !suites.includes(suite.file)) continue;
        if (platform && !run.platforms.includes(platform)) continue;
        const prerequisites = [];
        const derived = {};
        const prefix = String(++execution).padStart(3, "0") + "-";
        for (const name of run.requirements) {
          const key = name.split(":")[1];
          const type = key && run.derivedInputs?.[key];
          if (type && env[key] === undefined) {
            const found = await probeDerivedInput(type, {
              base,
              env,
              probe,
              fileSystem: fs,
            });
            const { input, ...status } = found;
            prerequisites.push({ name, ...status });
            if (found.available) derived[key] = input;
          } else {
            if (!cache.has(name))
              cache.set(name, await probe(name, { base, env }));
            prerequisites.push({ name, ...cache.get(name) });
          }
        }
        const missing = prerequisites.filter((p) => !p.available);
        const row = {
          file: suite.file,
          kind: suite.kind,
          platforms: run.platforms,
          environment: run.environment,
          testNamePattern: run.testNamePattern,
          prerequisites,
          status: missing.length ? "not-run" : list ? "ready" : "pending",
        };
        log(
          `${row.status}: ${suite.file} [${run.platforms.join(",")}] ${Object.entries(
            run.environment,
          )
            .map(([key, value]) => `${key}=${value}`)
            .join(
              " ",
            )} ${prerequisites.map((p) => `${p.available ? "OK" : "MISSING"} ${p.name}: ${p.detail}`).join("; ")}`,
        );
        if (!missing.length && !list) {
          const childEnv = { ...env };
          for (const key of [
            ...gates,
            ...manifest.suites.flatMap((s) => s.clearEnvironment || []),
          ])
            delete childEnv[key];
          for (const p of prerequisites)
            Object.assign(childEnv, p.environment || {});
          Object.assign(childEnv, run.environment);
          const inputs = Object.entries(derived).map(([key, value]) => ({
            key,
            file: path.join(path.dirname(target), prefix + key + ".json"),
            content: JSON.stringify(value, null, 2) + "\n",
          }));
          const directories = (run.workDirectories || []).map((key) => ({
            key,
            file: path.resolve(
              base,
              env[key] ?? path.join(path.dirname(target), prefix + key),
            ),
          }));
          // Check the whole output set before creating anything; wx and non-recursive
          // mkdir still protect against races. Never reuse an existing work directory.
          for (const { file } of [...inputs, ...directories])
            if (fs.existsSync(file))
              throw Error("Derived input/work path already exists: " + file);
          for (const { key, file, content } of inputs) {
            fs.writeFileSync(file, content, { flag: "wx", mode: 0o600 });
            childEnv[key] = file;
          }
          for (const { key, file } of directories) {
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.mkdirSync(file, { mode: 0o700 });
            childEnv[key] = file;
          }
          // Explicit manifests retain precedence, including when another suite's
          // output sanitization list contains the same variable.
          for (const key of Object.keys(run.derivedInputs || {}))
            if (env[key] !== undefined) childEnv[key] = env[key];
          row.derivedInputs = Object.fromEntries(
            inputs.map(({ key, file }) => [key, file]),
          );
          row.workDirectories = Object.fromEntries(
            directories.map(({ key, file }) => [key, file]),
          );
          const args = [
            "--test",
            "--test-reporter=tap",
            ...(run.testNamePattern
              ? ["--test-name-pattern=" + run.testNamePattern]
              : []),
            suite.file,
          ];
          const result = await spawn(process.execPath, args, {
            cwd: base,
            env: childEnv,
            encoding: "utf8",
            timeout: 900000,
            maxBuffer: 16 * 1024 * 1024,
          });
          const output = (result.stdout || "") + (result.stderr || "");
          const counts = Object.fromEntries(
            ["tests", "pass", "fail", "skipped"].map((k) => [
              k,
              Number(
                output.match(new RegExp("^# " + k + " (\\d+)$", "m"))?.[1] || 0,
              ),
            ]),
          );
          row.counts = counts;
          row.status =
            result.error || result.status !== 0 || counts.fail || !counts.tests
              ? "fail"
              : counts.skipped === counts.tests
                ? "all-skipped"
                : "pass";
          row.exit = result.status;
          row.error = result.error?.code;
          row.output = output;
          log(
            `${row.status}: ${suite.file} tests=${counts.tests} pass=${counts.pass} skipped=${counts.skipped} fail=${counts.fail}`,
          );
        }
        results.push(row);
      }
    const summary = {
      files: new Set(results.map((r) => r.file)).size,
      runs: results.length,
      pass: 0,
      fail: 0,
      "not-run": 0,
      "all-skipped": 0,
      ready: 0,
    };
    for (const r of results) summary[r.status]++;
    const result = {
      schemaVersion: 1,
      list,
      platform: platform || "all",
      ...(suites ? { selectedSuites: [...suites] } : {}),
      summary,
      results,
      exitCode: summary.fail ? 1 : 0,
    };
    fs.writeFileSync(fd, JSON.stringify(result, null, 2) + "\n");
    log("Native suites " + JSON.stringify(summary));
    if (summary["not-run"])
      log(
        "ATTENTION: not-run suites were NOT verified; inspect missing prerequisites in " +
          target,
      );
    if (summary["all-skipped"])
      log(
        "ATTENTION: all-skipped suites executed no assertions; verify gates and prerequisites.",
      );
    return result;
  } finally {
    fs.closeSync(fd);
  }
}
if (directInvocation(import.meta.url)) {
  try {
    process.exitCode = (
      await runNativeSuites(parseArguments(process.argv.slice(2)))
    ).exitCode;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
