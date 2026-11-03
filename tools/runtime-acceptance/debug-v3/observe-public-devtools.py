#!/usr/bin/env python3
"""Observe public DevTools UI transitions without controlling the App lifecycle."""

import argparse
import datetime
import hashlib
import json
from pathlib import Path
import re
import subprocess
import time
import xml.etree.ElementTree as ET


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scope", type=Path, required=True)
    parser.add_argument("--apk-sha256", required=True)
    parser.add_argument("--serial", default="emulator-5580")
    parser.add_argument("--seconds", type=int, default=1800)
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[3]
    scope = args.scope.resolve(strict=True)
    relative = scope.relative_to(root).as_posix()
    if not re.fullmatch(
        r"artifacts/foundation-v2/revalidation-\d{8}T\d{4}/"
        r"sdk-native-consumer-android-r[1-9]\d*/device-public-host-r[1-9]\d*",
        relative,
    ):
        parser.error("An existing owned public-consumer evidence scope is required")
    if not re.fullmatch(r"[a-f0-9]{64}", args.apk_sha256):
        parser.error("The actual installed APK SHA256 is required")
    if not 1 <= args.seconds <= 3600:
        parser.error("Observer duration must be 1..3600 seconds")
    app = "org.foundation.debug.v3qualification.r1"
    adb = ["/Users/lee/Library/Android/sdk/platform-tools/adb", "-s", args.serial]

    def output(*command):
        return subprocess.check_output([*adb, *command], timeout=15)

    installed = output("shell", "pm", "path", app).decode().strip()
    if not installed.startswith("package:") or "\n" in installed:
        parser.error("Exactly one owned installed APK is required")
    actual = (
        output("shell", "run-as", app, "sha256sum", installed.removeprefix("package:"))
        .decode()
        .split()[0]
    )
    if actual != args.apk_sha256:
        parser.error("Installed APK differs from the requested observation input")
    directory = scope / "ui-transitions"
    directory.mkdir(mode=0o700)
    events = (directory / "events.ndjson").open("x", encoding="utf-8")
    Path(events.name).chmod(0o600)
    started = time.monotonic()
    previous = None
    changes = 0
    valid = 0
    errors = 0
    statuses = {
        "initializing",
        "idle",
        "resolving",
        "installing",
        "executing",
        "active",
        "closed",
        "reload-required",
        "error",
        "disposed",
    }
    # Unique OS scratch path prevents a failed dump from reusing an older XML.
    remote = f"/sdcard/foundation-ui-{time.time_ns()}.xml"
    try:
        while time.monotonic() - started < args.seconds:
            try:
                output("shell", "rm", "-f", remote)
                output("shell", "uiautomator", "dump", remote)
                raw = output("exec-out", "cat", remote)
                tree = ET.fromstring(raw)
                text = next(
                    (
                        node.get("text", "")
                        for node in tree.iter("node")
                        if node.get("text", "").startswith("Debug: ")
                    ),
                    None,
                )
                host_text = None
                host_status = "unknown"
                for node in tree.iter("node"):
                    value = node.get("text", "")
                    if value.startswith("Native capability unavailable:"):
                        host_text, host_status = value, "unavailable"
                        break
                    if value == "Reading real native Boot and Session…":
                        host_text, host_status = value, "loading"
                    if value.startswith("{"):
                        try:
                            state = json.loads(value)
                            if isinstance(state, dict) and "boot" in state:
                                host_text = value
                                status = state.get("status")
                                host_status = (
                                    status
                                    if status
                                    in {
                                        "ready",
                                        "blocked",
                                        "disposed",
                                        "initializing",
                                    }
                                    else "unknown"
                                )
                        except (ValueError, TypeError):
                            pass
                valid += 1
                fingerprint = (
                    hashlib.sha256(json.dumps([text, host_text]).encode()).hexdigest()
                    if text or host_text
                    else None
                )
                if fingerprint != previous or valid == 1:
                    previous = fingerprint
                    changes += 1
                    words = text.split() if text else []
                    status = words[1] if len(words) > 1 else "not-visible"
                    row = {
                        "at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                        "elapsedSeconds": round(time.monotonic() - started, 3),
                        "status": status if status in statuses else "not-visible",
                        "hostStatus": host_status,
                        "debugTextSHA256": (
                            hashlib.sha256(text.encode()).hexdigest() if text else None
                        ),
                        "hostTextSHA256": (
                            hashlib.sha256(host_text.encode()).hexdigest()
                            if host_text
                            else None
                        ),
                    }
                    if text:
                        path = directory / f"transition-{changes}.xml"
                        with path.open("xb") as target:
                            target.write(raw)
                        path.chmod(0o600)
                        row.update(
                            xml=path.name, xmlSHA256=hashlib.sha256(raw).hexdigest()
                        )
                    events.write(json.dumps(row) + "\n")
                    events.flush()
                    print(json.dumps(row), flush=True)
                if changes >= 32:
                    break
            except (subprocess.SubprocessError, ET.ParseError, OSError):
                errors += 1
            time.sleep(1)
    finally:
        events.close()
        try:
            output("shell", "rm", "-f", remote)
        except subprocess.SubprocessError:
            pass
        report = {
            "scope": "UI observations only; not a native receipt or performance SLO",
            "apkSHA256": actual,
            "validPolls": valid,
            "observerErrors": errors,
            "changes": changes,
            "elapsedSeconds": round(time.monotonic() - started, 3),
            "appLifecycleControlled": False,
            "observerEndDoesNotStopOrDrainApp": True,
        }
        with (directory / "observer-result.json").open("x") as target:
            json.dump(report, target, indent=2)


if __name__ == "__main__":
    main()
