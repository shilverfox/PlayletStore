/** Actual production method + actual trusted-base helper in an explicit host
 * Context/Os metadata model. This is not whole Store or Android device evidence;
 * the isolated App UID Gradle probe supplies that separate check. */
import test from "node:test";
import assert from "node:assert/strict";
import {
  readFileSync,
  writeFileSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  lstatSync,
  chmodSync,
} from "node:fs";
import { tmpdir, homedir } from "node:os";
import path from "node:path";
import { spawnSync } from "../../../packages/foundation-native-session/tests/native-port-process.mjs";
import { createHash } from "node:crypto";

const root = path.resolve(import.meta.dirname, "../../..");
const native = path.join(
  root,
  "packages/foundation-native-session/android/src/main/java/org/foundation/session",
);
const enabled = process.env.FOUNDATION_ANDROID_EXISTING_ROOT_TESTS === "1";
const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
function jar(p) {
  for (const e of readdirSync(p, { withFileTypes: true })) {
    const at = path.join(p, e.name);
    if (e.isFile() && at.endsWith(".jar")) return at;
    if (e.isDirectory()) {
      const v = jar(at);
      if (v) return v;
    }
  }
}
test(
  "actual existing-root method: Context alias and 12 failclosed metadata cases (host model)",
  { skip: !enabled },
  () => {
    const inputs = [
      "FoundationSessionPackage.kt",
      "FoundationSessionCandidateKeyProviderV1.kt",
    ].map((n) => path.join(native, n));
    const before = inputs.map(sha);
    const work = mkdtempSync(path.join(tmpdir(), "candidate-existing-root-"));
    try {
      const store = readFileSync(inputs[0], "utf8");
      const start = store.indexOf(
        "  fun candidateEnrollmentRootExisting(): File {",
      );
      const end = store.indexOf(
        "  fun candidateEnrollmentInstallationExisting",
        start,
      );
      assert.ok(start > 0 && end > start);
      const method = store.slice(start, end);
      assert.ok(!method.includes("return root") && !method.includes("mkdir"));
      const helperSource = readFileSync(inputs[1], "utf8");
      const helper = helperSource.slice(
        helperSource.indexOf(
          "internal class FoundationCandidateTrustedOsBaseV1(context: Context)",
        ),
      );
      const context = path.join(work, "Context.kt"),
        os = path.join(work, "Os.kt"),
        runner = path.join(work, "Runner.kt");
      writeFileSync(
        context,
        `package android.content\nimport java.io.File\nclass Context(val noBackupFilesDir:File){val applicationContext get()=this}\n`,
      );
      writeFileSync(
        os,
        `package android.system
import java.nio.file.*
class ErrnoException(val errno:Int):Exception()
data class StructStat(val st_dev:Long,val st_ino:Long,val st_uid:Int,val st_gid:Int,val st_mode:Int)
object OsConstants {const val ENOENT=2;fun S_ISDIR(m:Int)=(m and 61440)==16384;fun S_ISLNK(m:Int)=(m and 61440)==40960}
object Os {
 var wrongUidPath:String?=null
 private val actualUid=(Files.getAttribute(Path.of(System.getProperty("java.io.tmpdir")),"unix:uid")as Number).toInt()
 private val actualGid=(Files.getAttribute(Path.of(System.getProperty("java.io.tmpdir")),"unix:gid")as Number).toInt()
 fun getuid()=actualUid;fun getgid()=actualGid
 fun lstat(s:String):StructStat {val p=Path.of(s);try{val a=Files.readAttributes(p,"unix:dev,ino,uid,gid,mode",LinkOption.NOFOLLOW_LINKS);return StructStat((a["dev"]as Number).toLong(),(a["ino"]as Number).toLong(),if(s==wrongUidPath)actualUid+1 else (a["uid"]as Number).toInt(),(a["gid"]as Number).toInt(),(a["mode"]as Number).toInt())}catch(_:NoSuchFileException){throw ErrnoException(2)}}
}
`,
      );
      writeFileSync(
        runner,
        `package org.foundation.session
import android.content.Context
import android.system.Os
import java.io.File
import java.nio.file.*
import java.nio.file.attribute.PosixFilePermissions
${helper}
private fun mode(f:File,s:String){Files.setPosixFilePermissions(f.toPath(),PosixFilePermissions.fromString(s))}
private class Subject(private val context:Context) {
 var key=true;var checks=0;var oldGetterCalls=0;var duringMaterial:(()->Unit)?=null
 private val root:File get(){oldGetterCalls++;return File(context.noBackupFilesDir,"foundation-session-v2").also{it.mkdirs()}}
 private fun requireExistingV3Material(){checks++;check(File(context.noBackupFilesDir,"foundation-session-v2/installation.id").isFile&&key);duringMaterial?.invoke()}
${method}
 fun oldRootExisting():File {requireExistingV3Material();return root}
}
private class Fixture(val at:File) {
 val data=File(at,"data").apply{mkdir()};val alias=File(at,"user0").also{Files.createSymbolicLink(it.toPath(),data.toPath())}
 val canonicalBase=File(data,"pkg/no_backup").apply{mkdirs();mode(this,"rwxrwx--x")}
 val root=File(canonicalBase,"foundation-session-v2").apply{mkdir();mode(this,"rwx------")}
 val marker=File(root,"installation.id").apply{writeText("synthetic");mode(this,"rw-------")}
 val context=Context(File(alias,"pkg/no_backup"));val subject=Subject(context)
}
private fun rejected(work:()->Unit){var yes=false;try{work()}catch(_:Exception){yes=true};check(yes)}
fun main(args:Array<String>){val base=File(args[0]);var n=0
 fun checkCase(name:String,work:(Fixture)->Unit){val f=Fixture(File(base,"case-"+(n++)).apply{mkdir()});try{work(f);println("PASS "+name)}finally{Os.wrongUidPath=null}}
 checkCase("Context system alias resolves exact existing canonical child"){f->check(f.subject.candidateEnrollmentRootExisting()==f.root.canonicalFile&&f.subject.oldGetterCalls==0)}
 checkCase("old source returns lexical path rejected by strict downstream canonical equality"){f->val old=f.subject.oldRootExisting();check(old.absoluteFile!=old.canonicalFile&&f.subject.oldGetterCalls==1)}
 checkCase("missing root never mkdir or material check"){f->f.marker.delete();f.root.delete();rejected{f.subject.candidateEnrollmentRootExisting()};check(!f.root.exists()&&f.subject.oldGetterCalls==0&&f.subject.checks==0)}
 checkCase("private root symlink rejected"){f->f.marker.delete();f.root.delete();Files.createSymbolicLink(f.root.toPath(),f.data.toPath());rejected{f.subject.candidateEnrollmentRootExisting()};check(f.subject.checks==0)}
 checkCase("private root 0771 rejected"){f->mode(f.root,"rwxrwx--x");rejected{f.subject.candidateEnrollmentRootExisting()};check(f.subject.checks==0)}
 checkCase("private root special mode rejected"){f->Files.setAttribute(f.root.toPath(),"unix:mode",1976);rejected{f.subject.candidateEnrollmentRootExisting()};check(f.subject.checks==0)}
 checkCase("wrong root owner rejected via explicit metadata model"){f->Os.wrongUidPath=f.root.canonicalPath;rejected{f.subject.candidateEnrollmentRootExisting()};check(f.subject.checks==0)}
 checkCase("missing marker stays absent load-only"){f->f.marker.delete();rejected{f.subject.candidateEnrollmentRootExisting()};check(!f.marker.exists()&&f.subject.oldGetterCalls==0)}
 checkCase("missing key remains missing load-only"){f->f.subject.key=false;rejected{f.subject.candidateEnrollmentRootExisting()};check(!f.subject.key&&f.subject.oldGetterCalls==0)}
 checkCase("same name child replacement rejected"){f->f.subject.duringMaterial={Files.move(f.root.toPath(),File(f.canonicalBase,"old-child").toPath());f.root.mkdir();mode(f.root,"rwx------")};rejected{f.subject.candidateEnrollmentRootExisting()}}
 checkCase("mode change during existing check rejected"){f->f.subject.duringMaterial={mode(f.root,"rwxrwxrwx")};rejected{f.subject.candidateEnrollmentRootExisting()}}
 checkCase("base replacement during existing check rejected"){f->f.subject.duringMaterial={Files.move(f.canonicalBase.toPath(),File(f.canonicalBase.parentFile,"old-base").toPath());f.canonicalBase.mkdir();mode(f.canonicalBase,"rwxrwx--x")};rejected{f.subject.candidateEnrollmentRootExisting()}}
 check(n==12);println("CASES="+n)
}
`,
      );
      const cache = path.join(homedir(), ".gradle/caches/modules-2/files-2.1");
      const jars = [
        "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
        "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
        "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
        "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
        "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
        "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
        "org.jetbrains/annotations/13.0",
      ].map((p) => jar(path.join(cache, p)));
      const java =
        "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home/bin/java";
      const compile = spawnSync(
        java,
        [
          "-cp",
          jars.join(path.delimiter),
          "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
          "-no-stdlib",
          "-no-reflect",
          "-classpath",
          [jars[1], jars.at(-1)].join(path.delimiter),
          "-d",
          path.join(work, "classes"),
          context,
          os,
          runner,
        ],
        { encoding: "utf8", timeout: 120000 },
      );
      assert.equal(compile.status, 0, compile.stderr);
      const run = spawnSync(
        java,
        [
          "-cp",
          [path.join(work, "classes"), jars[1]].join(path.delimiter),
          "org.foundation.session.RunnerKt",
          work,
        ],
        { encoding: "utf8", timeout: 30000 },
      );
      assert.equal(run.status, 0, run.stdout + run.stderr);
      assert.equal((run.stdout.match(/^PASS /gm) || []).length, 12);
      assert.match(run.stdout, /CASES=12/);
      console.log(run.stdout.trim());
    } finally {
      assert.deepEqual(inputs.map(sha), before);
      const restore = (p) => {
        if (lstatSync(p).isDirectory() && !lstatSync(p).isSymbolicLink()) {
          chmodSync(p, 0o700);
          for (const n of readdirSync(p)) restore(path.join(p, n));
        }
      };
      restore(work);
      rmSync(work, { recursive: true, force: true });
    }
  },
);
