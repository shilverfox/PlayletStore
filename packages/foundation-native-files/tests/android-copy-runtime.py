#!/usr/bin/env python3
"""Opt-in actual untrusted Android copy probe; never touches another App or service.

The production store/JNI/flock/files/fsync run on ART. Session admission and the
input stream are explicit compiled fixtures; this is not net3/Session acceptance.
"""

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import time
import uuid

ROOT = Path(__file__).resolve().parents[3]
PACKAGE = "org.foundation.files.copyprobe.r1"
ACTIVITY = PACKAGE + "/org.foundation.files.copyprobe.CopyProbeActivity"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--serial")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--build-only", action="store_true")
    parser.add_argument("--skip-build", action="store_true")
    args = parser.parse_args()
    if not args.build_only and not args.serial:
        parser.error("Device execution requires an explicit --serial")
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    fixture = Path(__file__).parent / "fixtures/android-copy-runtime"
    sdk = Path(os.environ.get("ANDROID_HOME", Path.home() / "Library/Android/sdk"))
    env = dict(os.environ)
    env["ANDROID_HOME"] = str(sdk)
    env["ANDROID_SDK_ROOT"] = str(sdk)
    env.setdefault(
        "JAVA_HOME", "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home"
    )
    sources = [
        *fixture.glob("**/*.kt"),
        *fixture.glob("*.gradle"),
        fixture / "src/main/AndroidManifest.xml",
        ROOT / "packages/foundation-native-files/android/build.gradle",
        *ROOT.glob("packages/foundation-native-files/android/src/main/**/*.kt"),
        ROOT
        / "packages/foundation-native-storage/android/src/main/cpp/FoundationFileTransactions.cpp",
        ROOT
        / "packages/foundation-native-storage/android/src/main/java/org/foundation/storage/FoundationFileTransactions.kt",
    ]

    def hashes():
        return {
            str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in sorted(sources)
        }

    before = hashes()
    (output / "source-freeze.json").write_text(json.dumps(before, indent=2) + "\n")
    if not args.skip_build:
        with (output / "build.log").open("w") as log:
            subprocess.run(
                [
                    str(ROOT / "tools/with-node24.sh"),
                    str(ROOT / "apps/mobile/android/gradlew"),
                    "-p",
                    str(ROOT / "apps/mobile/android"),
                    "--init-script",
                    str(fixture / "settings.init.gradle"),
                    ":foundation-files-copy-probe:assembleDebug",
                    "--console=plain",
                ],
                cwd=ROOT,
                env=env,
                stdout=log,
                stderr=subprocess.STDOUT,
                check=True,
                timeout=300,
            )
    assert hashes() == before, "Actual source changed during build"
    apk = fixture / "build/outputs/apk/debug/foundation-files-copy-probe-debug.apk"
    archive = output / "native-files-copy-probe.apk"
    shutil.copyfile(apk, archive)
    apk_sha = hashlib.sha256(archive.read_bytes()).hexdigest()
    if args.build_only:
        (output / "build-result.json").write_text(
            json.dumps(
                {
                    "passed": True,
                    "buildOnly": True,
                    "deviceActions": False,
                    "apkSHA256": apk_sha,
                    "sourceSHA256": before,
                },
                indent=2,
            )
            + "\n"
        )
        return
    adb = [str(sdk / "platform-tools/adb"), "-s", args.serial]

    def command(tail, timeout=30):
        return subprocess.run(
            adb + tail, capture_output=True, text=True, check=True, timeout=timeout
        ).stdout.strip()

    assert command(["get-state"]) == "device"
    previous = subprocess.run(
        adb + ["shell", "pm", "path", PACKAGE],
        capture_output=True,
        text=True,
        check=False,
    )
    (output / "prior-probe-identity.json").write_text(
        json.dumps(
            {
                "package": PACKAGE,
                "alreadyInstalled": previous.returncode == 0,
                "pmPath": previous.stdout.strip(),
            },
            indent=2,
        )
        + "\n"
    )
    # A mismatched existing certificate is a failure; no uninstall/clear fallback exists.
    (output / "install.log").write_text(command(["install", "-r", str(archive)]))
    actual = command(["shell", "pm", "path", PACKAGE]).removeprefix("package:")
    assert command(["shell", "sha256sum", actual]).split()[0] == apk_sha
    run_id = str(uuid.uuid4())
    result_path = "files/copy-runtime-" + run_id + ".json"
    (output / "launch.log").write_text(
        command(["shell", "am", "start", "-n", ACTIVITY, "--es", "runId", run_id])
    )
    deadline = time.monotonic() + 45
    value = None
    while time.monotonic() < deadline:
        result = subprocess.run(
            adb + ["shell", "run-as", PACKAGE, "cat", result_path],
            capture_output=True,
            text=True,
            check=False,
            timeout=15,
        )
        if result.returncode == 0:
            value = json.loads(result.stdout)
            break
        time.sleep(0.25)
    assert value is not None, "Probe did not finish; no data is cleared or retried"
    (output / "run.json").write_text(json.dumps(value, indent=2) + "\n")
    assert value["runId"] == run_id
    assert hashes() == before, "Actual source changed during device run"
    report = {
        "passed": value["passed"],
        "serial": args.serial,
        "package": PACKAGE,
        "apkSHA256": apk_sha,
        "sourceSHA256": before,
        "result": value,
        "fullSessionIntegration": False,
        "net3Integration": False,
        "actualRuntime": "untrusted_app ART, production store/JNI no-replace, OS flock/files/inodes/fsync",
        "fixtureBoundary": "ByteArrayInputStream and compiled publish callback, not Session Current or net3 authority",
        "otherApplicationsOrDataAccessed": False,
        "servicesOrPortForwardsTouched": False,
    }
    (output / "verification.json").write_text(json.dumps(report, indent=2) + "\n")
    assert value["passed"], value
    print(json.dumps({"passed": True, "output": str(output), "apkSHA256": apk_sha}))


if __name__ == "__main__":
    main()
