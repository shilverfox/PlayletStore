import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = path.resolve(import.meta.dirname, "../../..");
function jar(directory) {
  if (!fs.existsSync(directory)) return undefined;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isFile() && file.endsWith(".jar")) return file;
    if (entry.isDirectory()) {
      const found = jar(file);
      if (found) return found;
    }
  }
}
test(
  "Android production resource JSON bounds output before exponent expansion and rejects cycles",
  {
    skip: process.env.FOUNDATION_NATIVE_STORAGE_ANDROID_TESTS !== "1",
  },
  () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "storage-json-v3-"));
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
      ].map((p) => jar(path.join(cache, p)));
      const json = jar(path.join(cache, "org.json/json/20180813"));
      assert(
        compiler.every(Boolean) && json,
        "Run the Android build once with the locked JDK/Gradle dependency cache",
      );
      const java =
        process.env.FOUNDATION_NATIVE_TEST_JAVA ??
        (process.env.JAVA_HOME
          ? path.join(process.env.JAVA_HOME, "bin/java")
          : "java");
      const runner = path.join(work, "Runner.kt");
      fs.writeFileSync(
        runner,
        String.raw`
import java.math.BigDecimal
import org.json.*
import org.foundation.storage.*
fun rejected(work:()->Unit){var caught=false;try{work()}catch(e:IllegalArgumentException){caught=true};check(caught)}
fun main(){
 val codec=FoundationResourceJsonV3
 check(codec.canonical(codec.parse("{\"z\":1e-7,\"a\":\"/🌟\\u2028\"}".toByteArray()))=="{\"a\":\"/🌟\u2028\",\"z\":0.0000001}")
 check(codec.canonical(BigDecimal("-0e-2147483647"))=="0")
 rejected{codec.canonical(BigDecimal("1e-2147483647"))}
 rejected{codec.parse("1e-2147483647".toByteArray())}
 rejected{codec.bytes(JSONArray().apply{repeat(100000){put(BigDecimal("1e-1024"))}})}
 rejected{codec.bytes(JSONObject().put("a","éé"),10)}
 check(codec.bytes(JSONObject().put("a","éé"),12).size==12)
 rejected{codec.quote("\uD800")}
 rejected{codec.parse("{\"a\":1,\"\\u0061\":2}".toByteArray())}
 val cycle=JSONObject();cycle.put("x",cycle);rejected{codec.bytes(cycle)}
 val array=JSONArray();array.put(array);rejected{codec.bytes(array)}
 rejected{codec.canonical(Double.POSITIVE_INFINITY)}
 rejected{codec.bytes(JSONObject().put("x","\u0000".repeat(200000)))}
 val shared=JSONObject().put("x",1)
 check(codec.canonical(JSONArray().put(shared).put(shared))=="[{\"x\":1},{\"x\":1}]")
 check(codec.canonical(JSONObject().put("\uE000",1).put("\uD800\uDC00",2))=="{\"\uD800\uDC00\":2,\"\uE000\":1}")
 puts()
}
fun puts(){println("actual bounded native JSON writer: PASS")}
`,
      );
      const source = path.join(
        root,
        "packages/foundation-native-storage/android/src/main/java/org/foundation/storage",
      );
      const classes = path.join(work, "classes");
      const compile = spawnSync(
        java,
        [
          "-cp",
          compiler.join(path.delimiter),
          "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
          "-no-stdlib",
          "-no-reflect",
          "-jvm-target",
          "17",
          "-classpath",
          [compiler[1], compiler[6], json].join(path.delimiter),
          "-d",
          classes,
          ...[
            "FoundationResourceJsonV3.kt",
            "ResourceSessionAuthorityV3.kt",
          ].map((p) => path.join(source, p)),
          runner,
        ],
        { encoding: "utf8", timeout: 120000 },
      );
      assert.equal(compile.status, 0, compile.stderr || compile.stdout);
      // A GB-scale numeric expansion must be rejected before allocation, including
      // direct native BigDecimal inputs that did not pass through the JSON reader.
      const run = spawnSync(
        java,
        [
          "-Xmx64m",
          "-cp",
          [classes, compiler[1], json].join(path.delimiter),
          "RunnerKt",
        ],
        { encoding: "utf8", timeout: 15000 },
      );
      assert.equal(run.status, 0, run.stderr || run.stdout);
      assert.match(run.stdout, /actual bounded native JSON writer: PASS/);
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);

test(
  "recoverable Base64 preserves strict legacy acceptance and measures pure codec CPU",
  {
    skip: process.env.FOUNDATION_NATIVE_STORAGE_ANDROID_TESTS !== "1",
  },
  () => {
    const work = fs.mkdtempSync(
      path.join(os.tmpdir(), "storage-recoverable-base64-"),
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
      ].map((p) => jar(path.join(cache, p)));
      const json = jar(path.join(cache, "org.json/json/20180813"));
      assert(
        compiler.every(Boolean) && json,
        "Requires existing locked Kotlin/JDK cache",
      );
      const java =
        process.env.FOUNDATION_NATIVE_TEST_JAVA ??
        "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home/bin/java";
      const source = path.join(
        root,
        "packages/foundation-native-storage/android/src/main/java/org/foundation/storage",
      );
      const fixture = path.join(
        import.meta.dirname,
        "fixtures/recoverable-base64",
      );
      const classes = path.join(work, "classes");
      const cp = [classes, compiler[1], json].join(path.delimiter);
      const compile = spawnSync(
        java,
        [
          "-cp",
          compiler.join(path.delimiter),
          "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
          "-no-stdlib",
          "-no-reflect",
          "-jvm-target",
          "17",
          "-classpath",
          [compiler[1], compiler[6], json].join(path.delimiter),
          "-d",
          classes,
          path.join(source, "FoundationRecoverableCommit.kt"),
          path.join(source, "CommitContracts.kt"),
          path.join(fixture, "LegacyBase64Codec.kt"),
          path.join(fixture, "CodecCases.kt"),
        ],
        { encoding: "utf8", timeout: 120000 },
      );
      assert.equal(compile.status, 0, compile.stderr || compile.stdout);
      const cases = spawnSync(java, ["-Xmx128m", "-cp", cp, "CodecCasesKt"], {
        encoding: "utf8",
        timeout: 120000,
      });
      assert.equal(cases.status, 0, cases.stderr || cases.stdout);
      assert.equal(JSON.parse(cases.stdout.trim()).dirtyInputsEquivalent, true);
      console.log(cases.stdout.trim());
      // Interpreted host JVM is a bounded explanatory measurement, not an ART
      // startup benchmark. CPU includes equal reflection/result-validation costs.
      const bench = spawnSync(
        java,
        ["-Xint", "-Xmx128m", "-cp", cp, "CodecCasesKt", "benchmark"],
        { encoding: "utf8", timeout: 120000 },
      );
      assert.equal(bench.status, 0, bench.stderr || bench.stdout);
      console.log(
        "Host interpreted-JVM only; not Android/whole-recovery performance:\n" +
          bench.stdout.trim(),
      );
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);
