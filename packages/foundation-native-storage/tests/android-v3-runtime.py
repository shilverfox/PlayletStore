#!/usr/bin/env python3
"""Opt-in actual Android probe. Requires an already booted, explicitly selected device.

Never clears app data, resets keys, uninstalls, or starts/stops an emulator. The
only package controlled is the compiled Storage probe, not a consumer app.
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
PACKAGE = "org.foundation.storage.v3probe.r1"
ACTIVITY = PACKAGE + "/org.foundation.storage.v3probe.StorageProbeActivity"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serial", required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    sdk = Path(os.environ.get("ANDROID_HOME", Path.home() / "Library/Android/sdk"))
    adb = [str(sdk / "platform-tools/adb"), "-s", args.serial]
    env = os.environ.copy()
    env["ANDROID_HOME"] = str(sdk)
    env.setdefault(
        "JAVA_HOME", "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home"
    )

    def run(command, *, timeout=180):
        return subprocess.run(
            command,
            cwd=ROOT,
            env=env,
            check=True,
            capture_output=True,
            text=True,
            timeout=timeout,
        ).stdout.strip()

    def result():
        value = subprocess.run(
            [*adb, "shell", "run-as", PACKAGE, "cat", "files/storage-v3-result.json"],
            capture_output=True,
            text=True,
            timeout=15,
        )
        try:
            return json.loads(value.stdout) if value.returncode == 0 else None
        except json.JSONDecodeError:
            return None

    assert run([*adb, "get-state"]) == "device", "Select an online device explicitly"

    def assert_no_active_writer():
        pid = subprocess.run(
            [*adb, "shell", "pidof", PACKAGE], capture_output=True, timeout=15
        )
        if pid.returncode == 0:
            observed = result()
            assert observed is not None and isinstance(
                observed.get("passed"), bool
            ), "Existing probe has no terminal report; wait for its writer"

    assert_no_active_writer()
    source = ROOT / "packages/foundation-native-storage"
    tracked = sorted(
        [
            *source.glob("android/src/main/**/*.kt"),
            *source.glob("android/src/main/**/*.cpp"),
            *source.glob("tests/fixtures/android-runtime/src/main/**/*.kt"),
            source / "tests/fixtures/android-runtime/build.gradle",
            source / "tests/fixtures/android-runtime/settings.init.gradle",
            source / "tests/fixtures/android-runtime/src/main/AndroidManifest.xml",
        ]
    )

    def hashes():
        return {
            str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in tracked
        }

    before = hashes()
    with (output / "build.log").open("w") as log:
        subprocess.run(
            [
                str(ROOT / "apps/mobile/android/gradlew"),
                "-p",
                str(ROOT / "apps/mobile/android"),
                "--init-script",
                str(source / "tests/fixtures/android-runtime/settings.init.gradle"),
                ":foundation-storage-runtime-probe:assembleDebug",
                "--console=plain",
            ],
            cwd=ROOT,
            env=env,
            stdout=log,
            stderr=subprocess.STDOUT,
            check=True,
            timeout=300,
        )
    assert (
        hashes() == before
    ), "Native inputs changed during build; do not install an ambiguous result"
    product = (
        source
        / "tests/fixtures/android-runtime/build/outputs/apk/debug/foundation-storage-runtime-probe-debug.apk"
    )
    archive = output / "storage-v3-runtime-probe.apk"
    shutil.copyfile(product, archive)
    apk_digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    with (output / "install.log").open("w") as log:
        log.write(run([*adb, "install", "-r", str(archive)]))
    installed = run([*adb, "shell", "pm", "path", PACKAGE]).removeprefix("package:")
    assert run([*adb, "shell", "sha256sum", installed]).split()[0] == apk_digest
    phases = []
    for phase in ("run", "preserved-data-cold-run"):
        # A completed probe may remain in the foreground. Never interrupt an
        # active writer just to force a new Activity instance.
        assert_no_active_writer()
        run([*adb, "shell", "am", "force-stop", PACKAGE])
        run_id = str(uuid.uuid4())
        run([*adb, "shell", "am", "start", "-n", ACTIVITY, "--es", "runId", run_id])
        deadline = time.monotonic() + 180
        while True:
            value = result()
            if (
                value is not None
                and value.get("runId") == run_id
                and isinstance(value.get("passed"), bool)
            ):
                break
            assert (
                time.monotonic() < deadline
            ), "Probe timed out; app data retained for diagnosis"
            time.sleep(1)
        (output / (phase + ".json")).write_text(
            json.dumps(value, ensure_ascii=False, indent=2) + "\n"
        )
        assert value.get("passed") is True, value
        phases.append({"phase": phase, "result": value})
    report = {
        "passed": True,
        "serial": args.serial,
        "package": PACKAGE,
        "apkSHA256": apk_digest,
        "sourceSHA256": before,
        "phases": phases,
        "fullSessionIntegration": False,
        "scope": "Actual Android Keystore/AES/WAL/flock/CAS/cleanup with compiled fixture authority; no physical-device or complete Session/bridge upgrade claim",
    }
    (output / "verification.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    )
    print(json.dumps({"passed": True, "phases": len(phases), "output": str(output)}))


if __name__ == "__main__":
    main()
