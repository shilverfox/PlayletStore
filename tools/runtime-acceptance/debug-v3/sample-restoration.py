#!/usr/bin/env python3
"""One existing-App cold boot, two bounded official am profile sampling windows."""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
import uuid

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
APP = "org.foundation.debug.v3qualification.r1"
ADB = ["/Users/lee/Library/Android/sdk/platform-tools/adb", "-s", "emulator-5580"]
p = argparse.ArgumentParser()
p.add_argument("--scope", type=Path, required=True)
p.add_argument("--resume-pid", type=int)
args = p.parse_args()
scope = args.scope.resolve(strict=True)
if not re.fullmatch(
    r"artifacts/foundation-v2/revalidation-\d{8}T\d{4}/debug-v3-qualification/android-r[1-9]\d*",
    scope.relative_to(ROOT).as_posix(),
):
    raise SystemExit("Dedicated owned scope required")
if (scope / "sampling-launch.log").exists() and args.resume_pid is None:
    raise SystemExit("One cold launch per scope")
spec = importlib.util.spec_from_file_location(
    "trace_parser", Path(__file__).with_name("parse-method-trace.py")
)
parser = importlib.util.module_from_spec(spec)
spec.loader.exec_module(parser)


def adb(*command):
    result = subprocess.run(
        [*ADB, *command], text=True, capture_output=True, timeout=15
    )
    if result.returncode:
        raise RuntimeError("Official adb/am operation failed: " + result.stderr[:400])
    return result.stdout


if args.resume_pid is None:
    launch = adb("shell", "am", "start", "-n", APP + "/com.boilerplate.MainActivity")
    (scope / "sampling-launch.log").write_text(launch)
    if "Error" in launch:
        raise SystemExit("Actual Activity launch rejected; no retry")
    deadline = time.monotonic() + 5
    while True:
        result = subprocess.run(
            [*ADB, "shell", "pidof", APP], text=True, capture_output=True
        )
        pid = result.stdout.strip()
        if pid.isdigit():
            break
        if time.monotonic() > deadline:
            raise SystemExit("No owned process after one launch")
        time.sleep(0.1)
else:
    if not (scope / "sampling-launch.log").exists():
        raise SystemExit("A recorded one-launch scope is required")
    pid = adb("shell", "pidof", APP).strip()
    if pid != str(args.resume_pid):
        raise SystemExit("Only the exact already-launched owned PID may resume")
(scope / "sampling-pid.json").write_text(
    json.dumps({"pid": int(pid), "appId": APP}) + "\n"
)


def phases():
    return adb(
        "logcat",
        "-d",
        "--pid=" + pid,
        "-v",
        "epoch",
        "-s",
        "FoundationSession:I",
        "ReactNativeJS:I",
        "*:S",
    )


def wait_phase(phase, seconds=90):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        current = phases()
        if phase in current:
            return
        if "qualification-bootstrap-failure" in current:
            raise RuntimeError("Actual bootstrap failed before sampling phase")
        time.sleep(0.5)
    raise RuntimeError("Sampling phase not observed; no cold-launch retry")


def sample(label, phase, duration):
    wait_phase(phase)
    remote = "/data/local/tmp/foundation-debug3-profile-" + str(uuid.uuid4()) + ".trace"
    started = time.time()
    output = adb(
        "shell",
        "am",
        "profile",
        "start",
        "--clock-type",
        "dual",
        "--sampling",
        "2000",
        pid,
        remote,
    )
    (scope / (label + "-start.log")).write_text(output)
    if "Error" in output or "Exception" in output:
        raise RuntimeError("Official am profile start rejected")
    print(
        json.dumps({"phase": label, "status": "sampling", "pid": int(pid)}), flush=True
    )
    try:
        time.sleep(duration)
    finally:
        stopped = adb("shell", "am", "profile", "stop", pid)
        (scope / (label + "-stop.log")).write_text(stopped)
    with tempfile.TemporaryDirectory(prefix="foundation-owned-method-trace-") as work:
        trace = Path(work) / (label + ".trace")
        subprocess.run(
            [*ADB, "pull", remote, str(trace)],
            check=True,
            capture_output=True,
            timeout=15,
        )
        report = parser.parse_trace(trace)
        report.update(
            {
                "stage": label,
                "phaseTrigger": phase,
                "requestedWindowSeconds": duration,
                "startWallEpochSeconds": started,
                "stopWallEpochSeconds": time.time(),
                "samplingIntervalUs": 2000,
                "appId": APP,
                "pid": int(pid),
                "rawTraceRetained": False,
                "qualification": "Diagnostic sampled run; not normal startup performance qualification",
            }
        )
        (scope / (label + "-methods.json")).write_text(
            json.dumps(report, indent=2) + "\n"
        )
        # Only our exact unique shell trace, after successful method-only conversion.
        adb("shell", "rm", "--", remote)
    print(
        json.dumps(
            {"phase": label, "status": "converted", "records": report["records"]}
        ),
        flush=True,
    )


sample("ensure", "ensure3:start:", 8)
sample("post-begin", "business-begin-ready:", 10)
(scope / "sampling-phases.log").write_text(phases())
print(
    json.dumps({"status": "two sampling windows complete", "pid": int(pid)}), flush=True
)
