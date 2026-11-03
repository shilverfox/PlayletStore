#!/usr/bin/env python3
"""Build installed-package RN thin shell and exact pre-extraction native controls.
Temporary workspaces are outside the repository; no dependency/source symlinks.
The legacy control alone uses original host source, never the final consumer.
"""
import argparse, hashlib, json, os, plistlib, re, shutil, subprocess, tarfile, time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
NODE = Path(
    "/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
)
os.environ["PATH"] = str(NODE.parent) + os.pathsep + os.environ.get("PATH", "")
APP_ID = "org.example.securityconsumer"
NAME = "SecurityConsumer"
SDK = Path.home() / "Library/Android/sdk"
JDK = Path("/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home")
GRADLE = (
    Path.home()
    / ".gradle/wrapper/dists/gradle-9.0.0-bin/d6wjpkvcgsg3oed0qlfss3wgl/gradle-9.0.0/bin/gradle"
)
sha = lambda p: hashlib.sha256(Path(p).read_bytes()).hexdigest()


def build(args):
    output = Path(args.output).resolve()
    output.mkdir(parents=True, exist_ok=True)
    work = Path(args.workspace).resolve()
    assert not work.is_relative_to(ROOT)
    resume = bool(args.resume_report)
    upgrade = bool(args.upgrade_report)
    assert not (resume and upgrade)
    if not resume and not upgrade:
        assert not work.exists()
        work.mkdir(parents=True)
    else:
        assert work.is_dir() and not work.is_symlink()
    packages = Path(args.packages).resolve()
    legacy = Path(args.legacy_source).resolve()
    report = {
        "startedAt": time.time(),
        "workspace": str(work),
        "applicationId": APP_ID,
        "componentName": NAME,
        "commands": [],
        "sourceHashes": {str(Path(__file__).resolve()): sha(__file__)},
        "products": {},
    }
    if upgrade:
        previous = Path(args.upgrade_report).resolve()
        prior = json.loads(previous.read_text())
        assert (
            prior["workspace"] == str(work)
            and prior["applicationId"] == APP_ID
            and prior["status"] == "PASSED"
        )
        report["upgradesPriorPhysicalConsumer"] = {
            "path": str(previous),
            "sha256": sha(previous),
            "scope": "Normal npm package upgrade of prior physical installed consumer. Published .0 products remain in the prior report; no legacy-source control is rebuilt.",
        }
    if resume:
        previous = Path(args.resume_report).resolve()
        prior = json.loads(previous.read_text())
        assert prior["workspace"] == str(work) and prior["applicationId"] == APP_ID
        report = prior
        report["resumeFrom"] = {
            "path": str(previous),
            "sha256": sha(previous),
            "scope": "Resume previously recorded successful native stages after tooling-only failure; see prior attempt logs. No installed source edited",
        }
        report["resumeExecutionStartSourceHashes"] = {
            str(Path(__file__).resolve()): sha(__file__)
        }

    def save():
        (output / "external-build.json").write_text(json.dumps(report, indent=2) + "\n")

    def run(argv, label, cwd=None, timeout=900):
        log = output / (label + ".log")
        with log.open("w") as f:
            result = subprocess.run(
                list(map(str, argv)),
                cwd=cwd,
                env={**os.environ, "JAVA_HOME": str(JDK), "ANDROID_HOME": str(SDK)},
                stdout=f,
                stderr=subprocess.STDOUT,
                timeout=timeout,
            )
        report["commands"].append(
            {
                "label": label,
                "argv": list(map(str, argv)),
                "cwd": str(cwd),
                "exitCode": result.returncode,
                "log": str(log),
                "sha256": sha(log),
            }
        )
        save()
        if result.returncode:
            raise RuntimeError("Failed " + label + "; see " + str(log))

    def package(prefix):
        found = list(packages.glob(prefix + "-*.tgz"))
        assert len(found) == 1, (prefix, found)
        return found[0]

    inputs = {
        name: package(name)
        for name in [
            "foundation-native-consumer",
            "foundation-connectivity",
            "foundation-native-storage",
            "foundation-native-security",
            "foundation-security",
        ]
    }
    report["tarballs"] = {
        name: {"path": str(p), "sha256": sha(p), "bytes": p.stat().st_size}
        for name, p in inputs.items()
    }
    save()
    consumer = work / NAME
    if not resume and not upgrade:
        cli = work / "cli"
        cli.mkdir()
        (cli / "package.json").write_text(
            json.dumps(
                {
                    "private": True,
                    "dependencies": {
                        "@foundation/native-consumer": "file:"
                        + str(inputs["foundation-native-consumer"])
                    },
                }
            )
        )
        run(["npm", "install", "--no-audit", "--no-fund"], "external-cli-install", cli)
        consumer = work / NAME
        run(
            [
                cli / "node_modules/.bin/foundation-native-consumer",
                "--destination",
                consumer,
                "--name",
                NAME,
                "--application-id",
                APP_ID,
                "--package",
                inputs["foundation-connectivity"],
                "--platforms",
                "android,ios",
            ],
            "external-generate",
            work,
        )
        generated = {
            str(p.relative_to(consumer)): sha(p)
            for p in sorted(consumer.rglob("*"))
            if p.is_file()
        }
        report["generatedFiles"] = generated
        meta = consumer / "package.json"
        m = json.loads(meta.read_text())
        m["dependencies"].update(
            {
                "@foundation/native-security": "file:"
                + str(inputs["foundation-native-security"]),
                "@foundation/native-storage": "file:"
                + str(inputs["foundation-native-storage"]),
                "@foundation/security": "file:" + str(inputs["foundation-security"]),
            }
        )
        meta.write_text(json.dumps(m, indent=2) + "\n")
        run(
            ["npm", "install", "--no-audit", "--no-fund"],
            "external-npm-install",
            consumer,
        )
        installed = {}
        for name in ["native-security", "native-storage", "security", "connectivity"]:
            p = consumer / "node_modules/@foundation" / name
            assert not p.is_symlink()
            metadata = json.loads((p / "package.json").read_text())
            files = {
                str(f.relative_to(p)): sha(f)
                for f in sorted(p.rglob("*"))
                if f.is_file() and "node_modules" not in f.relative_to(p).parts
            }
            installed[name] = {
                "path": str(p),
                "version": metadata["version"],
                "files": files,
                "symlinks": [str(f) for f in p.rglob("*") if f.is_symlink()],
            }
            assert not installed[name]["symlinks"]
        report["installed"] = installed
        settings = consumer / "android/settings.gradle"
        settings.write_text(
            settings.read_text()
            + """\n// Public installed NativeStorage dependency; no host-source include.
    def storageMetadata = providers.exec {
        workingDir(rootDir.parentFile)
        commandLine("node", "--print", "require.resolve('@foundation/native-storage/package.json')")
    }.standardOutput.asText.get().trim()
    include(":foundation-native-storage")
    project(":foundation-native-storage").projectDir = new File(new File(storageMetadata).parentFile, "android")
    """
        )
        report["integrationConfiguration"] = {
            "android/settings.gradle": settings.read_text(),
            "generatedSourceDiffs": {
                str(p.relative_to(consumer)): {
                    "generatedSha256": expected,
                    "integratedSha256": sha(p),
                }
                for rel, expected in generated.items()
                if (p := consumer / rel).is_file() and sha(p) != expected
            },
        }
        run(
            ["node", "node_modules/react-native/cli.js", "config"],
            "external-rn-config",
            consumer,
        )
        cfg = json.loads((output / "external-rn-config.log").read_text())
        dep = cfg["dependencies"]["@foundation/native-security"]["platforms"]["android"]
        assert (
            dep["packageImportPath"]
            == "import org.foundation.security.FoundationSecurityPackage;"
        )
        assert (
            Path(dep["sourceDir"]).resolve()
            == consumer / "node_modules/@foundation/native-security/android"
        )
        assert (
            cfg["dependencies"]["@foundation/native-storage"]["platforms"]["android"]
            is None
        )
        report["actualAutolink"] = dep
        save()
        run(
            [
                GRADLE,
                "-p",
                "android",
                ":foundation_native-security:assembleRelease",
                ":app:assembleDebug",
            ],
            "external-final-android-build",
            consumer,
        )
    if upgrade:
        meta = consumer / "package.json"
        m = json.loads(meta.read_text())
        m["dependencies"].update(
            {
                "@foundation/native-security": "file:"
                + str(inputs["foundation-native-security"]),
                "@foundation/native-storage": "file:"
                + str(inputs["foundation-native-storage"]),
                "@foundation/security": "file:" + str(inputs["foundation-security"]),
            }
        )
        meta.write_text(json.dumps(m, indent=2) + "\n")
        run(
            ["npm", "install", "--no-audit", "--no-fund"],
            "external-upgrade-npm-install",
            consumer,
        )
        report["installed"] = {}
        for name in ["native-security", "native-storage", "security", "connectivity"]:
            installed = consumer / "node_modules/@foundation" / name
            assert installed.is_dir() and not installed.is_symlink()
            report["installed"][name] = {
                "path": str(installed),
                "version": json.loads((installed / "package.json").read_text())[
                    "version"
                ],
                "files": {
                    str(f.relative_to(installed)): sha(f)
                    for f in sorted(installed.rglob("*"))
                    if f.is_file()
                    and "build" not in f.relative_to(installed).parts
                    and ".gradle" not in f.relative_to(installed).parts
                },
                "symlinks": [str(f) for f in installed.rglob("*") if f.is_symlink()],
            }
            assert not report["installed"][name]["symlinks"]
        assert (
            report["installed"]["native-security"]["version"] == args.native_version
            and report["installed"]["security"]["version"] == args.native_version
        )
        run(
            ["node", "node_modules/react-native/cli.js", "config"],
            "external-upgrade-rn-config",
            consumer,
        )
        cfg = json.loads((output / "external-upgrade-rn-config.log").read_text())
        dep = cfg["dependencies"]["@foundation/native-security"]["platforms"]["android"]
        assert (
            dep["packageImportPath"]
            == "import org.foundation.security.FoundationSecurityPackage;"
            and Path(dep["sourceDir"]).resolve()
            == consumer / "node_modules/@foundation/native-security/android"
        )
        assert (
            cfg["dependencies"]["@foundation/native-storage"]["platforms"]["android"]
            is None
        )
        report["actualAutolink"] = dep
        report["integrationConfiguration"] = {
            "android/settings.gradle": (
                consumer / "android/settings.gradle"
            ).read_text()
        }
        save()
        run(
            [
                GRADLE,
                "-p",
                "android",
                ":foundation_native-security:assembleRelease",
                ":app:assembleDebug",
            ],
            "external-upgrade-android-build",
            consumer,
        )
    settings = consumer / "android/settings.gradle"
    # A prior interrupted legacy-control transition may only have written this
    # test override. Remove the exact owned override before the standard Pod build.
    stale_override = consumer / "react-native.config.cjs"
    if resume and stale_override.exists():
        assert (
            stale_override.read_text()
            == "module.exports={dependencies:{'@foundation/native-security':{platforms:{android:null,ios:null}}}};\n"
        )
        stale_override.unlink()
    apk = consumer / "android/app/build/outputs/apk/debug/app-debug.apk"
    dst = output / "SecurityConsumer-final-debug.apk"
    shutil.copyfile(apk, dst)
    report["products"]["finalAndroid"] = {"path": str(dst), "sha256": sha(dst)}
    aars = list(
        (
            consumer
            / "node_modules/@foundation/native-security/android/build/outputs/aar"
        ).glob("*-release.aar")
    )
    assert len(aars) == 1
    aar = aars[0]
    shutil.copyfile(aar, output / "external-native-security-release.aar")
    run(["pod", "install"], "external-final-pod-install", consumer / "ios")
    info = consumer / "ios" / NAME / "Info.plist"
    report["postPodPlist"] = {
        "sha256": sha(info),
        "values": plistlib.loads(info.read_bytes()),
    }
    run(
        [
            "xcodebuild",
            "-workspace",
            f"ios/{NAME}.xcworkspace",
            "-scheme",
            NAME,
            "-configuration",
            "Release",
            "-sdk",
            "iphonesimulator",
            "-destination",
            "generic/platform=iOS Simulator",
            "CODE_SIGNING_ALLOWED=NO",
            "build",
        ],
        "external-final-ios-build",
        consumer,
    )
    # Read the actual target's CONFIGURATION_BUILD_DIR, never infer a stale app.
    settings_result = subprocess.check_output(
        [
            "xcodebuild",
            "-workspace",
            f"ios/{NAME}.xcworkspace",
            "-scheme",
            NAME,
            "-configuration",
            "Release",
            "-sdk",
            "iphonesimulator",
            "-destination",
            "generic/platform=iOS Simulator",
            "-showBuildSettings",
            "-json",
        ],
        cwd=consumer,
        text=True,
    )
    build_settings = next(
        row["buildSettings"]
        for row in json.loads(settings_result)
        if row["target"] == NAME
    )
    app = Path(build_settings["TARGET_BUILD_DIR"]) / build_settings["FULL_PRODUCT_NAME"]
    assert app.is_dir() and (app / "main.jsbundle").stat().st_size > 0
    report["derivedDataBuildDirectory"] = build_settings["BUILD_DIR"]

    def archive_app(label):
        if upgrade:
            label += "-native" + args.native_version.rsplit(".", 1)[-1]
        target = work / (label + ".app")
        if target.exists():
            shutil.rmtree(target)
        shutil.copytree(app, target, symlinks=True)
        archive = output / (label + ".app.tgz")
        with tarfile.open(archive, "w:gz") as packed:
            packed.add(target, arcname=target.name)
        return {
            "path": str(target),
            "archive": str(archive),
            "archiveSha256": sha(archive),
            "files": {
                str(p.relative_to(target)): sha(p)
                for p in sorted(target.rglob("*"))
                if p.is_file()
            },
        }

    report["products"]["finalIosUnsigned"] = archive_app(
        "SecurityConsumer-final-unsigned"
    )
    # Xcode must embed Simulator XML+DER identity before JS-only re-signing.
    entitlement_file = work / "simulator-test-entitlements.plist"
    entitlement_file.write_bytes(
        plistlib.dumps(
            {
                "application-identifier": "LOCALTEST." + APP_ID,
                "keychain-access-groups": ["LOCALTEST." + APP_ID],
                "get-task-allow": True,
            }
        )
    )
    signed_args = [
        "xcodebuild",
        "-workspace",
        f"ios/{NAME}.xcworkspace",
        "-scheme",
        NAME,
        "-configuration",
        "Release",
        "-sdk",
        "iphonesimulator",
        "-destination",
        "generic/platform=iOS Simulator",
        "CODE_SIGNING_ALLOWED=YES",
        "CODE_SIGN_IDENTITY=-",
        "CODE_SIGN_ENTITLEMENTS=" + str(entitlement_file),
        "build",
    ]

    def inspect_signed(target):
        result = subprocess.check_output(
            [
                "node",
                "--input-type=module",
                "-e",
                "import {inspectSignedIOSApp} from "
                + json.dumps(
                    str(ROOT / "packages/tooling/ios-candidate-key-signing-gate.mjs")
                )
                + ";console.log(JSON.stringify(inspectSignedIOSApp(process.argv[1])));",
                str(target),
            ],
            text=True,
        )
        actual = json.loads(result)
        assert actual["info"]["CFBundleIdentifier"] == APP_ID
        assert actual["entitlements"]["application-identifier"] == "LOCALTEST." + APP_ID
        assert actual["entitlementsSource"] == "simulator-embedded-der-and-xml"
        return actual

    run(signed_args, "external-final-ios-simulator-sign-build", consumer)
    report["products"]["finalIos"] = archive_app(
        "SecurityConsumer-final-simulator-signed"
    )
    report["products"]["finalIos"]["signingInspection"] = inspect_signed(
        Path(report["products"]["finalIos"]["path"])
    )
    save()
    if upgrade:
        report["finishedAt"] = time.time()
        report["status"] = "PASSED"
        save()
        print(
            json.dumps(
                {
                    "status": "PASSED",
                    "workspace": str(work),
                    "scope": "Normal installed npm "
                    + args.native_version
                    + " upgrade and complete Android/iOS builds; no device execution claimed",
                }
            )
        )
        return
    # Exact original native controls. These changes are not the final thin shell.
    old_dir = consumer / "legacy-security"
    (old_dir / "android/src/main/java/com/boilerplate").mkdir(
        parents=True, exist_ok=True
    )
    (old_dir / "ios").mkdir(exist_ok=True)
    original = {}
    for name in [
        "FoundationSecurityModule.kt",
        "FoundationSecurityPackage.kt",
        "FoundationSecurity.h",
        "FoundationSecurity.mm",
    ]:
        src = legacy / name
        assert src.is_file()
        original[name] = sha(src)
        shutil.copyfile(
            src,
            old_dir
            / (
                "android/src/main/java/com/boilerplate"
                if name.endswith(".kt")
                else "ios"
            )
            / name,
        )
    report["legacyControlSources"] = original
    (old_dir / "android/build.gradle").write_text(
        """apply plugin: 'com.android.library'
apply plugin: 'org.jetbrains.kotlin.android'
android { namespace 'com.boilerplate'; compileSdk rootProject.ext.compileSdkVersion; defaultConfig { minSdk 24 } }
dependencies { implementation project(':foundation-native-storage'); implementation 'com.facebook.react:react-android' }
"""
    )
    (old_dir / "android/src/main/AndroidManifest.xml").write_text("<manifest />\n")
    (old_dir / "FoundationLegacySecurity.podspec").write_text(
        (
            "Pod::Spec.new do |s|\n"
            " s.name='FoundationLegacySecurity'; s.version='0.0.0'; s.summary='Test-only exact pre-extraction source "
            "control'; s.homepage='https://example.invalid/test'; s.license={:type=>'UNLICENSED'}; s.author='Test runner'; "
            "s.source={:git=>s.homepage}; s.platforms={:ios=>'15.1'}; s.source_files='ios/**/*.{h,mm}'; "
            "s.frameworks='Foundation','Security'; s.dependency 'React-Core'; s.pod_target_xcconfig={'CLANG_CXX_LANGUAGE_STANDARD'=>'c++20'}\n"
            "end\n"
        )
    )
    override = consumer / "react-native.config.cjs"
    override_text = "module.exports={dependencies:{'@foundation/native-security':{platforms:{android:null,ios:null}}}};\n"
    if override.exists():
        assert resume and override.read_text() == override_text
        override.unlink()
    override.write_text(override_text)
    original_settings = settings.read_text()
    settings.write_text(
        original_settings
        + "\ninclude ':foundation-legacy-security'\nproject(':foundation-legacy-security').projectDir=file('../legacy-security/android')\n"
    )
    app_gradle = consumer / "android/app/build.gradle"
    original_gradle = app_gradle.read_text()
    app_gradle.write_text(
        original_gradle
        + "\ndependencies {implementation project(':foundation-legacy-security')}\n"
    )
    main = (
        consumer
        / "android/app/src/main/java"
        / Path(APP_ID.replace(".", "/"))
        / "MainApplication.kt"
    )
    original_main = main.read_text()
    main.write_text(
        original_main.replace(
            "import com.facebook.react.ReactApplication",
            "import com.boilerplate.FoundationSecurityPackage\nimport com.facebook.react.ReactApplication",
            1,
        ).replace(
            "PackageList(this).packages",
            "PackageList(this).packages.apply { add(FoundationSecurityPackage()) }",
        )
    )
    run(
        [GRADLE, "-p", "android", ":app:assembleDebug"],
        "external-legacy-android-build",
        consumer,
    )
    dst = output / "SecurityConsumer-legacy-debug.apk"
    shutil.copyfile(apk, dst)
    report["products"]["legacyAndroid"] = {"path": str(dst), "sha256": sha(dst)}
    pod = consumer / "ios/Podfile"
    original_pod = pod.read_text()
    pod.write_text(
        original_pod.replace(
            "  config = use_native_modules!",
            "  pod 'FoundationLegacySecurity', :path => '../legacy-security'\n  config = use_native_modules!",
        )
    )
    run(["pod", "install"], "external-legacy-pod-install", consumer / "ios")
    run(
        [
            "xcodebuild",
            "-workspace",
            f"ios/{NAME}.xcworkspace",
            "-scheme",
            NAME,
            "-configuration",
            "Release",
            "-sdk",
            "iphonesimulator",
            "-destination",
            "generic/platform=iOS Simulator",
            "CODE_SIGNING_ALLOWED=YES",
            "CODE_SIGN_IDENTITY=-",
            "CODE_SIGN_ENTITLEMENTS=" + str(entitlement_file),
            "build",
        ],
        "external-legacy-ios-build",
        consumer,
    )
    report["products"]["legacyIos"] = archive_app(
        "SecurityConsumer-legacy-simulator-signed"
    )
    report["products"]["legacyIos"]["signingInspection"] = inspect_signed(
        Path(report["products"]["legacyIos"]["path"])
    )
    settings.write_text(original_settings)
    app_gradle.write_text(original_gradle)
    main.write_text(original_main)
    pod.write_text(original_pod)
    override.unlink()
    report["legacyControlScope"] = (
        "Original pre-extraction Security native implementation in a test-only local library and the same RN thin shell/applicationId. Final installed-package products were built before this control and contain no old source."
    )
    report["finishedAt"] = time.time()
    report["status"] = "PASSED"
    save()
    print(
        json.dumps(
            {
                "status": "PASSED",
                "workspace": str(work),
                "consumer": str(consumer),
                "products": report["products"],
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--packages", required=True)
    parser.add_argument("--workspace", required=True)
    parser.add_argument("--legacy-source", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--resume-report")
    parser.add_argument("--upgrade-report")
    parser.add_argument("--native-version", default="0.1.0-next.1")
    build(parser.parse_args())
