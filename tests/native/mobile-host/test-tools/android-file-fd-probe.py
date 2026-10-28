"""Compile actual Android file adapters and byte-extracted image lock for ART.

No APK/install/Keystore calls. Device run uses one new shell-owned UUID directory.
An optional archived source root is a historical control, never production input.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess
import uuid
import zipfile

ROOT = Path(__file__).resolve().parents[4]
NATIVE = Path("apps/mobile/android/app/src/main/java/com/boilerplate")
SOURCE_DIRECTORIES = {
    "FoundationCommitAndroidFiles.kt": Path("packages/foundation-native-storage/android/src/main/java/org/foundation/storage"),
    "FoundationNetworkLegacyFiles.kt": Path("packages/foundation-native-session/android/src/main/java/org/foundation/session"),
    "FoundationImageModule.kt": Path("packages/foundation-native-image/android/src/main/java/org/foundation/image"),
}
FILES = ["FoundationCommitAndroidFiles.kt", "FoundationNetworkLegacyFiles.kt", "FoundationImageModule.kt"]


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def save(path, value):
    path.write_text(json.dumps(value, indent=2) + "\n")


def checked(argv, log=None, timeout=90):
    environment = dict(os.environ)
    environment.setdefault("JAVA_HOME", "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home")
    result = subprocess.run([str(arg) for arg in argv], capture_output=True, text=True, timeout=timeout, env=environment)
    if log:
        log.write_text(result.stdout + result.stderr)
    if result.returncode:
        raise RuntimeError(f"{Path(str(argv[0])).name}: {result.returncode}: {result.stderr[:1000]}")
    return result.stdout


RUNNER = r'''package com.boilerplate
__NATIVE_IMPORTS__
import android.content.Context
import android.content.ContextWrapper
import android.os.Build
import android.os.Process
import android.os.SystemClock
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.FileOutputStream
import org.json.JSONObject

private class OwnContext(private val base:File):ContextWrapper(null) {
 override fun getNoBackupFilesDir()=base
 override fun getApplicationContext():Context=this
}
private class ImageLockProbe(private val context:Context) {
 private val root=File(context.noBackupFilesDir,"foundation-image-identities-v2")
 private val depth=ThreadLocal.withInitial {0}
__IMAGE_LOCK__
}
private fun snapshot(root:File):JSONObject {
 val names=File("/proc/self/fd").list()?:error("FD_LIST_UNAVAILABLE")
 var own=0
 for(name in names)try{if(Os.readlink("/proc/self/fd/$name").startsWith(root.path+"/"))own++}catch(_:Exception){}
 return JSONObject().put("total",names.size).put("owned",own)
}
fun main(args:Array<String>) {
 check(Process.myUid()==2000)
 val root=File(args[0]);check(root.isDirectory)
 val input=File(root,"input.bin");input.writeBytes(byteArrayOf(1,2,3))
 val image=ImageLockProbe(OwnContext(root));var serial=0
 fun operation(kind:String){when(kind){
  "read-use"->FoundationCommitAndroidFiles.openRegularRead(input).use{check(it.read()==1)}
  "read-channel"->{val s=FoundationCommitAndroidFiles.openRegularRead(input);s.channel.close();s.close();s.close()}
  "read-throw"->{try{FoundationCommitAndroidFiles.openRegularRead(input).use{check(it.read()==1);throw IllegalStateException("EXPECTED")}}catch(e:IllegalStateException){check(e.message=="EXPECTED")}}
  "write"->{val out=File(root,"output-${++serial}.bin");FoundationNetworkLegacyFiles.writeExclusiveSynced(out,byteArrayOf(4,5));check(out.readBytes().contentEquals(byteArrayOf(4,5)));check(out.delete())}
  "image-success"->image.exclusive{image.exclusive{check(true)}}
  "image-throw"->{try{image.exclusive{throw IllegalStateException("EXPECTED")}}catch(e:IllegalStateException){check(e.message=="EXPECTED")}}
  "read-directory"->{var rejected=false;try{FoundationCommitAndroidFiles.openRegularRead(root).close()}catch(_:IllegalStateException){rejected=true};check(rejected)}
  "read-symlink"->{val link=File(root,"input-link");if(!link.exists())Os.symlink(input.path,link.path);var rejected=false;try{FoundationCommitAndroidFiles.openRegularRead(link).close()}catch(_:Exception){rejected=true};check(rejected)}
  else->error("UNKNOWN_OPERATION")
 }}
 val kinds=listOf("read-use","read-channel","read-throw","write","image-success","image-throw","read-directory","read-symlink")
 for(kind in kinds)repeat(5){operation(kind)}
 val report=JSONObject().put("api",Build.VERSION.SDK_INT).put("uid",Process.myUid()).put("systemKeyOperations",0).put("installedAppOperations",0).put("iterationsPerKind",100)
 val rows=JSONObject()
 for(kind in kinds){val before=snapshot(root);repeat(100){operation(kind)};val after=snapshot(root);rows.put(kind,JSONObject().put("before",before).put("after",after).put("ownedDelta",after.getInt("owned")-before.getInt("owned")).put("totalDelta",after.getInt("total")-before.getInt("total")))}
 report.put("operations",rows);println(report.toString())
}
'''


def build(out, baseline):
    jdk = Path(os.environ.get("JAVA_HOME", "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home"))
    sdk = Path(os.environ.get("ANDROID_HOME", str(Path.home() / "Library/Android/sdk")))
    cache = Path(os.environ.get("FOUNDATION_KOTLIN_MAVEN_CACHE", str(Path.home() / ".gradle/caches/modules-2/files-2.1")))
    names = ["org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20", "org.jetbrains.kotlin/kotlin-stdlib/2.1.20", "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20", "org.jetbrains.kotlin/kotlin-reflect/1.6.10", "org.jetbrains.intellij.deps/trove4j/1.0.20181211", "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0", "org.jetbrains/annotations/13.0"]
    jars = [next((cache / name).rglob("*.jar")) for name in names]
    android = max((p for p in (sdk / "platforms").iterdir() if re.fullmatch(r"android-\d+", p.name)), key=lambda p: int(p.name.split("-")[1])) / "android.jar"
    d8 = max((p for p in (sdk / "build-tools").iterdir() if re.fullmatch(r"\d+\.\d+\.\d+", p.name)), key=lambda p: tuple(map(int, p.name.split(".")))) / "d8"
    interface_source = (ROOT / SOURCE_DIRECTORIES["FoundationNetworkLegacyFiles.kt"] / "FoundationNetworkLegacyComposite.kt").read_text()
    interface = interface_source[interface_source.index("internal interface FoundationNetworkCompositeFiles {"):interface_source.index("internal interface FoundationNetworkCompositeCrypto {")]
    variants = {"current": ROOT}
    if baseline:
        variants["baseline"] = baseline
    manifest = {"formatVersion": 1, "scope": "Two complete production file adapters and exact byte-extracted production image exclusive method; SDK/ART, no React or full image ledger", "variants": {}}
    for name, source_root in variants.items():
        at = out / name
        at.mkdir()
        sources = {}
        for file in FILES:
            original = source_root / (SOURCE_DIRECTORIES[file] if name == "current" else NATIVE) / file
            sources[str(original)] = sha(original)
            shutil.copyfile(original, at / file)
        image = (at / "FoundationImageModule.kt").read_text()
        method_start = "  fun <T> exclusive(work: () -> T): T {" if name == "current" else "  fun <T> exclusive(work:()->T):T {"
        method = image[image.index(method_start):image.index("  private fun syncDirectory()", image.index(method_start))]
        (at / "image-exclusive.extracted.txt").write_text(method)
        runner = at / "FileFdRunner.kt"
        native_imports = "import org.foundation.storage.FoundationCommitAndroidFiles\nimport org.foundation.session.FoundationNetworkLegacyFiles" if name == "current" else ""
        runner.write_text(RUNNER.replace("__IMAGE_LOCK__", method).replace("__NATIVE_IMPORTS__", native_imports))
        interface_package = "org.foundation.session" if name == "current" else "com.boilerplate"
        (at / "CompositeInterface.kt").write_text("package " + interface_package + "\nimport java.io.File\n" + interface)
        classes = at / "classes"
        classes.mkdir()
        compiled = [at / FILES[0], at / FILES[1], at / "CompositeInterface.kt", runner]
        checked([jdk / "bin/java", "-cp", os.pathsep.join(map(str, jars)), "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler", "-no-stdlib", "-no-reflect", "-jvm-target", "1.8", "-classpath", os.pathsep.join(map(str, [android, jars[1], jars[-1]])), "-d", classes, *compiled], at / "compile.log")
        binary = at / "production-and-probe.jar"
        with zipfile.ZipFile(binary, "w", zipfile.ZIP_DEFLATED) as z:
            for file in sorted(classes.rglob("*.class")):
                z.write(file, file.relative_to(classes).as_posix())
        dex = at / "dex"
        dex.mkdir()
        checked([d8, "--min-api", "24", "--lib", android, "--output", dex, binary, jars[1]], at / "d8.log")
        dex_jar = at / "probe.dex.jar"
        with zipfile.ZipFile(dex_jar, "w", zipfile.ZIP_DEFLATED) as z:
            for file in sorted(dex.glob("*.dex")):
                z.write(file, file.name)
        for file, digest in sources.items():
            assert sha(Path(file)) == digest, file
        manifest["variants"][name] = {"sourceFiles": sources, "imageMethodSha256": sha(at / "image-exclusive.extracted.txt"), "dexSha256": sha(dex_jar)}
    save(out / "source-and-binary.json", manifest)
    print(json.dumps({"sdkCompiled": list(variants), "manifest": str(out / "source-and-binary.json")}))


def run(out, serial):
    sdk = Path(os.environ.get("ANDROID_HOME", str(Path.home() / "Library/Android/sdk")))
    adb_path = sdk / "platform-tools/adb"
    remote = "/data/local/tmp/foundation-b15b-file-fd-" + str(uuid.uuid4())
    assert re.fullmatch(r"/data/local/tmp/foundation-b15b-file-fd-[a-f0-9-]{36}", remote)
    def adb(*args):
        return subprocess.run([str(adb_path), "-s", serial, *map(str,args)], capture_output=True, text=True, timeout=90)
    def shell(*args):
        return adb("shell", shlex.join(["su", "2000", *map(str,args)]))
    def need(result):
        assert result.returncode == 0, result.stderr
        return result.stdout
    manifest = json.loads((out / "source-and-binary.json").read_text())
    report = {"remote": remote, "variants": {}, "passed": False, "ownRootRemoved": False}
    created = False
    try:
        identity = need(shell("id"))
        assert "uid=2000(shell)" in identity
        need(shell("test", "!", "-e", remote))
        need(shell("mkdir", "-m", "700", remote))
        created = True
        for variant, facts in manifest["variants"].items():
            for file, digest in facts["sourceFiles"].items():
                assert sha(Path(file)) == digest, file
            binary = out / variant / "probe.dex.jar"
            assert sha(binary) == facts["dexSha256"]
            own = remote + "/" + variant
            need(shell("mkdir", "-m", "700", own))
            need(adb("push", binary, own + "/probe.dex.jar"))
            need(adb("shell", shlex.join(["chown", "2000:2000", own + "/probe.dex.jar"])))
            need(shell("chmod", "444", own + "/probe.dex.jar"))
            assert need(shell("sha256sum", own + "/probe.dex.jar")).split()[0] == facts["dexSha256"]
            result = shell("timeout", "60", "env", "CLASSPATH=" + own + "/probe.dex.jar", "app_process", own, "com.boilerplate.FileFdRunnerKt", own)
            (out / variant / "stdout.json").write_text(result.stdout)
            (out / variant / "stderr.log").write_text(result.stderr)
            value = json.loads(need(result))
            assert value["uid"] == 2000 and value["systemKeyOperations"] == 0 and value["installedAppOperations"] == 0
            for kind, observed in value["operations"].items():
                expected = 100 if variant == "baseline" and not kind.startswith("read-directory") and not kind.startswith("read-symlink") else 0
                assert observed["ownedDelta"] == expected, (variant, kind, observed)
                assert observed["totalDelta"] == expected, (variant, kind, observed)
            report["variants"][variant] = value
            assert need(shell("sha256sum", own + "/probe.dex.jar")).split()[0] == facts["dexSha256"]
        for facts in manifest["variants"].values():
            for file, digest in facts["sourceFiles"].items():
                assert sha(Path(file)) == digest, file
        report["passed"] = True
    except Exception as error:
        report["error"] = str(error)
        raise
    finally:
        report["ownRootCreated"] = created
        report["ownRootRemoved"] = not created or (shell("rm", "-rf", remote).returncode == 0 and shell("test", "!", "-e", remote).returncode == 0)
        save(out / "report.json", report)
    assert report["ownRootRemoved"]
    print(json.dumps({"passed": report["passed"], "ownRootRemoved": report["ownRootRemoved"], "variants": list(report["variants"])}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["build", "run"])
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--baseline", type=Path)
    parser.add_argument("--serial")
    args = parser.parse_args()
    output = args.output.resolve()
    if args.action == "build":
        output.mkdir(exist_ok=False, mode=0o700)
        build(output, args.baseline.resolve() if args.baseline else None)
    else:
        assert args.serial, "Explicit isolated emulator serial required"
        run(output, args.serial)
