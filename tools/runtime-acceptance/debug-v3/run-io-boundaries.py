#!/usr/bin/env python3
"""Validate installed SDK file primitives in a unique owned-App cache directory."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import tempfile
import uuid
import zipfile

ROOT = Path(__file__).resolve().parents[3]
APP = "org.foundation.debug.v3qualification.r1"
parser = argparse.ArgumentParser()
parser.add_argument("--scope", type=Path, required=True)
parser.add_argument("--apk-sha256", required=True)
parser.add_argument("--serial", default="emulator-5580")
parser.add_argument("--round", type=int, default=1)
args = parser.parse_args()
scope = args.scope.resolve(strict=True)
relative = scope.relative_to(ROOT).as_posix()
if not re.fullmatch(
    r"artifacts/foundation-v2/(?:debug-v3-qualification|revalidation-\d{8}T\d{4}/debug-v3-qualification)/android-r[1-9]\d*",
    relative,
):
    raise SystemExit("Owned Android validation scope required")
if not re.fullmatch(r"[a-f0-9]{64}", args.apk_sha256):
    raise SystemExit("Actual installed APK hash required")
if args.round < 1:
    raise SystemExit("Positive evidence round required")
suffix = "" if args.round == 1 else f"-r{args.round}"
report = scope / f"installed-sdk-io-bounds{suffix}.json"
if report.exists():
    raise SystemExit("Immutable result already exists")
sdk = Path("/Users/lee/Library/Android/sdk")
adb = [str(sdk / "platform-tools/adb"), "-s", args.serial]
jdk = Path("/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home")
env = {**os.environ, "JAVA_HOME": str(jdk)}
source = Path(__file__).with_name("SessionIoBoundaryMain.java")


def output(command):
    return subprocess.check_output(command, text=True).strip()


apk_line = output([*adb, "shell", "pm", "path", APP])
if not apk_line.startswith("package:") or "\n" in apk_line:
    raise SystemExit("One owned installed APK required")
apk = apk_line.removeprefix("package:")
actual = output([*adb, "shell", f"run-as {APP} sha256sum {shlex.quote(apk)}"]).split()[
    0
]
if actual != args.apk_sha256:
    raise SystemExit("Installed APK differs from compiled validation input")
cache = f"/data/user/0/{APP}/cache"
remote = cache + "/.foundation-io-boundary-" + str(uuid.uuid4()) + ".jar"
with tempfile.TemporaryDirectory(prefix="foundation-io-boundary-") as work:
    work = Path(work)
    classes, dex = work / "classes", work / "dex"
    classes.mkdir()
    dex.mkdir()
    android = sdk / "platforms/android-35/android.jar"
    subprocess.run(
        [
            str(jdk / "bin/javac"),
            "--release",
            "8",
            "-cp",
            str(android),
            "-d",
            str(classes),
            str(source),
        ],
        env=env,
        check=True,
    )
    subprocess.run(
        [
            str(sdk / "build-tools/36.0.0/d8"),
            "--min-api",
            "26",
            "--lib",
            str(android),
            "--output",
            str(dex),
            *map(str, classes.rglob("*.class")),
        ],
        env=env,
        check=True,
    )
    jar = work / "bounds.jar"
    with zipfile.ZipFile(jar, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.write(dex / "classes.dex", "classes.dex")
    jar_sha = hashlib.sha256(jar.read_bytes()).hexdigest()
    write = f"cat > {shlex.quote(remote)} && chmod 444 {shlex.quote(remote)}"
    try:
        subprocess.run(
            [*adb, "shell", "-T", f"run-as {APP} sh -c {shlex.quote(write)}"],
            input=jar.read_bytes(),
            check=True,
            timeout=15,
        )
        command = f"run-as {APP} env CLASSPATH={shlex.quote(apk + ':' + remote)} app_process /system/bin org.foundation.qualification.SessionIoBoundaryMain {shlex.quote(cache)}"
        result = subprocess.run(
            [*adb, "shell", command], text=True, capture_output=True, timeout=90
        )
        (scope / f"installed-sdk-io-bounds{suffix}.log").write_text(
            result.stdout + result.stderr
        )
        cases = [
            json.loads(line)
            for line in result.stdout.splitlines()
            if line.startswith("{")
        ]
        expected = [
            "sidecar=limit",
            "sidecar+1",
            "attach=limit",
            "attach+1",
            "business=limit",
            "business+1",
        ]
        passed = (
            result.returncode == 0
            and [case.get("case") for case in cases[:-1]] == expected
            and all(case.get("passed") is True for case in cases[:-1])
            and cases[-1].get("passed") == 6
        )
        data = {
            "formatVersion": 1,
            "scope": "installed SDK file primitives, not cryptographic/SDK qualification",
            "appId": APP,
            "serial": args.serial,
            "installedAPK_SHA256": actual,
            "sourceSHA256": hashlib.sha256(source.read_bytes()).hexdigest(),
            "fixtureDexJarSHA256": jar_sha,
            "nativeClasses": [
                "FoundationSessionCandidateEnrollmentSidecarsV1.AndroidFiles",
                "FoundationSessionAttachV3.AndroidFiles",
            ],
            "cases": cases,
            "processExit": result.returncode,
            "passed": passed,
            "sourceOrKeysTouched": False,
        }
        report.write_text(json.dumps(data, indent=2) + "\n")
        if not passed:
            raise SystemExit(
                "Actual OS file boundary validation failed; see new scope log"
            )
        print(report)
    finally:
        subprocess.run(
            [*adb, "shell", f"run-as {APP} unlink {shlex.quote(remote)}"], check=False
        )
