/** Differential acceptance test of actual hot predicates against their original
 * full-match regex languages, including every UTF-16 code unit. No device claim. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { android } from "./mobile-source-locations.mjs";

const enabled = process.env.FOUNDATION_NATIVE_PAYLOAD_TESTS === "1";
function jar(directory) {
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
  "actual Kotlin ASCII validators preserve original regex languages over UTF16 and boundaries",
  { skip: !enabled },
  () => {
    const work = fs.mkdtempSync(
      path.join(os.tmpdir(), "foundation-ascii-differential-"),
    );
    try {
      const cache =
        process.env.FOUNDATION_KOTLIN_MAVEN_CACHE ??
        path.join(os.homedir(), ".gradle/caches/modules-2/files-2.1");
      const jars = [
        "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
        "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
        "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
        "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
        "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
        "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
        "org.jetbrains/annotations/13.0",
      ].map((p) => jar(path.join(cache, p)));
      const json = jar(path.join(cache, "org.json/json/20180813"));
      assert.ok(jars.every(Boolean) && json);
      const cp = [path.join(work, "classes"), jars[1], jars.at(-1), json].join(
        path.delimiter,
      );
      const java =
        process.env.FOUNDATION_NATIVE_TEST_JAVA ??
        "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home/bin/java";
      const runner = path.join(work, "AsciiDifferential.kt");
      fs.writeFileSync(
        runner,
        String.raw`package org.foundation.session
import java.util.Random
fun main() {
  val target = FoundationSessionPayloadCodecV3
  val identifier = target.javaClass.getDeclaredMethod("asciiIdentifier", String::class.java, java.lang.Boolean.TYPE).apply { isAccessible = true }
  val digest = target.javaClass.getDeclaredMethod("asciiDigest", String::class.java).apply { isAccessible = true }
  val oldId = Regex("[A-Za-z0-9][A-Za-z0-9:._-]{0,255}")
  val oldSegment = Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,255}")
  val oldDigest = Regex("[a-f0-9]{64}")
  var comparisons = 0
  fun compare(value: String) {
    check(identifier.invoke(target, value, true) == oldId.matches(value)) { "id mismatch" }
    check(identifier.invoke(target, value, false) == oldSegment.matches(value)) { "segment mismatch" }
    check(digest.invoke(target, value) == oldDigest.matches(value)) { "digest mismatch" }
    comparisons += 3
  }
  // Every UTF16 unit, including lone high/low surrogates and all Unicode digits.
  for (n in 0..65535) {
    val c = n.toChar()
    compare(c.toString()); compare("A" + c + "a")
    compare(c + "a".repeat(63)); compare("a".repeat(63) + c)
    compare("A" + "a".repeat(254) + c)
  }
  for (n in listOf(0, 1, 2, 63, 64, 65, 255, 256, 257, 1024)) {
    for (c in listOf('a', 'A', '0', ':', '.', '_', '-', '\n', '\r', '\u0000')) compare(c.toString().repeat(n))
  }
  val random = Random(0x464f554e44415449L)
  repeat(10000) {
    val value = CharArray(random.nextInt(300)) {
      if (random.nextBoolean()) "aA0:._-"[random.nextInt(7)] else random.nextInt(65536).toChar()
    }
    compare(String(value))
  }
  print("differential-comparisons=" + comparisons)
}
`,
      );
      const run = (args) => {
        const result = spawnSync(java, args, {
          encoding: "utf8",
          timeout: 120000,
        });
        assert.equal(
          result.status,
          0,
          result.stderr || result.stdout || String(result.error),
        );
        return result.stdout;
      };
      run([
        "-cp",
        jars.join(path.delimiter),
        "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
        "-no-stdlib",
        "-no-reflect",
        "-jvm-target",
        "17",
        "-classpath",
        cp,
        "-d",
        path.join(work, "classes"),
        path.join(android, "FoundationSessionPayloadCodecV3.kt"),
        path.join(android, "FoundationSessionLifecyclePolicyV3.kt"),
        runner,
      ]);
      const output = run([
        "-Xmx256m",
        "-cp",
        cp,
        "org.foundation.session.AsciiDifferentialKt",
      ]);
      assert.match(output, /^differential-comparisons=1013340$/);
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);
