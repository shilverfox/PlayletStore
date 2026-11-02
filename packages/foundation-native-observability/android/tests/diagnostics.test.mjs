/** Opt-in host compiler/logic regression. This does not claim OS crash capture. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createNativeDiagnosticsTransport } from "../../../foundation-observability/src/native-diagnostics.ts";
import { validateDiagnostic } from "../../../foundation-observability/src/diagnostics.ts";
const enabled = process.env.FOUNDATION_ANDROID_DIAGNOSTICS_TESTS === "1";
const root = path.resolve(import.meta.dirname, "../../../..");
function find(directory, extension = ".jar") {
  if (!fs.existsSync(directory)) return undefined;
  for (const e of fs.readdirSync(directory, { withFileTypes: true })) {
    const p = path.join(directory, e.name);
    if (e.isFile() && p.endsWith(extension)) return p;
    if (e.isDirectory()) {
      const value = find(p, extension);
      if (value) return value;
    }
  }
}
function run(bin, args, options = {}) {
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
  "Android actual library compile and queue/collectors/protobuf/shared adapter contracts",
  { skip: !enabled },
  async () => {
    const work = fs.mkdtempSync(
      path.join(os.tmpdir(), "foundation-android-diagnostics-"),
    );
    try {
      const cache = path.join(
        os.homedir(),
        ".gradle/caches/modules-2/files-2.1",
      );
      const compiler = [
        "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
        "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
        "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
        "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
        "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
        "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
        "org.jetbrains/annotations/13.0",
      ].map((p) => find(path.join(cache, p)));
      assert.ok(
        compiler.every(Boolean),
        "shared cached Kotlin compiler required",
      );
      const protobuf =
        process.env.FOUNDATION_PROTOBUF_JAR ??
        path.join(
          os.homedir(),
          ".local/share/foundation/toolchains/protobuf-javalite-4.36.2/protobuf-javalite-4.36.2.jar",
        );
      assert.ok(
        fs.existsSync(protobuf),
        "actual pinned protobuf-javalite4.36.2 jar required",
      );
      const expected =
        "8f4f93d08cb37130ecb0bc69d376d7d27c36ff04ddb1bb27430b06caa9fa062e";
      if (expected)
        assert.equal(
          createHash("sha256").update(fs.readFileSync(protobuf)).digest("hex"),
          expected,
        );
      const java = path.join(
        process.env.FOUNDATION_NATIVE_TEST_JDK ??
          "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home",
        "bin/java",
      );
      const common = [
        compiler[1],
        compiler.at(-1),
        find(path.join(cache, "org.json/json/20180813")),
        protobuf,
      ];
      assert.ok(common.every(Boolean));
      const source = path.resolve(
        import.meta.dirname,
        "../src/main/java/org/foundation/observability",
      );
      const classes = path.join(work, "pure");
      const compile = (cp, out, sources) =>
        run(java, [
          "-cp",
          compiler.join(path.delimiter),
          "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
          "-no-stdlib",
          "-no-reflect",
          "-classpath",
          cp.join(path.delimiter),
          "-d",
          out,
          ...sources,
        ]);
      compile(
        common,
        classes,
        [
          "DiagnosticsModel.kt",
          "DiagnosticCollectors.kt",
          "AndroidTombstone.kt",
        ]
          .map((p) => path.join(source, p))
          .concat(path.join(import.meta.dirname, "DiagnosticsCases.kt")),
      );
      const output = JSON.parse(
        run(java, [
          "-cp",
          [classes, ...common].join(path.delimiter),
          "org.foundation.observability.DiagnosticsCasesKt",
        ]),
      );
      assert.equal(output.cases.length, 11);
      for (const status of output.statuses) {
        const transport = createNativeDiagnosticsTransport({
          binding: { getStatus: async () => JSON.stringify(status) },
          sink: {
            send: async () => {
              throw Error("not-called");
            },
          },
        });
        assert.deepEqual(await transport.getStatus(), status);
      }
      validateDiagnostic(output.nativeDiagnostic);
      const sent = [];
      const transport = createNativeDiagnosticsTransport({
        enabled: true,
        binding: {
          getStatus: async () => JSON.stringify(output.statuses[0]),
          readPending: async () => JSON.stringify(output.pending),
          acknowledge: async (id) => {
            assert.equal(id, "report.1");
            return JSON.stringify(output.ack);
          },
          clear: async () => JSON.stringify(output.clear),
        },
        sink: {
          send: async (batch) => {
            sent.push(batch);
            return { ack: batch.id };
          },
        },
      });
      assert.deepEqual(await transport.drain(), { sent: 1, acknowledged: 1 });
      assert.equal(sent[0].entries[0].buildId, "build.old");
      assert.equal(await transport.clear(), 1);
      const aar = find(
        path.join(cache, "com.facebook.react/react-android/0.84.0"),
        ".aar",
      );
      assert.ok(
        aar,
        "actual cached RN Android artifact required for full bridge compilation",
      );
      run("/usr/bin/unzip", ["-q", aar, "classes.jar", "-d", work]);
      const sdk =
        process.env.ANDROID_HOME ??
        path.join(os.homedir(), "Library/Android/sdk");
      const androidJar = path.join(sdk, "platforms/android-36/android.jar");
      compile(
        [...common, androidJar, path.join(work, "classes.jar")],
        path.join(work, "android"),
        fs
          .readdirSync(source)
          .filter((p) => p.endsWith(".kt"))
          .map((p) => path.join(source, p)),
      );
      console.log(
        JSON.stringify({
          cases: output.cases,
          sharedAdapterStatuses: output.statuses.length,
          actualAndroidSdkCompile: true,
          actualReactAarCompile: true,
          osCaptureClaim: false,
        }),
      );
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);
