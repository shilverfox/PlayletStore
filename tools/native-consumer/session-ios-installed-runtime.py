#!/usr/bin/env python3
"""Build iOS in the same physical41 archive Session consumer, no OS actions."""
import argparse, datetime, hashlib, json, os, plistlib, re, shutil, subprocess, tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
NAME = "NativeSessionRuntime"
APP = "org.example.sessionruntimeconsumer"
FIXTURE = Path(__file__).with_name("session-runtime-fixture")


def sha(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest()


def save(p, x):
    Path(p).write_text(json.dumps(x, indent=2, ensure_ascii=False) + "\n")


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--build-report", required=True, type=Path)
    p.add_argument("--output", required=True, type=Path)
    p.add_argument("--reuse-rn-binaries-from", type=Path)
    a = p.parse_args()
    out = a.output.resolve()
    assert any(
        out.is_relative_to(ROOT / base)
        for base in [
            "artifacts/foundation-v2/testing-20261025-mobile",
            "artifacts/foundation-v2/release-readiness-20261026/mobile-auth-restoration",
        ]
    )
    out.mkdir(parents=True, exist_ok=False)
    build = json.loads(a.build_report.read_text())
    assert build["status"] == "PASSED_ANDROID_INSTALLED_BUILD_NOT_OS"
    work = Path(build["workspace"])
    app = work / NAME
    ios = app / "ios"
    src = ios / NAME
    dd = work / "ios-derived"
    assert not dd.exists()
    report = {
        "status": "RUNNING",
        "workspace": str(work),
        "applicationId": APP,
        "sourceInputs": {
            str(f.relative_to(ROOT)): {"sha256": sha(f), "utf8": f.read_text()}
            for f in [
                Path(__file__),
                FIXTURE / "SessionRuntimeHost.h",
                FIXTURE / "SessionRuntimeHost.mm",
                FIXTURE / "session-probe.js",
            ]
        },
        "buildReport": {"path": str(a.build_report), "sha256": sha(a.build_report)},
        "commands": [],
        "startedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
    }

    def persist():
        save(out / "verification.json", report)

    def run(label, args, cwd=app, timeout=1800):
        log = out / (label + ".log")
        assert not log.exists()
        with log.open("w") as stream:
            r = subprocess.run(
                list(map(str, args)),
                cwd=cwd,
                stdout=stream,
                stderr=subprocess.STDOUT,
                timeout=timeout,
            )
        report["commands"].append(
            {
                "label": label,
                "argv": list(map(str, args)),
                "cwd": str(cwd),
                "exitCode": r.returncode,
                "log": str(log.relative_to(ROOT)),
                "sha256": sha(log),
            }
        )
        persist()
        if r.returncode:
            raise RuntimeError(label + " failed")
        return log.read_text()

    try:
        env = run("pod-environment", ["pod", "env"])
        match = re.search(r"Executable Path:\s*(\S+)", env)
        assert match
        gem = Path(match[1]).resolve().parent.parent
        ruby = ["env", "GEM_HOME=" + str(gem), "ruby"]
        for filename in ["SessionRuntimeHost.h", "SessionRuntimeHost.mm"]:
            shutil.copy2(FIXTURE / filename, src / filename)
        bridge = src / "SessionRuntime-Bridging-Header.h"
        bridge.write_text(
            '#import "FoundationBaseHost.h"\n#import "SessionRuntimeHost.h"\n'
        )
        swift = src / "AppDelegate.swift"
        text = swift.read_text()
        marker = "    foundationBootSnapshot = FoundationBaseHost.prepare()"
        assert text.count(marker) == 1
        swift.write_text(
            text.replace(
                marker, "    SessionRuntimeInitialization.configure()\n" + marker
            )
        )
        script = "require 'xcodeproj';p=Xcodeproj::Project.open(ARGV[0]);t=p.targets.find{|v|v.name=='NativeSessionRuntime'};g=p.main_group;f=g.new_file('NativeSessionRuntime/SessionRuntimeHost.mm');abort('missing host source')unless f.real_path.file?;t.source_build_phase.add_file_reference(f);g.new_file('NativeSessionRuntime/SessionRuntimeHost.h');t.build_configurations.each{|c|c.build_settings['SWIFT_OBJC_BRIDGING_HEADER']='NativeSessionRuntime/SessionRuntime-Bridging-Header.h'};p.save"
        run(
            "test-bridge-native-wiring",
            [*ruby, "-e", script, ios / (NAME + ".xcodeproj")],
        )
        report["nativeHostSource"] = {
            str(f.relative_to(app)): {"sha256": sha(f), "utf8": f.read_text()}
            for f in [
                swift,
                src / "FoundationBaseHost.mm",
                src / "SessionRuntimeHost.mm",
                bridge,
                ios / (NAME + ".xcodeproj/project.pbxproj"),
            ]
        }
        persist()
        cache = (
            a.reuse_rn_binaries_from.resolve()
            if a.reuse_rn_binaries_from
            else ROOT / "apps/mobile/ios/Pods"
        )
        slots = [
            cache / d / (prefix + "-" + version + "-" + kind + ".tar.gz")
            for d, prefix, version in [
                (
                    "ReactNativeDependencies-artifacts",
                    "reactnative-dependencies",
                    "0.84.0",
                ),
                ("ReactNativeCore-artifacts", "reactnative-core", "0.84.0"),
                ("hermes-engine-artifacts", "hermes-ios", "250829098.0.7"),
            ]
            for kind in ["debug", "release"]
        ]
        if all(p.is_file() and not p.is_symlink() for p in slots):
            run(
                "official-rn-binary-cache-reuse",
                [
                    "node",
                    Path(__file__).with_name("reuse-rn-binary-downloads.mjs"),
                    cache,
                    ios / "Pods",
                    out / "rn-cache-reuse.json",
                ],
            )
        else:
            report["rnBinaryCacheReuse"] = {
                "status": "NOT_REUSED_INCOMPLETE_CACHE",
                "normalPodDownloadRequired": True,
            }
            persist()
        run("normal-pod-install", ["pod", "install", "--no-repo-update"], ios, 3600)
        lock = (ios / "Podfile.lock").read_text()
        assert (
            "FoundationNativeSession (0.1.0-next.1)" in lock
            and "React-Core (0.84.0)" in lock
        )
        (out / "Podfile.lock.log").write_text(lock)
        ent = work / "session-runtime-simulator.plist"
        ent.write_bytes(
            plistlib.dumps(
                {
                    "application-identifier": "LOCALTEST." + APP,
                    "keychain-access-groups": ["LOCALTEST." + APP],
                    "get-task-allow": True,
                }
            )
        )
        run(
            "full-ios-simulator-build",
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
                "CODE_SIGN_ENTITLEMENTS=" + str(ent),
                "build",
            ],
            ios,
            3600,
        )
        product = dd / "Build/Products/Release-iphonesimulator" / (NAME + ".app")
        assert (product / "main.jsbundle").is_file() and (
            product / "main.jsbundle"
        ).stat().st_size
        archive = out / "session-runtime-ios.app.tgz"
        run(
            "archive-ios-app",
            ["tar", "-czf", archive, "-C", product.parent, product.name],
        )
        report["product"] = {
            "path": str(archive.relative_to(ROOT)),
            "sha256": sha(archive),
            "bytes": archive.stat().st_size,
            "app": str(product),
            "mainJsBundleSHA256": sha(product / "main.jsbundle"),
        }
        symbols = run(
            "actual-ios-native-definitions",
            ["xcrun", "nm", "-arch", "arm64", "-U", product / NAME],
        )
        for cls in ["FoundationSession", "FoundationBoot", "SessionRuntimeHost"]:
            assert (
                sum(
                    line.split()[-1] == "_OBJC_CLASS_$_" + cls
                    for line in symbols.splitlines()
                    if line.strip()
                )
                == 1
            ), cls
        js = (
            "import {inspectSignedIOSApp} from "
            + json.dumps(
                str(ROOT / "packages/tooling/ios-candidate-key-signing-gate.mjs")
            )
            + ";console.log(JSON.stringify(inspectSignedIOSApp(process.argv[1]))));"
        )
        js = js.replace("))));", ")));")
        signature = json.loads(
            run(
                "actual-signature-inspection",
                ["node", "--input-type=module", "-e", js, product],
            )
        )
        assert (
            signature["info"]["CFBundleIdentifier"] == APP
            and signature["entitlements"]["application-identifier"]
            == "LOCALTEST." + APP
        )
        report["signature"] = signature
        for row in build["ledger"]["archives"]:
            with tarfile.open(
                next(
                    r["path"]
                    for r in json.loads(Path(build["ledger"]["path"]).read_text())
                    if r["name"] == row["name"]
                )
            ) as tf:
                for m in tf.getmembers():
                    if m.isfile():
                        assert (
                            app
                            / "node_modules"
                            / row["name"]
                            / Path(m.name).relative_to("package")
                        ).read_bytes() == tf.extractfile(m).read()
        report["status"] = "PASSED_INSTALLED_IOS_NATIVE_BUILD_NOT_OS"
        report["limits"] = [
            "CLI8 Foundation native Session/Boot configuration preserved; only explicit Image provider and test-only Debug gateway bridge added",
            "Test JS replaces generated UI, no business authentication",
            "Simulator local ad-hoc identity only; no device or production signing",
            "No OS or prior-install upgrade result from this builder",
        ]
    except Exception as e:
        report["status"] = "FAILED"
        report["error"] = repr(e)
        raise
    finally:
        if dd.exists():
            shutil.rmtree(dd)
        report["cleanup"] = {
            "temporaryDerivedDataRemoved": not dd.exists(),
            "workspaceRetainedForRuntime": str(work),
            "mainDerivedDataUntouched": True,
            "sharedCachesRetained": True,
        }
        report["finishedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        persist()


if __name__ == "__main__":
    main()
