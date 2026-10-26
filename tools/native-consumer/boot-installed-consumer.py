#!/usr/bin/env python3
"""Build the frozen NativeBoot package in an owned physical npm thin consumer.

The native host policy is intentionally fresh-only, with no Session capability.
This tool never starts devices and never substitutes for main-host migration.
"""
import argparse
import base64
import datetime
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[2]
APP = "org.example.nativebootconsumer"
NAME = "NativeBootConsumer"
BOOT_SHA = "8ab28d398b505e985a66ca6837f830a8fcb39e3812faca05189f71ebe150ecd2"
FIXTURE = Path(__file__).with_name("boot-fixture")


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def write_json(path, value):
    Path(path).write_text(json.dumps(value, indent=2) + "\n")


def registered_boot_count(source):
    # Count Java code, not comments/string diagnostics. RN may render a public
    # package either as its fully-qualified constructor or imported short name.
    code = []
    index = 0
    while index < len(source):
        if source.startswith("//", index):
            end = source.find("\n", index + 2)
            index = len(source) if end == -1 else end
            code.append(" ")
        elif source.startswith("/*", index):
            end = source.find("*/", index + 2)
            if end == -1:
                raise ValueError("Unclosed Java comment")
            index = end + 2
            code.append(" ")
        elif source[index] in "\"'":
            quote = source[index]
            index += 1
            while index < len(source):
                if source[index] == "\\":
                    index += 2
                elif source[index] == quote:
                    index += 1
                    break
                else:
                    index += 1
            code.append(" ")
        else:
            code.append(source[index])
            index += 1
    code = "".join(code)
    qualified = len(
        re.findall(
            r"\bnew\s+org\.foundation\.boot\.FoundationBootPackage\s*\(\s*\)", code
        )
    )
    imported = re.search(
        r"\bimport\s+org\.foundation\.boot\.FoundationBootPackage\s*;", code
    )
    short = (
        len(re.findall(r"\bnew\s+FoundationBootPackage\s*\(\s*\)", code))
        if imported
        else 0
    )
    return qualified + short


def members(archive, installed):
    assert installed.is_dir() and not installed.is_symlink()
    rows = []
    with tarfile.open(archive) as tf:
        for member in tf.getmembers():
            if not member.isfile():
                continue
            rel = Path(member.name).relative_to("package")
            assert ".." not in rel.parts
            path = installed / rel
            assert path.is_file() and not path.is_symlink(), str(path)
            data = tf.extractfile(member).read()
            assert path.read_bytes() == data, str(path)
            rows.append(
                {
                    "path": str(rel),
                    "bytes": len(data),
                    "sha256": hashlib.sha256(data).hexdigest(),
                }
            )
    return rows


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--ledger", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--retain-workspace", action="store_true")
    parser.add_argument("--reuse-rn-binaries-from", type=Path)
    args = parser.parse_args()
    output = args.output.resolve()
    assert output.is_relative_to(ROOT / "artifacts/foundation-v2/native-boot-consumers")
    output.mkdir(parents=True, exist_ok=False)
    work = Path(tempfile.mkdtemp(prefix="foundation-nativeboot-installed-")).resolve()
    assert not work.is_relative_to(ROOT)
    env = dict(os.environ)
    node = shutil.which("node")
    assert node and subprocess.check_output([node, "--version"], text=True).startswith(
        "v24."
    )
    assert env.get("JAVA_HOME") and (Path(env["JAVA_HOME"]) / "bin/java").is_file()
    env.setdefault("ANDROID_HOME", str(Path.home() / "Library/Android/sdk"))
    gradles = list(
        (Path.home() / ".gradle/wrapper/dists/gradle-9.0.0-bin").glob(
            "*/gradle-9.0.0/bin/gradle"
        )
    )
    assert len(gradles) == 1
    report = {
        "status": "RUNNING",
        "startedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "workspace": str(work),
        "applicationId": APP,
        "componentName": NAME,
        "commands": [],
        "products": {},
        "sourceInputs": {},
    }
    for path in [
        Path(__file__),
        Path(__file__).with_name("reuse-rn-binary-downloads.mjs"),
        *sorted(FIXTURE.rglob("*")),
    ]:
        if path.is_file():
            report["sourceInputs"][str(path.relative_to(ROOT))] = {
                "sha256": sha(path),
                "utf8": path.read_text(),
            }

    def persist():
        write_json(output / "verification.json", report)

    def run(label, argv, cwd, timeout=1800):
        log = output / (label + ".log")
        assert not log.exists()
        with log.open("w") as stream:
            result = subprocess.run(
                list(map(str, argv)),
                cwd=cwd,
                env=env,
                stdout=stream,
                stderr=subprocess.STDOUT,
                timeout=timeout,
            )
        report["commands"].append(
            {
                "label": label,
                "argv": list(map(str, argv)),
                "cwd": str(cwd),
                "exitCode": result.returncode,
                "log": str(log.relative_to(ROOT)),
                "sha256": sha(log),
            }
        )
        persist()
        if result.returncode:
            raise RuntimeError("Failed " + label)
        return log.read_text()

    def product(label, source):
        dest = output / (label + source.suffix)
        assert not dest.exists()
        shutil.copy2(source, dest)
        report["products"][label] = {
            "path": str(dest.relative_to(ROOT)),
            "bytes": dest.stat().st_size,
            "sha256": sha(dest),
        }
        persist()
        return dest

    try:
        # Homebrew CocoaPods can isolate its gems from the PATH Ruby. Use the
        # very same installed CocoaPods gem home, discovered rather than pinned
        # to a personal Cellar version. This is a tool environment, not app code.
        pod_environment = run("cocoapods-tool-environment", ["pod", "env"], work)
        match = re.search(r"Executable Path:\s*(\S+)", pod_environment)
        assert match, "CocoaPods executable metadata unavailable"
        gem_home = Path(match.group(1)).resolve().parent.parent
        assert list((gem_home / "specifications").glob("xcodeproj-*.gemspec"))
        ruby_command = ["env", "GEM_HOME=" + str(gem_home), "ruby"]
        run(
            "cocoapods-ruby-xcodeproj-preflight",
            [*ruby_command, "-rxcodeproj", "-e", "puts Xcodeproj::VERSION"],
            work,
        )
        report["cocoaPodsRubyEnvironment"] = {
            "gemHome": str(gem_home),
            "scope": "Same installed CocoaPods gem isolation for host PBX configuration only",
        }
        rows = json.loads(args.ledger.read_text())
        assert len(rows) == 29 and len({row["name"] for row in rows}) == 29
        archives = {row["name"]: Path(row["path"]).resolve() for row in rows}
        archive_info = []
        for row in rows:
            path = Path(row["path"])
            assert path.is_file() and not path.is_symlink()
            data = path.read_bytes()
            assert len(data) == row["bytes"]
            assert (
                "sha512-" + base64.b64encode(hashlib.sha512(data).digest()).decode()
                == row["integrity"]
            )
            archive_info.append(
                {
                    "name": row["name"],
                    "version": row["version"],
                    "sha256": sha(path),
                    "integrity": row["integrity"],
                    "path": str(path),
                }
            )
        assert sha(archives["@foundation/native-boot"]) == BOOT_SHA
        report["ledger"] = {
            "path": str(args.ledger.resolve()),
            "sha256": sha(args.ledger),
            "archives": archive_info,
        }
        persist()
        cli = work / "cli"
        cli.mkdir()
        write_json(
            cli / "package.json",
            {
                "private": True,
                "dependencies": {
                    "@foundation/native-consumer": "file:"
                    + str(archives["@foundation/native-consumer"])
                },
            },
        )
        run(
            "cli-normal-npm-install",
            ["npm", "install", "--ignore-scripts", "--no-audit", "--no-fund"],
            cli,
        )
        report["cliInstalledMembers"] = members(
            archives["@foundation/native-consumer"],
            cli / "node_modules/@foundation/native-consumer",
        )
        app = work / NAME
        run(
            "installed-cli-generate",
            [
                node,
                cli / "node_modules/.bin/foundation-native-consumer",
                "--destination",
                app,
                "--name",
                NAME,
                "--application-id",
                APP,
                "--package",
                archives["@foundation/connectivity"],
                "--platforms",
                "android,ios",
            ],
            cli,
        )
        report["generatedSources"] = {
            str(path.relative_to(app)): {"sha256": sha(path), "utf8": path.read_text()}
            for path in app.rglob("*")
            if path.is_file()
        }
        meta = json.loads((app / "package.json").read_text())
        native = [
            "native-boot",
            "native-storage",
            "native-security",
            "native-files",
            "connectivity",
        ]
        meta["dependencies"].update(
            {
                "@foundation/" + name: "file:" + str(archives["@foundation/" + name])
                for name in native
            }
        )
        write_json(app / "package.json", meta)
        run(
            "consumer-normal-npm-install",
            ["npm", "install", "--ignore-scripts", "--no-audit", "--no-fund"],
            app,
        )
        lock = json.loads((app / "package-lock.json").read_text())
        report["installed"] = {}
        for name in native:
            package = "@foundation/" + name
            expected = next(row for row in rows if row["name"] == package)
            installed = app / "node_modules" / package
            assert (
                lock["packages"]["node_modules/" + package]["integrity"]
                == expected["integrity"]
            )
            report["installed"][package] = {
                "root": str(installed),
                "version": json.loads((installed / "package.json").read_text())[
                    "version"
                ],
                "files": members(archives[package], installed),
            }
        write_json(output / "consumer-package-lock.json", lock)
        cfg = json.loads(
            run(
                "actual-rn-cli-config",
                [node, app / "node_modules/react-native/cli.js", "config"],
                app,
            )
        )
        boot = cfg["dependencies"]["@foundation/native-boot"]
        assert (
            Path(boot["root"]).resolve() == app / "node_modules/@foundation/native-boot"
        )
        assert (
            boot["platforms"]["android"]["packageImportPath"]
            == "import org.foundation.boot.FoundationBootPackage;"
        )
        assert (
            boot["platforms"]["android"]["packageInstance"]
            == "new FoundationBootPackage()"
        )
        assert (
            cfg["dependencies"]["@foundation/native-storage"]["platforms"]["android"]
            is None
        )
        report["actualRnConfig"] = {
            "@foundation/" + name: cfg["dependencies"]["@foundation/" + name]
            for name in native
        }
        settings = app / "android/settings.gradle"
        settings.write_text(
            settings.read_text()
            + "\n// Explicit native-only installed Storage dependency.\ndef storageMetadata = providers.exec { workingDir(rootDir.parentFile); commandLine('node', '--print', \"require.resolve('@foundation/native-storage/package.json')\") }.standardOutput.asText.get().trim()\ninclude(':foundation-native-storage')\nproject(':foundation-native-storage').projectDir = new File(new File(storageMetadata).parentFile, 'android')\n"
        )
        kotlin_root = app / "android/app/src/main/java" / APP.replace(".", "/")
        shutil.copy2(FIXTURE / "FoundationFreshBootPolicy.kt", kotlin_root)
        application = kotlin_root / "MainApplication.kt"
        original = application.read_text()
        marker = "super.onCreate(); loadReactNative(this)"
        assert original.count(marker) == 1
        startup = """super.onCreate()
    org.foundation.boot.FoundationBootHost.configure(org.foundation.boot.BootHostConfiguration(
      preflight = org.foundation.boot.NativeBootPreflight { context -> FoundationFreshBootPolicy.check(context) },
      binaryIdentity = org.foundation.boot.NativeBootBinaryIdentity { context -> BuildConfig.VERSION_NAME + ":" + BuildConfig.VERSION_CODE + ":" + context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime }
    ))
    val state = org.foundation.boot.FoundationBootLedger.beginHostBoot(this)
    check(!state.getBoolean("recoveryRequired")) { "Native boot unavailable" }
    loadReactNative(this)"""
        application.write_text(original.replace(marker, startup))
        report["nativeHostIntegration"] = {
            "scope": "Only native immutable fresh-only policy, configuration, early begin and required installed Storage settings; no main authority or Boot implementation copied",
            "androidApplicationUTF8": application.read_text(),
            "androidSettingsUTF8": settings.read_text(),
        }
        persist()
        run(
            "android-installed-library-and-app-build",
            [
                gradles[0],
                "--console=plain",
                ":foundation_native-boot:assembleRelease",
                ":app:assembleDebug",
            ],
            app / "android",
        )
        apk = product(
            "android-debug", app / "android/app/build/outputs/apk/debug/app-debug.apk"
        )
        tool = Path(env["ANDROID_HOME"]) / "cmdline-tools/latest/bin/apkanalyzer"
        assert (
            run(
                "android-apk-identity", [tool, "manifest", "application-id", apk], app
            ).strip()
            == APP
        )
        classes = run(
            "android-actual-class-definitions",
            [tool, "dex", "packages", "--defined-only", apk],
            app,
        )
        for name in [
            "FoundationBootLedger",
            "FoundationBootModule",
            "FoundationBootPackage",
            "FoundationBootHost",
        ]:
            assert (
                sum(
                    line.split()[-1] == "org.foundation.boot." + name
                    for line in classes.splitlines()
                    if line.strip()
                )
                == 1
            )
        packages = (
            app
            / "android/app/build/generated/autolinking/src/main/java/com/facebook/react/PackageList.java"
        )
        report["actualGeneratedPackageList"] = packages.read_text()
        assert registered_boot_count(packages.read_text()) == 1
        aars = list(
            (
                app / "node_modules/@foundation/native-boot/android/build/outputs/aar"
            ).glob("*-release.aar")
        )
        assert len(aars) == 1
        product("installed-native-boot-release", aars[0])
        # Standard CocoaPods auto-discovery; no manually inserted duplicate Boot pod.
        ios = app / "ios"
        source = ios / NAME
        shutil.copy2(FIXTURE / "FoundationFreshBootPolicy.h", source)
        shutil.copy2(FIXTURE / "FoundationFreshBootPolicy.mm", source)
        bridge = source / (NAME + "-Bridging-Header.h")
        bridge.write_text(
            '#import <FoundationNativeBoot/FoundationBoot.h>\n#import "FoundationFreshBootPolicy.h"\n'
        )
        swift = source / "AppDelegate.swift"
        original = swift.read_text()
        marker = "    let delegate = ReactNativeDelegate()"
        assert original.count(marker) == 1
        swift.write_text(
            original.replace(
                marker,
                """    FoundationConfigureNativeBootPreflight { FoundationFreshBootPolicy.check() }
    guard let state = FoundationBootLedger.beginHostBoot(),
      state["recoveryRequired"] as? Bool == false else { fatalError("Native boot unavailable") }
"""
                + marker,
            )
        )
        ruby = "require 'xcodeproj';p=Xcodeproj::Project.open(ARGV[0]);t=p.targets.find{|v|v.name=='NativeBootConsumer'};g=p.main_group;f=g.new_file('NativeBootConsumer/FoundationFreshBootPolicy.mm');abort('policy path mismatch') unless f.real_path.file?;t.source_build_phase.add_file_reference(f);g.new_file('NativeBootConsumer/FoundationFreshBootPolicy.h');t.build_configurations.each{|c|c.build_settings['SWIFT_OBJC_BRIDGING_HEADER']='NativeBootConsumer/NativeBootConsumer-Bridging-Header.h'};p.save"
        run(
            "ios-native-host-initialization-wiring",
            [*ruby_command, "-e", ruby, ios / (NAME + ".xcodeproj")],
            app,
        )
        report["nativeHostIntegration"].update(
            {
                "iosAppDelegateUTF8": swift.read_text(),
                "iosBridgingHeaderUTF8": bridge.read_text(),
                "iosPolicy": "Exact fixture .h/.mm; no private Session source or library implementation copied",
            }
        )
        installed_header = (
            app / "node_modules/@foundation/native-boot/ios/FoundationBoot.h"
        )
        assert "+ (NSDictionary *)beginHostBoot;" in installed_header.read_text()
        assert "FoundationBootLedger.beginHostBoot()" in swift.read_text()
        if args.reuse_rn_binaries_from:
            cache = args.reuse_rn_binaries_from.resolve()
            assert cache.is_dir()
            run(
                "reuse-official-rn-binary-downloads",
                [
                    node,
                    Path(__file__).with_name("reuse-rn-binary-downloads.mjs"),
                    cache,
                    ios / "Pods",
                    output / "rn-binary-download-cache-receipt.json",
                ],
                app,
            )
        run(
            "normal-pod-install",
            ["pod", "install", "--no-repo-update"],
            ios,
            timeout=3600,
        )
        pod_lock = (ios / "Podfile.lock").read_text()
        assert (
            "FoundationNativeBoot (0.1.0-next.0)" in pod_lock
            and "React-Core (0.84.0)" in pod_lock
        )
        (output / "Podfile.lock.log").write_text(pod_lock)
        entitlements = work / "simulator-only.plist"
        entitlements.write_bytes(
            plistlib.dumps(
                {
                    "application-identifier": "LOCALTEST." + APP,
                    "keychain-access-groups": ["LOCALTEST." + APP],
                    "get-task-allow": True,
                }
            )
        )
        dd = work / "ios-derived"
        run(
            "ios-installed-full-react-core-build",
            [
                "xcodebuild",
                "-workspace",
                ios / (NAME + ".xcworkspace"),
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
                "ARCHS=arm64",
                "CODE_SIGNING_ALLOWED=YES",
                "CODE_SIGN_IDENTITY=-",
                "CODE_SIGN_ENTITLEMENTS=" + str(entitlements),
                "build",
            ],
            ios,
        )
        bundle = dd / "Build/Products/Release-iphonesimulator" / (NAME + ".app")
        assert (bundle / "main.jsbundle").is_file() and (
            bundle / "main.jsbundle"
        ).stat().st_size > 0
        archive = output / "ios-release.app.tgz"
        run(
            "ios-archive-product",
            ["tar", "-czf", archive, "-C", bundle.parent, bundle.name],
            app,
        )
        report["products"]["ios-release"] = {
            "path": str(archive.relative_to(ROOT)),
            "bytes": archive.stat().st_size,
            "sha256": sha(archive),
        }
        symbols = run(
            "ios-actual-defined-symbols",
            ["xcrun", "nm", "-arch", "arm64", "-U", bundle / NAME],
            app,
        )
        for name in [
            "FoundationBoot",
            "FoundationBootLedger",
            "FoundationFreshBootPolicy",
        ]:
            assert (
                sum(
                    line.split()[-1] == "_OBJC_CLASS_$_" + name
                    for line in symbols.splitlines()
                    if line.split()
                )
                == 1
            )
        inspection = ROOT / "packages/tooling/ios-candidate-key-signing-gate.mjs"
        inspect_js = (
            "import {inspectSignedIOSApp} from "
            + json.dumps(str(inspection))
            + ";console.log(JSON.stringify(inspectSignedIOSApp(process.argv[1])));"
        )
        signature = json.loads(
            run(
                "ios-actual-signature-readonly-inspection",
                [node, "--input-type=module", "-e", inspect_js, bundle],
                app,
            )
        )
        assert (
            signature["info"]["CFBundleIdentifier"] == APP
            and signature["adHoc"] is True
        )
        assert signature["entitlements"]["application-identifier"] == "LOCALTEST." + APP
        assert signature["entitlements"]["keychain-access-groups"] == [
            "LOCALTEST." + APP
        ]
        report["iosSignature"] = signature
        for name in native:
            members(
                archives["@foundation/" + name], app / "node_modules/@foundation" / name
            )
        for row in archive_info:
            assert sha(row["path"]) == row["sha256"]
        report["status"] = "PASSED_PHYSICAL_INSTALLED_NATIVE_BUILDS_NOT_OS"
        report["limits"] = [
            "No devices/OS/old-install migration",
            "Fresh-only compiled host policy, not original main CandidateEnrollment gate or Session capability",
            "Library and app real build; ports are separately scoped",
            "Official public npm contents unchanged; native host init/config and policy are explicit additions to generated template",
            "Local Simulator test identity only, no production signing",
        ]
    except Exception as error:
        report["status"] = "FAILED"
        report["error"] = repr(error)
        raise
    finally:
        dd = work / "ios-derived"
        if dd.exists():
            shutil.rmtree(dd)
        report["cleanup"] = {
            "devicesStarted": False,
            "sharedCachesRetained": True,
            "mainDerivedDataUntouched": True,
            "temporaryIosDerivedDataRemoved": not dd.exists(),
            "workspaceRetained": args.retain_workspace,
            "workspace": str(work),
        }
        if not args.retain_workspace:
            shutil.rmtree(work)
            report["cleanup"]["workspaceRemoved"] = not work.exists()
        report["finishedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        persist()


if __name__ == "__main__":
    main()
