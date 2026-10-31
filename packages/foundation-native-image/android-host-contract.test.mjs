import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";

const root = path.resolve(import.meta.dirname, "../..");
function firstJar(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isFile() && file.endsWith(".jar")) return file;
    if (entry.isDirectory()) {
      const found = firstJar(file);
      if (found) return found;
    }
  }
}
function run(command, args) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    timeout: 120000,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout;
}
test("actual Android image providers fail closed, remain read-only, and default to HTTPS", () => {
  const work = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-image-contract-"),
  );
  try {
    const cache = path.join(os.homedir(), ".gradle/caches/modules-2/files-2.1");
    const coordinates = [
      "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
      "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
      "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
      "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
      "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
      "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
      "org.jetbrains/annotations/13.0",
    ];
    const jars = coordinates.map((value) => firstJar(path.join(cache, value)));
    const http = firstJar(
      path.join(cache, "com.squareup.okhttp3/okhttp/4.9.2"),
    );
    const okio = firstJar(path.join(cache, "com.squareup.okio/okio/2.9.0"));
    const java =
      process.env.FOUNDATION_NATIVE_TEST_JAVA ??
      (process.env.JAVA_HOME
        ? path.join(process.env.JAVA_HOME, "bin/java")
        : "java");
    const write = (name, text) => {
      const file = path.join(work, name);
      fs.writeFileSync(file, text);
      return file;
    };
    const context = write(
      "Context.kt",
      `package android.content
import java.io.File
class Context(val noBackupFilesDir:File)
`,
    );
    const system = write(
      "Os.kt",
      `package android.system
import java.io.*
import java.nio.file.*
class ErrnoException(val errno:Int):Exception()
class StructStat(val st_mode:Int)
object OsConstants {const val ENOENT=2;const val O_RDONLY=1;const val O_NOFOLLOW=2;const val O_NONBLOCK=4;fun S_ISLNK(v:Int)=v==10;fun S_ISREG(v:Int)=v==1}
object Os {
 fun lstat(path:String):StructStat {val p=File(path).toPath();if(!Files.exists(p,LinkOption.NOFOLLOW_LINKS))throw ErrnoException(2);return StructStat(if(Files.isSymbolicLink(p))10 else if(Files.isDirectory(p))2 else 1)}
 fun rename(a:String,b:String){Files.move(File(a).toPath(),File(b).toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING)}
 fun open(path:String,flags:Int,mode:Int):FileDescriptor=throw UnsupportedOperationException("not used in provider test")
 fun fstat(fd:FileDescriptor):StructStat=throw UnsupportedOperationException("not used in provider test")
 fun close(fd:FileDescriptor)=Unit
}
`,
    );
    const runner = write(
      "Contract.kt",
      `package org.foundation.image
import android.content.Context
import java.io.File
import java.nio.file.Files
import okhttp3.HttpUrl.Companion.toHttpUrl
fun main(args:Array<String>){
 val base=File(args[0]);base.mkdirs();val context=Context(base)
 fun reject(work:()->Unit){var failed=false;try{work()}catch(_:Exception){failed=true};check(failed)}
 val config=ImageHostConfiguration();check(config.installationProvider==null)
 check(!config.transportPolicy.allows("http://127.0.0.1/x".toHttpUrl()));check(config.transportPolicy.allows("https://example.com/x".toHttpUrl()))
 reject{verifiedInstallation(context,null)}
 reject{verifiedInstallation(context,InstallationProvider{throw IllegalStateException("missing material")})}
 for(value in listOf("", "not-an-installation", "Z".repeat(36)))reject{verifiedInstallation(context,InstallationProvider{value})}
 check(base.listFiles()!!.isEmpty())
 val file=File(base,"foundation-session-v2/installation.id")
 reject{ExistingSessionInstallationProvider.readExisting(context)};check(!file.exists())
 file.parentFile.mkdirs();file.writeText("X".repeat(36));val malformed=file.readBytes();reject{ExistingSessionInstallationProvider.readExisting(context)};check(file.readBytes().contentEquals(malformed))
 val identity="12345678-1234-1234-1234-123456789abc";file.writeText(identity);check(verifiedInstallation(context,ExistingSessionInstallationProvider)==identity);check(file.readText()==identity)
 val target=File(base,"owned-material");target.writeText(identity);file.delete();Files.createSymbolicLink(file.toPath(),target.toPath());reject{ExistingSessionInstallationProvider.readExisting(context)};check(Files.isSymbolicLink(file.toPath()));file.delete()
 file.parentFile.delete();val directory=File(base,"owned-directory");directory.mkdirs();File(directory,"installation.id").writeText(identity);Files.createSymbolicLink(file.parentFile.toPath(),directory.toPath());reject{ExistingSessionInstallationProvider.readExisting(context)};check(Files.isSymbolicLink(file.parentFile.toPath()))
 println("provider null/throw/invalid/missing/corrupt/symlink rejected; valid existing material unchanged; HTTPS default")
}
`,
    );
    const image = path.join(
      root,
      "packages/foundation-native-image/android/src/main/java/org/foundation/image",
    );
    const storage = path.join(
      root,
      "packages/foundation-native-storage/android/src/main/java/org/foundation/storage",
    );
    const json = firstJar(path.join(cache, "org.json/json/20180813"));
    const cp = [jars[1], jars.at(-1), http, okio, json].join(":");
    const classes = path.join(work, "classes");
    run(java, [
      "-cp",
      jars.join(":"),
      "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
      "-no-stdlib",
      "-no-reflect",
      "-classpath",
      cp,
      "-d",
      classes,
      context,
      system,
      path.join(storage, "FoundationCommitAndroidFiles.kt"),
      path.join(storage, "ResourceSessionAuthorityV3.kt"),
      path.join(storage, "FoundationResourceJsonV3.kt"),
      ...[
        "InstallationProvider.kt",
        "ExistingSessionInstallationProvider.kt",
        "ImageHostConfiguration.kt",
      ].map((name) => path.join(image, name)),
      runner,
    ]);
    const output = run(java, [
      "-cp",
      classes + ":" + cp,
      "org.foundation.image.ContractKt",
      path.join(work, "data"),
    ]);
    assert.match(output, /HTTPS default/);
    const source = fs.readFileSync(
      path.join(image, "FoundationImageModule.kt"),
      "utf8",
    );
    assert.match(
      source,
      /if \(isPrivate && leaseV3 == null\)\s+verifiedInstallation\(context, configuration.installationProvider\)/,
    );
    assert.match(
      source,
      /current\.configuration\.installationProvider === configuration\.installationProvider\s*&&\s*current\.configuration\.transportPolicy === configuration\.transportPolicy\s*&&\s*current\.configuration\.sessionAuthorityV3 === configuration\.sessionAuthorityV3/,
    );
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});
