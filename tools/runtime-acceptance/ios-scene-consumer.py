#!/usr/bin/env python3
"""Run generated, unmodified Release consumers on explicitly owned iOS simulators.

Inputs are evidence manifests from the external installed-CLI build. The runner
never edits an app/bundle or touches unlisted devices. It records its source hash
at execution start; OCR supplements screenshots rather than replacing them.
"""
import argparse
import datetime
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tempfile
import time


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def execute(args):
    output = Path(args.evidence).resolve()
    products = json.loads((output / "products.json").read_text())
    owned = json.loads((output / "owned-simulators.json").read_text())["devices"]
    helper = Path(__file__).with_name("ios-screen-ocr.swift").resolve()
    report = {
        "startedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "executionStartSourceHashes": {
            str(p): digest(p) for p in [Path(__file__).resolve(), helper]
        },
        "inputs": json.loads((output / "external-inputs.json").read_text()),
        "productManifestSha256": digest(output / "products.json"),
        "runs": [],
        "commands": [],
        "cleanup": [],
    }

    def save():
        (output / "runtime-report.json").write_text(json.dumps(report, indent=2) + "\n")

    def run(command, check=True):
        result = subprocess.run(command, capture_output=True, text=True)
        row = {
            "argv": list(map(str, command)),
            "exitCode": result.returncode,
            "stdout": result.stdout,
            "stderr": result.stderr,
        }
        report["commands"].append(row)
        save()
        if check and result.returncode:
            raise RuntimeError(str(row))
        return result.stdout

    save()
    # Guard all supplied identities and app inputs before any simulator mutation.
    for p in products:
        assert p["applicationId"] in [
            "org.example.sceneconsumera",
            "org.example.sceneconsumerb",
        ]
        assert digest(Path(p["app"]) / "main.jsbundle") == p["bundleSha256"]
    for device in owned:
        assert device["createdByThisTask"] is True
        assert device["name"].startswith("FoundationSceneConsumer_")
    with tempfile.TemporaryDirectory(prefix="foundation-scene-ocr-") as temporary:
        binary = str(Path(temporary) / "ocr")
        run(["xcrun", "swiftc", str(helper), "-o", binary])
        try:
            for device in owned:
                udid = device["udid"]
                run(["xcrun", "simctl", "boot", udid])
                run(["xcrun", "simctl", "bootstatus", udid, "-b"])
                for product in products:
                    appid = product["applicationId"]
                    prefix = f"{product['name']}-ios-{device['version']}"
                    row = {
                        "consumer": product["name"],
                        "applicationId": appid,
                        "device": device,
                        "stages": [],
                    }
                    report["runs"].append(row)
                    run(["xcrun", "simctl", "install", udid, product["app"]])

                    def launch():
                        text = run(["xcrun", "simctl", "launch", udid, appid])
                        match = re.search(r":\s*(\d+)\s*$", text)
                        assert match, text
                        return int(match.group(1))

                    def capture(stage, pid):
                        # Allow asynchronous native NWPathMonitor/React rendering.
                        time.sleep(3)
                        screenshot = output / f"{prefix}-{stage}.png"
                        run(
                            [
                                "xcrun",
                                "simctl",
                                "io",
                                udid,
                                "screenshot",
                                str(screenshot),
                            ]
                        )
                        ocr = json.loads(run([binary, str(screenshot)]))
                        text = "\n".join(r["text"] for r in ocr)
                        (output / f"{prefix}-{stage}-ocr.json").write_text(
                            json.dumps(ocr, indent=2) + "\n"
                        )
                        realm = re.search(
                            r"realmId[^A-Za-z0-9]+([A-Fa-f0-9-]{20,})", text
                        )
                        sequence = re.search(r"sequence[^0-9]+(\d+)", text)
                        observation = {
                            "stage": stage,
                            "pid": pid,
                            "screenshot": screenshot.name,
                            "screenshotSha256": digest(screenshot),
                            "ocrText": text,
                            "realmId": realm.group(1) if realm else None,
                            "sequence": int(sequence.group(1)) if sequence else None,
                            "stateVisible": "state" in text
                            and "connection" in text
                            and "realm" in text,
                        }
                        row["stages"].append(observation)
                        save()
                        assert observation["stateVisible"], observation
                        return observation

                    first_pid = launch()
                    first = capture("first", first_pid)
                    run(["xcrun", "simctl", "launch", udid, "com.apple.Preferences"])
                    time.sleep(2)
                    foreground_pid = launch()
                    foreground = capture("foreground", foreground_pid)
                    assert foreground_pid == first_pid
                    if first["realmId"] and foreground["realmId"]:
                        assert first["realmId"] == foreground["realmId"]
                    run(["xcrun", "simctl", "terminate", udid, appid])
                    cold_pid = launch()
                    cold = capture("cold", cold_pid)
                    assert cold_pid != first_pid
                    if first["realmId"] and cold["realmId"]:
                        assert first["realmId"] != cold["realmId"]
                    row["passed"] = True
                    run(["xcrun", "simctl", "terminate", udid, appid])
                    save()
                run(["xcrun", "simctl", "shutdown", udid])
        finally:
            inventory = json.loads(run(["xcrun", "simctl", "list", "devices", "-j"]))
            devices = {
                d["udid"]: d for group in inventory["devices"].values() for d in group
            }
            for d in owned:
                if devices[d["udid"]]["state"] != "Shutdown":
                    run(["xcrun", "simctl", "shutdown", d["udid"]], check=False)
            final = json.loads(run(["xcrun", "simctl", "list", "devices", "-j"]))
            report["cleanup"] = [
                d
                for group in final["devices"].values()
                for d in group
                if d["udid"] in {v["udid"] for v in owned}
            ]
            report["finishedAt"] = datetime.datetime.now(
                datetime.timezone.utc
            ).isoformat()
            save()
    report["passed"] = len(report["runs"]) == 4 and all(
        r.get("passed") for r in report["runs"]
    )
    save()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--evidence", required=True)
    execute(parser.parse_args())
