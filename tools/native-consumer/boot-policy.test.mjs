import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const fixture = path.join(import.meta.dirname, "boot-fixture");
const enabled = process.env.FOUNDATION_BOOT_CONSUMER_PORTS === "1";
function run(command, args) {
  const r = spawnSync(command, args, {
    encoding: "utf8",
    timeout: 120000,
    maxBuffer: 4e6,
  });
  assert.equal(r.status, 0, r.stdout + r.stderr + String(r.error ?? ""));
  return r.stdout;
}
function jar(root) {
  for (const e of fs.readdirSync(root, { withFileTypes: true })) {
    const p = path.join(root, e.name);
    if (e.isFile() && p.endsWith(".jar")) return p;
    if (e.isDirectory()) {
      const v = jar(p);
      if (v) return v;
    }
  }
}
test(
  "fresh-only Kotlin policy compiles against actual Android SDK and rejects retained roots/aliases with controlled OS ports",
  { skip: !enabled },
  () => {
    const work = fs.mkdtempSync(
      path.join(os.tmpdir(), "foundation-boot-policy-kotlin-"),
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
      assert.ok(compiler.every(Boolean));
      const java = path.join(
        process.env.JAVA_HOME ??
          run("/usr/libexec/java_home", ["-v", "17"]).trim(),
        "bin/java",
      );
      const classes = path.join(work, "classes");
      const androidJar = path.join(
        process.env.ANDROID_HOME ??
          path.join(os.homedir(), "Library/Android/sdk"),
        "platforms/android-36/android.jar",
      );
      assert.ok(fs.statSync(androidJar).isFile());
      // This must run without ports: hidden or nonexistent Android APIs cannot
      // be legitimized by our behavioral FD/errno model.
      run(java, [
        "-cp",
        compiler.join(path.delimiter),
        "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
        "-no-stdlib",
        "-no-reflect",
        "-classpath",
        [compiler[1], compiler.at(-1), androidJar].join(path.delimiter),
        "-d",
        path.join(work, "actual-sdk-classes"),
        path.join(fixture, "FoundationFreshBootPolicy.kt"),
      ]);
      run(java, [
        "-cp",
        compiler.join(path.delimiter),
        "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
        "-no-stdlib",
        "-no-reflect",
        "-classpath",
        [compiler[1], compiler.at(-1)].join(path.delimiter),
        "-d",
        classes,
        path.join(fixture, "FoundationFreshBootPolicy.kt"),
        ...fs
          .readdirSync(path.join(fixture, "android-ports"))
          .map((n) => path.join(fixture, "android-ports", n)),
      ]);
      assert.match(
        run(java, [
          "-cp",
          [classes, compiler[1], compiler.at(-1)].join(path.delimiter),
          "org.example.nativebootconsumer.ContractKt",
        ]),
        /^PASS actual Kotlin/,
      );
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);
test(
  "fresh-only Foundation host policy uses real no-follow filesystem and strict visible Keychain-row schema",
  { skip: !enabled || process.platform !== "darwin" },
  () => {
    const work = fs.mkdtempSync(
      path.join(os.tmpdir(), "foundation-boot-policy-foundation-"),
    );
    try {
      const source = path.join(work, "policy.mm"),
        exe = path.join(work, "policy");
      fs.writeFileSync(
        source,
        fs.readFileSync(
          path.join(fixture, "FoundationFreshBootPolicy.mm"),
          "utf8",
        ) +
          "\n" +
          fs.readFileSync(path.join(fixture, "ios-policy-harness.mm"), "utf8"),
      );
      run("xcrun", [
        "clang++",
        "-std=c++20",
        "-fobjc-arc",
        "-framework",
        "Foundation",
        "-framework",
        "Security",
        "-I",
        fixture,
        source,
        "-o",
        exe,
      ]);
      assert.match(run(exe, []), /^PASS actual Foundation/);
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);
