import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const enabled = process.env.FOUNDATION_NATIVE_BOOT_PORTS === "1";
const library = path.resolve(import.meta.dirname, "..");
let work, kotlin;
function run(command, args) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    timeout: 120000,
    maxBuffer: 4e6,
  });
  assert.equal(
    result.status,
    0,
    result.stdout + result.stderr + String(result.error ?? ""),
  );
  return result.stdout;
}
function jar(directory) {
  for (const file of fs.readdirSync(directory, { withFileTypes: true })) {
    const p = path.join(directory, file.name);
    if (file.isFile() && p.endsWith(".jar")) return p;
    if (file.isDirectory()) {
      const value = jar(p);
      if (value) return value;
    }
  }
}
function ownedWork() {
  return (work ??= fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-boot-config-ports-"),
  ));
}
function prepareKotlin() {
  if (kotlin) return kotlin;
  const directory = ownedWork();
  const cache = path.join(os.homedir(), ".gradle/caches/modules-2/files-2.1");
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
  const javaHome =
    process.env.FOUNDATION_NATIVE_TEST_JDK ??
    process.env.JAVA_HOME ??
    run("/usr/libexec/java_home", ["-v", "17"]).trim();
  const java = path.join(javaHome, "bin/java");
  const classes = path.join(directory, "kotlin-classes");
  const classpath = [classes, compiler[1], compiler.at(-1)].join(
    path.delimiter,
  );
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
    path.join(
      library,
      "android/src/main/java/org/foundation/boot/BootHostConfiguration.kt",
    ),
    ...fs
      .readdirSync(path.join(import.meta.dirname, "android-ports"))
      .map((f) => path.join(import.meta.dirname, "android-ports", f)),
  ]);
  return (kotlin = { java, classpath });
}
after(() => {
  if (work) fs.rmSync(work, { recursive: true, force: true });
});
for (const scenario of [
  "missing-preflight",
  "missing-binary",
  "missing-snapshot",
  "same-object-and-original-host-callbacks",
  "concurrent-replacement-does-not-change-inflight-policy",
]) {
  test(
    "actual Kotlin native configuration / platform type ports: " + scenario,
    { skip: !enabled },
    () => {
      const { java, classpath } = prepareKotlin();
      assert.match(
        run(java, [
          "-cp",
          classpath,
          "org.foundation.boot.ContractKt",
          scenario,
        ]),
        /^PASS /,
      );
    },
  );
}

test(
  "actual Foundation native configuration preserves immutable synchronous preflight",
  { skip: !enabled || process.platform !== "darwin" },
  () => {
    const source = fs.readFileSync(
      path.join(library, "ios/FoundationBoot.mm"),
      "utf8",
    );
    const start = source.indexOf("static void BootRequire(BOOL condition)");
    const end = source.indexOf("static NSString *BootRoot(void)", start);
    assert.ok(start >= 0 && end > start);
    const native = source.slice(start, end);
    const configureStart = source.indexOf(
        "+ (void)configureReleaseFailureJournal:",
      ),
      configureEnd = source.indexOf("+ (id)withSessionGate:", configureStart);
    assert(configureStart >= 0 && configureEnd > configureStart);
    const failureConfiguration = source.slice(configureStart, configureEnd);
    const file = path.join(ownedWork(), "configuration.mm");
    fs.writeFileSync(
      file,
      '#import <Foundation/Foundation.h>\n#import "FoundationBootConfiguration.h"\nstatic BOOL BootFailureJournalConfigured, BootFailureJournalEnabled;\nstatic void BootRequire(BOOL condition);\n@interface FoundationBootLedger:NSObject\n+ (void)configureReleaseFailureJournal:(BOOL)enabled;\n@end\n@implementation FoundationBootLedger\n' +
        failureConfiguration +
        "\n@end\n" +
        native +
        String.raw`
static void Assert(BOOL value){if(!value)abort();}
static BOOL Rejects(void (^work)(void)){@try{work();return NO;}@catch(NSException *error){return [error.name isEqual:@"FoundationBoot"];}}
int main(int argc,char **argv){@autoreleasepool{
 NSString *mode=@(argv[1]);__block int calls=0;FoundationNativeBootPreflight policy=^{calls++;};
 if([mode isEqual:@"missing"]){Assert(Rejects(^{BootPreflightCheck();}));Assert(Rejects(^{FoundationConfigureNativeBootPreflight(policy);}));Assert(calls==0);}
 else {FoundationConfigureNativeBootPreflight(policy);FoundationConfigureNativeBootPreflight(policy);Assert(Rejects(^{FoundationConfigureNativeBootPreflight(^{abort();});}));BootPreflightCheck();BootPreflightCheck();BootPreflightCheck();Assert(calls==3);FoundationConfigureNativeBootPreflight(policy);}
 puts("PASS actual Foundation native configuration");return 0;
}}
`,
    );
    const executable = path.join(ownedWork(), "foundation-configuration");
    run("xcrun", [
      "clang++",
      "-std=c++20",
      "-fblocks",
      "-fobjc-arc",
      "-framework",
      "Foundation",
      "-I",
      path.join(library, "ios"),
      file,
      "-o",
      executable,
    ]);
    for (const scenario of ["missing", "configured"])
      assert.match(run(executable, [scenario]), /^PASS actual Foundation/);
  },
);
