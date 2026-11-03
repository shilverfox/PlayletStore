#!/usr/bin/env python3
"""Frozen npm archives to external native AppStore consumers. No devices/main builds."""
import argparse, datetime, hashlib, json, os, pathlib, plistlib, shutil, subprocess, tarfile, tempfile, time, zipfile

ROOT = pathlib.Path(__file__).resolve().parents[2]
NODE = pathlib.Path(
    "/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
)
DE = pathlib.Path("/Applications/DevEco-Studio.app/Contents")
GRADLE = (
    pathlib.Path.home()
    / ".gradle/wrapper/dists/gradle-9.0.0-bin/d6wjpkvcgsg3oed0qlfss3wgl/gradle-9.0.0/bin/gradle"
)
APP = "org.example.appstoreconsumer"
NAME = "AppStoreConsumer"
URI = "https://example.invalid/app-store-fixture"


def sha(p):
    return hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()


def save(p, x):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(x, indent=2) + "\n")


def write(p, s):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(s)


def tree(p):
    return {str(x.relative_to(p)): sha(x) for x in sorted(p.rglob("*")) if x.is_file()}


def npm_members(archive, installed, quarantine=None):
    assert installed.is_dir() and not installed.is_symlink()
    result = []
    with tarfile.open(archive) as t:
        for m in t.getmembers():
            if not m.isfile():
                continue
            rel = m.name.removeprefix("package/")
            data = t.extractfile(m).read()
            target = (
                (quarantine / rel.removeprefix("harmony/"))
                if quarantine and rel.startswith("harmony/")
                else installed / rel
            )
            assert target.read_bytes() == data, (str(installed), rel)
            result.append(
                {
                    "path": rel,
                    "sha256": hashlib.sha256(data).hexdigest(),
                    "bytes": len(data),
                }
            )
    return result


JS = (
    "import React,{useState} from 'react';import {AppRegistry,NativeModules,Platform,View,Text,Button} from 'react-native';\n"
    "const request={protocolVersion:1,appId:'external-appstore-fixture',binaryAppId:'org.example.appstoreconsumer',"
    "environment:'development',platform:Platform.OS,channel:'internal',targetId:'approved-fixture',"
    "uri:'https://example.invalid/app-store-fixture'};\n"
    "function App(){const [result,setResult]=useState({ready:true,platform:Platform.OS,nativeMethod:typeof "
    "NativeModules.FoundationAppStore?.openAppStore==='function'});async function "
    "open(){try{setResult({receipt:await NativeModules.FoundationAppStore.openAppStore(request)});"
    "}catch(error){setResult({error:String(error?.code||error?.message||error)});}}return <View "
    "style={{paddingTop:70,paddingHorizontal:20}}><Text>Native AppStore fixture</Text><Text>Only compiled native "
    'catalog authorizes this example.invalid request</Text><Button title="Open approved fixture" '
    'testID="appstore-open" onPress={()=>{void open();}}/><Text testID="appstore-result">{JSON.stringify(result)}</Text></View>;}\n'
    "AppRegistry.registerComponent('AppStoreConsumer',()=>App);\n"
)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--packages-ledger", type=pathlib.Path, required=True)
    p.add_argument("--out", type=pathlib.Path, required=True)
    p.add_argument("--platforms", default="android,ios,harmony")
    p.add_argument("--retain-workspace", action="store_true")
    a = p.parse_args()
    platforms = a.platforms.split(",")
    assert (
        platforms
        and len(set(platforms)) == len(platforms)
        and all(x in ["android", "ios", "harmony"] for x in platforms)
    )
    out = a.out.resolve()
    out.mkdir(parents=True, exist_ok=False)
    work = pathlib.Path(
        tempfile.mkdtemp(prefix="foundation-appstore-installed-")
    ).resolve()
    save(
        work / "owned.json",
        {
            "purpose": "appstore-installed-archive-consumer",
            "appId": APP,
            "out": str(out),
        },
    )
    report = {
        "status": "RUNNING",
        "startedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "workspace": str(work),
        "appId": APP,
        "componentName": NAME,
        "platforms": platforms,
        "sourceAtStart": {
            "path": str(pathlib.Path(__file__).resolve()),
            "sha256": sha(__file__),
            "utf8": pathlib.Path(__file__).read_text(),
        },
        "scope": "One complete independent identity; actual archived npm and standard native tooling. Default empty and compiled trusted example.invalid fixture policy variants, not real market authorization, native package upgrade or OS acceptance. No private Upgrade/Config fallback.",
        "commands": [],
        "products": {},
        "installed": {},
        "adapters": {},
    }
    env = dict(
        os.environ,
        PATH=str(NODE.parent) + ":" + os.environ["PATH"],
        JAVA_HOME="/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home",
        ANDROID_HOME=str(pathlib.Path.home() / "Library/Android/sdk"),
        GEM_HOME="/opt/homebrew/Cellar/cocoapods/1.17.0/libexec",
    )
    henv = dict(
        env,
        DEVECO_SDK_HOME=str(DE / "sdk"),
        JAVA_HOME=str(DE / "jbr/Contents/Home"),
        NODE_HOME=str(DE / "tools/node"),
        RNOH_C_API_ARCH="1",
    )
    henv["PATH"] = (
        henv["JAVA_HOME"]
        + "/bin:"
        + henv["NODE_HOME"]
        + "/bin:"
        + str(DE / "tools/ohpm/bin")
        + ":"
        + henv["PATH"]
    )

    def persist():
        save(out / "verification.json", report)

    def run(name, args, cwd=work, e=env, timeout=600):
        row = {
            "name": name,
            "argv": list(map(str, args)),
            "cwd": str(cwd),
            "startedAtUnix": time.time(),
        }
        report["commands"].append(row)
        persist()
        print(name, flush=True)
        try:
            r = subprocess.run(
                row["argv"],
                cwd=cwd,
                env=e,
                text=True,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                timeout=timeout,
            )
            text = r.stdout
            code = r.returncode
        except subprocess.TimeoutExpired as ex:
            text = ex.stdout or b""
            text = text.decode(errors="replace") if isinstance(text, bytes) else text
            code = 124
        write(out / (name + ".log"), text)
        row.update(
            exitCode=code,
            log=name + ".log",
            logSha256=sha(out / (name + ".log")),
            seconds=time.time() - row["startedAtUnix"],
        )
        persist()
        if code:
            raise RuntimeError(name + " failed: " + str(code) + " " + text[-1400:])
        return text

    def product(key, p):
        dest = out / (key + p.suffix)
        shutil.copyfile(p, dest)
        report["products"][key] = {
            "path": str(dest),
            "bytes": dest.stat().st_size,
            "sha256": sha(dest),
        }
        persist()
        return dest

    def archive_app(key, app):
        info = plistlib.loads((app / "Info.plist").read_bytes())
        assert info["CFBundleIdentifier"] == APP and info[
            "CFBundleSupportedPlatforms"
        ] == ["iPhoneSimulator"]
        assert (app / "main.jsbundle").stat().st_size > 0
        dest = out / (key + ".app.tgz")
        run(key + "-archive", ["tar", "-czf", dest, "-C", app.parent, app.name])
        report["products"][key] = {
            "path": str(dest),
            "sha256": sha(dest),
            "bytes": dest.stat().st_size,
            "nativeSha256": sha(app / info["CFBundleExecutable"]),
            "bundleSha256": sha(app / "main.jsbundle"),
            "info": info,
        }
        persist()

    try:
        rows = json.loads(a.packages_ledger.read_text())
        assert len(rows) == 23 and len({x["name"] for x in rows}) == 23
        import base64

        for x in rows:
            archive = pathlib.Path(x["path"])
            assert archive.is_file() and not archive.is_symlink()
            body = archive.read_bytes()
            assert (
                len(body) == x["bytes"]
                and "sha512-" + base64.b64encode(hashlib.sha512(body).digest()).decode()
                == x["integrity"]
            )
        report["candidateLedger"] = {
            "path": str(a.packages_ledger.resolve()),
            "sha256": sha(a.packages_ledger),
            "archives": [
                {
                    "name": x["name"],
                    "version": x["version"],
                    "path": x["path"],
                    "sha256": sha(x["path"]),
                    "integrity": x["integrity"],
                }
                for x in rows
            ],
        }
        archives = {x["name"].split("/")[1]: pathlib.Path(x["path"]) for x in rows}
        assert (
            next(
                x["version"] for x in rows if x["name"] == "@foundation/native-consumer"
            )
            == "0.1.0-next.4"
        )
        assert (
            next(
                x["version"]
                for x in rows
                if x["name"] == "@foundation/native-app-store"
            )
            == "0.1.0-next.0"
        )
        cli = work / "cli"
        cli.mkdir()
        save(cli / "package.json", {"private": True})
        run(
            "cli-install",
            [
                "npm",
                "install",
                "--offline",
                "--ignore-scripts",
                "--no-audit",
                "--no-fund",
                archives["native-consumer"],
            ],
            cli,
        )
        npm_members(
            archives["native-consumer"],
            cli / "node_modules/@foundation/native-consumer",
        )
        installed_cli = cli / "node_modules/.bin/foundation-native-consumer"
        names = ["connectivity", "native-lifecycle", "native-app-store"]

        def install(app, label):
            m = json.loads((app / "package.json").read_text())
            m["dependencies"].update(
                {"@foundation/" + n: "file:" + str(archives[n]) for n in names}
            )
            save(app / "package.json", m)
            run(
                label + "-npm-install",
                [
                    "npm",
                    "install",
                    "--prefer-offline",
                    "--ignore-scripts",
                    "--no-audit",
                    "--no-fund",
                ],
                app,
            )
            report["installed"][label] = {
                n: {
                    "path": str(app / "node_modules/@foundation" / n),
                    "files": npm_members(
                        archives[n], app / "node_modules/@foundation" / n
                    ),
                }
                for n in names
            }
            save(
                out / (label + "-package-lock.json"),
                json.loads((app / "package-lock.json").read_text()),
            )
            write(app / "index.js", JS)
            write(
                app / "metro.acceptance.cjs",
                "const config=require('./metro.config.cjs');module.exports={...config,maxWorkers:2};\n",
            )
            persist()

        mobile = work / NAME
        if "android" in platforms or "ios" in platforms:
            run(
                "mobile-generate",
                [
                    NODE,
                    installed_cli,
                    "--destination",
                    mobile,
                    "--name",
                    NAME,
                    "--application-id",
                    APP,
                    "--package",
                    archives["connectivity"],
                    "--platforms",
                    ",".join(x for x in ["android", "ios"] if x in platforms),
                ],
                cli,
            )
            generated = {
                str(f.relative_to(mobile)): sha(f)
                for f in mobile.rglob("*")
                if f.is_file()
            }
            report["generatedMobileBeforeInstall"] = generated
            install(mobile, "mobile")
            cfg = json.loads(
                run(
                    "mobile-actual-rn-config",
                    [NODE, mobile / "node_modules/react-native/cli.js", "config"],
                    mobile,
                )
            )
            dep = cfg["dependencies"]["@foundation/native-app-store"]
            assert (
                pathlib.Path(dep["root"]).resolve()
                == mobile / "node_modules/@foundation/native-app-store"
            )
            report["actualRnConfig"] = {
                n: cfg["dependencies"]["@foundation/" + n] for n in names
            }
            persist()
        if "android" in platforms:
            assert (
                dep["platforms"]["android"]["packageInstance"]
                == "new FoundationAppStorePackage()"
            )
            assert (
                "org.foundation.appstore.FoundationAppStorePackage"
                in dep["platforms"]["android"]["packageImportPath"]
            )
            kotlin = mobile / (
                "android/app/src/main/java/"
                + APP.replace(".", "/")
                + "/MainApplication.kt"
            )
            before = kotlin.read_text()
            for variant in ["default", "fixture"]:
                if variant == "fixture":
                    code = (
                        "org.foundation.appstore.FoundationAppStoreConfiguration.configure(org.foundation.appstore.AppStoreHostConfigur"
                        'ation(mapOf("appId" to "external-appstore-fixture", "binaryAppId" to "org.example.appstoreconsumer", '
                        '"environment" to "development", "platform" to "android", "channel" to "internal"), listOf(mapOf("appId" to '
                        '"external-appstore-fixture", "binaryAppId" to "org.example.appstoreconsumer", "environment" to "development", '
                        '"platform" to "android", "channel" to "internal", "targetId" to "approved-fixture", "uri" to '
                        '"https://example.invalid/app-store-fixture", "distribution" to "internal"))))'
                    )
                    write(
                        kotlin,
                        before.replace(
                            "super.onCreate(); loadReactNative(this)",
                            "super.onCreate(); " + code + "; loadReactNative(this)",
                        ),
                    )
                    report["adapters"]["android"] = {
                        "scope": "Only trusted native startup configure before loadReactNative; zero-arg autolink remains sole registration",
                        "beforeUtf8": before,
                        "afterUtf8": kotlin.read_text(),
                    }
                    persist()
                run(
                    "android-" + variant + "-build",
                    [
                        GRADLE,
                        "--console=plain",
                        ":app:assembleDebug",
                        ":foundation_native-app-store:assembleRelease",
                    ],
                    mobile / "android",
                )
                apk = product(
                    "android-" + variant,
                    mobile / "android/app/build/outputs/apk/debug/app-debug.apk",
                )
                tool = (
                    pathlib.Path(env["ANDROID_HOME"])
                    / "cmdline-tools/latest/bin/apkanalyzer"
                )
                assert (
                    run(
                        "android-" + variant + "-identity",
                        [tool, "manifest", "application-id", apk],
                    ).strip()
                    == APP
                )
                classes = run(
                    "android-" + variant + "-classes",
                    [tool, "dex", "packages", "--defined-only", apk],
                )
                assert (
                    sum(
                        x.split()[-1]
                        == "org.foundation.appstore.FoundationAppStoreModule"
                        for x in classes.splitlines()
                        if x.strip()
                    )
                    == 1
                )
                application = run(
                    "android-" + variant + "-application-code",
                    [tool, "dex", "code", "--class", APP + ".MainApplication", apk],
                )
                assert ("external-appstore-fixture" in application) == (
                    variant == "fixture"
                )
                aar = list(
                    (
                        mobile
                        / "node_modules/@foundation/native-app-store/android/build/outputs/aar"
                    ).glob("*-release.aar")
                )
                assert len(aar) == 1
                if variant == "default":
                    product("installed-native-app-store-release", aar[0])
        if "ios" in platforms:
            run(
                "ios-pod-install",
                ["pod", "install", "--no-repo-update"],
                mobile / "ios",
            )
            lock = (mobile / "ios/Podfile.lock").read_text()
            assert (
                "FoundationNativeAppStore (0.1.0-next.0)" in lock
                and "React-Core (0.84.0)" in lock
            )
            write(out / "ios-Podfile.lock.log", lock)
            swift = mobile / "ios" / NAME / "AppDelegate.swift"
            before = swift.read_text()
            scene = mobile / "ios" / NAME / "SceneDelegate.swift"
            scene_sha = sha(scene)
            dd = work / "ios-derived"
            for variant in ["default", "fixture"]:
                if variant == "fixture":
                    header = mobile / "ios" / NAME / (NAME + "-Bridging-Header.h")
                    write(
                        header,
                        "#import <FoundationNativeAppStore/FoundationAppStoreHostConfiguration.h>\n",
                    )
                    ruby = "require 'xcodeproj';p=Xcodeproj::Project.open(ARGV[0]);t=p.targets.find{|x|x.name=='AppStoreConsumer'};t.build_configurations.each{|c|c.build_settings['SWIFT_OBJC_BRIDGING_HEADER']='AppStoreConsumer/AppStoreConsumer-Bridging-Header.h'};p.save"
                    (
                        run(
                            "ios-fixture-bridging-config",
                            [
                                "ruby",
                                "-e",
                                ruby,
                                mobile / "ios" / NAME / (NAME + ".xcodeproj"),
                            ],
                        )
                        if (mobile / "ios" / NAME / (NAME + ".xcodeproj")).exists()
                        else run(
                            "ios-fixture-bridging-config",
                            [
                                "ruby",
                                "-e",
                                ruby,
                                mobile / "ios" / (NAME + ".xcodeproj"),
                            ],
                        )
                    )
                    code = """    let scope: [String: String] = ["appId":"external-appstore-fixture","binaryAppId":"org.example.appstoreconsumer","environment":"development","platform":"ios","channel":"internal"]
    var target = scope
    target["targetId"] = "approved-fixture"
    target["uri"] = "https://example.invalid/app-store-fixture"
    target["distribution"] = "internal"
    FoundationConfigureAppStore(FoundationAppStoreHostConfiguration(scope: scope, targets: [target]))
"""
                    write(
                        swift,
                        before.replace(
                            "    let delegate = ReactNativeDelegate()",
                            code + "    let delegate = ReactNativeDelegate()",
                            1,
                        ),
                    )
                    report["adapters"]["ios"] = {
                        "scope": "Only trusted configure before factory creation, public bridge header plus target SWIFT_OBJC_BRIDGING_HEADER. Original SceneDelegate and all factory signatures unchanged. No installed implementation edits.",
                        "beforeSwiftUtf8": before,
                        "afterSwiftUtf8": swift.read_text(),
                        "bridgingHeaderUtf8": header.read_text(),
                    }
                    persist()
                run(
                    "ios-" + variant + "-build",
                    [
                        "xcodebuild",
                        "-workspace",
                        mobile / "ios" / (NAME + ".xcworkspace"),
                        "-scheme",
                        NAME,
                        "-configuration",
                        "Release",
                        "-sdk",
                        "iphonesimulator",
                        "-destination",
                        "generic/platform=iOS Simulator",
                        "-derivedDataPath",
                        dd,
                        "CODE_SIGNING_ALLOWED=NO",
                        "ARCHS=arm64",
                        "build",
                    ],
                    mobile / "ios",
                    timeout=900,
                )
                app = dd / "Build/Products/Release-iphonesimulator" / (NAME + ".app")
                archive_app("ios-" + variant, app)
                symbols = run(
                    "ios-" + variant + "-symbols", ["nm", "-arch", "arm64", app / NAME]
                )
                assert (
                    sum(
                        x.split()[-1] == "_OBJC_CLASS_$_FoundationAppStore"
                        and len(x.split()) >= 3
                        and x.split()[-2] != "U"
                        for x in symbols.splitlines()
                        if x.strip()
                    )
                    == 1
                )
                deps = run(
                    "ios-" + variant + "-dependencies", ["otool", "-L", app / NAME]
                )
                assert "AVFoundation.framework" not in deps
                assert sha(scene) == scene_sha
                assert (b"external-appstore-fixture" in (app / NAME).read_bytes()) == (
                    variant == "fixture"
                )
            report["defaultGeneratedSwiftPreserved"] = (
                generated["ios/" + NAME + "/AppDelegate.swift"]
                == hashlib.sha256(before.encode()).hexdigest()
            )
            report["generatedScenePreserved"] = (
                sha(scene) == generated["ios/" + NAME + "/SceneDelegate.swift"]
            )
            persist()
            shutil.rmtree(dd)
        if "harmony" in platforms:
            from importlib.util import spec_from_file_location, module_from_spec

            helper_path = pathlib.Path(__file__).with_name(
                "app-store-harmony-consumer.py"
            )
            spec = spec_from_file_location("app_store_harmony_build", helper_path)
            helper = module_from_spec(spec)
            spec.loader.exec_module(helper)
            report["harmonyHelperSourceAtCall"] = {
                "path": str(helper_path),
                "sha256": sha(helper_path),
                "utf8": helper_path.read_text(),
            }
            persist()
            helper.build(
                work, out, archives, installed_cli, run, report, persist, henv, env, JS
            )
        for label in ["mobile"]:
            if label in report["installed"]:
                for n in names:
                    npm_members(archives[n], mobile / "node_modules/@foundation" / n)
        for x in report["candidateLedger"]["archives"]:
            assert sha(x["path"]) == x["sha256"]
        report["status"] = "PASSED_ARCHIVED_NATIVE_CONSUMER_BUILDS_ONLY"
        report["defaultExpectedRuntimeErrors"] = {
            "android": "E_UNAVAILABLE",
            "ios": "E_UNSUPPORTED",
            "harmony": "E_UNSUPPORTED",
        }
        report["nativeImplementationPatched"] = False
    except Exception as ex:
        report["status"] = "FAILED"
        report["error"] = repr(ex)
        raise
    finally:
        dd = work / "ios-derived"
        if dd.exists():
            shutil.rmtree(dd)
        report["cleanup"] = {
            "workspaceRetained": a.retain_workspace,
            "workspace": str(work),
            "sharedCachesRetained": True,
            "mainDerivedDataUntouched": True,
            "devicesStarted": False,
            "temporaryExternalIosDerivedDataRemoved": not dd.exists(),
        }
        if not a.retain_workspace:
            shutil.rmtree(work)
            report["cleanup"]["workspaceRemoved"] = not work.exists()
        report["finishedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        persist()


if __name__ == "__main__":
    main()
