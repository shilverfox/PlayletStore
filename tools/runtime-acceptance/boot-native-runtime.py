#!/usr/bin/env python3
"""Actual OS Boot probe in newly created dedicated instances only.

Never wipes, clears, uninstalls, edits a Boot ledger/key, or starts an existing
device. Main migration uses actual old/new whole binaries with original gates.
Device mutation requires --execute and a fresh evidence directory.
"""
import argparse
import base64
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import plistlib
import re
import shlex
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import uuid
import xml.etree.ElementTree as ET
from build_boot_probe_support import (
    checked_stage_rows,
    product_identity,
    assert_install_preserved,
)

ROOT = Path(__file__).resolve().parents[2]
SDK = Path.home() / "Library/Android/sdk"


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--platform", choices=["android", "ios"], required=True)
    parser.add_argument("--mode", choices=["external", "main-upgrade"], required=True)
    parser.add_argument("--emulator-port", type=int, default=5590)
    parser.add_argument("--execute", action="store_true")
    args = parser.parse_args()
    if not args.execute:
        parser.error(
            "No devices touched by default; reviewed inputs and --execute are required"
        )
    build = args.build.resolve()
    source = json.loads((build / "verification.json").read_text())
    assert source["status"] == "PASSED_TEST_JS_PREPARATION_NO_OS"
    for row in list(source["products"].values()) + list(
        source["originalProducts"].values()
    ):
        assert sha(ROOT / row["path"]) == row["sha256"]
        if row.get("nativeProof"):
            assert sha(ROOT / row["nativeProof"]) == row["nativeProofSha256"]
    out = args.output.resolve()
    out.relative_to(ROOT / "artifacts/foundation-v2/native-boot-consumers")
    out.mkdir(parents=True, exist_ok=False)
    platform, mode, port = args.platform, args.mode, source["port"]
    package = (
        "org.example.nativebootconsumer"
        if mode == "external"
        else (
            "com.boilerplate"
            if platform == "android"
            else "org.reactjs.native.example.Boilerplate"
        )
    )
    device_name = (
        "FoundationBootExternal20261025R1"
        if mode == "external"
        else "MainUpgrade20261025R1"
    )
    serial = "emulator-" + str(args.emulator_port)
    assert args.emulator_port % 2 == 0 and 5554 <= args.emulator_port <= 5680
    temp = Path(tempfile.mkdtemp(prefix="foundation-nativeboot-runtime-")).resolve()
    report = {
        "status": "RUNNING",
        "runId": source["runId"],
        "platform": platform,
        "mode": mode,
        "applicationId": package,
        "buildReportSha256": sha(build / "verification.json"),
        "commands": [],
        "stages": [],
        "cleanup": {},
        "limits": [
            "Test-only RN JS replaces UI; original native binaries/gates and persistence implementation remain",
            "Main original enrollment-disabled gate, not protected enrolled-history or arbitrary production migration",
            "Only owned newly created device; no reset/clear/uninstall or key/ledger mutation",
        ],
    }
    input_files = [
        Path(__file__).resolve(),
        Path(__file__).with_name("boot-native-probe.js"),
        Path(__file__).with_name("build_boot_probe_support.py"),
    ]
    (out / "execution-inputs.json").write_text(
        json.dumps(
            {
                str(p.relative_to(ROOT)): {"sha256": sha(p), "utf8": p.read_text()}
                for p in input_files
            },
            indent=2,
        )
        + "\n"
    )
    rows, transport, selected = [], [], {}
    lock = threading.RLock()
    server = emulator = emulator_log = console = console_handle = None
    owned = created_simulator = reverse = pref_changed = False
    simulator = None
    pref_before = None
    pref = "shared_prefs/" + package + "_preferences.xml"

    def save():
        with lock:
            (out / "runtime-report.json").write_text(
                json.dumps(report, indent=2) + "\n"
            )
            (out / "records.json").write_text(json.dumps(rows, indent=2) + "\n")
            (out / "http-responses.json").write_text(
                json.dumps(transport, indent=2) + "\n"
            )

    def run(argv, check=True, timeout=60, data=None, binary=False):
        result = subprocess.run(
            list(map(str, argv)), input=data, capture_output=True, timeout=timeout
        )
        with lock:
            report["commands"].append(
                {
                    "argv": list(map(str, argv)),
                    "exitCode": result.returncode,
                    "stdout": (
                        "<binary>" if binary else result.stdout.decode(errors="replace")
                    ),
                    "stderr": result.stderr.decode(errors="replace"),
                }
            )
            save()
        if check and result.returncode:
            raise RuntimeError(str(report["commands"][-1]))
        return result.stdout

    def adb(*argv, **kw):
        return run([SDK / "platform-tools/adb", "-s", serial, *argv], **kw)

    def own(script, **kw):
        assert owned
        return adb("shell", "run-as", package, "sh", "-c", shlex.quote(script), **kw)

    def sim(*argv, **kw):
        return run(["xcrun", "simctl", *argv], **kw)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_GET(self):
            if self.path == "/control":
                with lock:
                    body = json.dumps(selected).encode()
                mime, name = "application/json", None
            elif self.path == "/status":
                body, mime, name = b"packager-status:running", "text/plain", None
            elif self.path.split("?", 1)[0] == "/index.bundle":
                row = source["products"][platform + "-bundle"]
                body, mime, name = (
                    (ROOT / row["path"]).read_bytes(),
                    "application/javascript",
                    row["path"],
                )
                assert hashlib.sha256(body).hexdigest() == row["sha256"]
            else:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
            with lock:
                transport.append(
                    {
                        "path": self.path,
                        "stageToken": selected.get("stageToken"),
                        "source": name,
                        "bytes": len(body),
                        "sha256": hashlib.sha256(body).hexdigest(),
                        "status": 200,
                    }
                )
                save()

        def do_POST(self):
            if self.path != "/records":
                self.send_error(404)
                return
            count = int(self.headers.get("Content-Length", "0"))
            if not 0 < count < 1048576:
                self.send_error(400)
                return
            row = json.loads(self.rfile.read(count))
            with lock:
                if (
                    row.get("runId") != source["runId"]
                    or row.get("platform") != platform
                    or row.get("stageToken") != selected.get("stageToken")
                    or row.get("phase") != selected.get("phase")
                ):
                    self.send_error(403)
                    return
                previous = [p for p in rows if p["realm"] == row["realm"]]
                if row.get("ordinal") != len(previous) + 1:
                    self.send_error(409)
                    return
                rows.append(row)
                save()
            self.send_response(204)
            self.end_headers()

    def wait_completed(token):
        until = time.monotonic() + 90
        while time.monotonic() < until:
            with lock:
                current = [r for r in rows if r.get("stageToken") == token]
            failure = next((r for r in current if r["kind"] == "failed"), None)
            if failure:
                raise RuntimeError("Actual RN failure: " + json.dumps(failure))
            if any(r["kind"] == "completed" for r in current):
                return checked_stage_rows(current, selected)
            time.sleep(0.2)
        raise TimeoutError(
            "No actual RN completed row; native recovery or unavailable policy is not bypassed"
        )

    def capture(label):
        if platform == "android":
            (out / (label + ".png")).write_bytes(
                adb("exec-out", "screencap", "-p", binary=True)
            )
            remote = "/sdcard/" + source["runId"] + "-" + label + ".xml"
            adb("shell", "uiautomator", "dump", remote)
            xml = adb("exec-out", "cat", remote)
            (out / (label + ".uiautomator.xml")).write_bytes(xml)
            assert (
                "Native Boot eleven-method probe" in xml.decode()
            ), "Test UI not visible"
            adb("shell", "rm", "-f", remote)
            (out / (label + "-activity.log")).write_bytes(
                adb("shell", "dumpsys", "activity", "top")
            )
            (out / (label + "-native-console.log")).write_bytes(
                adb(
                    "logcat",
                    "-d",
                    "-v",
                    "threadtime",
                    "--pid=" + report["stages"][-1]["pid"],
                )
            )
            ledger = own("cat no_backup/foundation-boot/state.json", binary=True)
        else:
            sim("io", simulator, "screenshot", out / (label + ".png"))
            container = Path(
                sim("get_app_container", simulator, package, "data").decode().strip()
            )
            ledger = (
                container / "Library/Application Support/foundation-boot/state.json"
            ).read_bytes()
        value = json.loads(json.loads(ledger)["payload"])
        (out / (label + "-actual-native-ledger.json")).write_text(
            json.dumps(
                {
                    "wholeEnvelopeSha256": hashlib.sha256(ledger).hexdigest(),
                    "payload": value,
                    "readOnly": True,
                },
                indent=2,
            )
            + "\n"
        )
        assert value["bootId"] == report["stages"][-1]["state"]["bootId"]

    def install_boundary(label, key):
        """Read only after target stop, before install or any subsequent launch."""
        if platform == "android":
            assert not adb(
                "shell", "pidof", package, check=False
            ).strip(), "Install boundary must have no target process"
            ledger = own("cat no_backup/foundation-boot/state.json", binary=True)
            package_info = adb("shell", "dumpsys", "package", package).decode()
            (out / (label + "-package.log")).write_text(package_info)
            uid = re.search(r"^\s*userId=(\d+)\s*$", package_info, re.M)
            first = re.search(r"^\s*firstInstallTime=(.+)$", package_info, re.M)
            last = re.search(r"^\s*lastUpdateTime=(.+)$", package_info, re.M)
            assert uid and first and last, "Actual package UID/install times required"
            result = {
                "uid": uid.group(1),
                "firstInstallTime": first.group(1).strip(),
                "lastUpdateTime": last.group(1).strip(),
            }
        else:
            listing = sim("spawn", simulator, "launchctl", "list").decode()
            assert not any(
                package in line and line.split()[0].isdigit()
                for line in listing.splitlines()
            ), "Install boundary must have no target process"
            container = Path(
                sim("get_app_container", simulator, package, "data").decode().strip()
            )
            ledger = (
                container / "Library/Application Support/foundation-boot/state.json"
            ).read_bytes()
            metadata = container / ".com.apple.mobile_container_manager.metadata.plist"
            raw = metadata.read_bytes()
            mcm = plistlib.loads(raw)
            assert (
                mcm.get("MCMMetadataIdentifier") == package
            ), "Actual MCM app identifier required"
            installed = (
                sim("get_app_container", simulator, package, "app").decode().strip()
            )
            inspector = ROOT / "packages/tooling/ios-candidate-key-signing-gate.mjs"
            code = (
                "import {inspectSignedIOSApp} from "
                + json.dumps(str(inspector))
                + ";console.log(JSON.stringify(inspectSignedIOSApp(process.argv[1])));"
            )
            actual_signature = json.loads(
                run(
                    [shutil.which("node"), "--input-type=module", "-e", code, installed]
                ).decode()
            )
            expected = json.loads(
                (ROOT / source["products"][key]["nativeProof"]).read_text()
            )["after"]
            assert (
                actual_signature["info"]["CFBundleIdentifier"] == package
                and actual_signature["entitlements"] == expected["entitlements"]
            )
            result = {
                "container": str(container),
                "mcm": {
                    "identifier": mcm["MCMMetadataIdentifier"],
                    "uuid": str(mcm.get("MCMMetadataUUID", container.name)),
                    "keys": sorted(mcm),
                    "bytes": len(raw),
                    "sha256": hashlib.sha256(raw).hexdigest(),
                    "base64": base64.b64encode(raw).decode(),
                },
                "embeddedIdentity": actual_signature["entitlements"],
                "actualInstalledSignature": actual_signature,
            }
        log = out / (label + "-sealed-ledger.log")
        log.write_bytes(ledger)
        result.update(
            {
                "sealedLedgerPath": str(log.relative_to(ROOT)),
                "sealedLedgerSha256": hashlib.sha256(ledger).hexdigest(),
                "sealedLedgerBytes": len(ledger),
                "readOnlyBeforeStartup": True,
            }
        )
        return result

    try:
        # Verify actual package identities/signatures before ANY adb mutation.
        product_identity(ROOT, source, platform, mode, package, report)
        with socket.socket() as probe:
            assert probe.connect_ex(("127.0.0.1", port)) != 0, "HTTP port occupied"
        server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        if platform == "android":
            avd_root = Path.home() / ".android/avd"
            report["priorAvdNames"] = sorted(p.stem for p in avd_root.glob("*.ini"))
            assert (
                device_name not in report["priorAvdNames"]
                and not (avd_root / (device_name + ".avd")).exists()
            ), "Refusing preexisting AVD"
            report["priorAdbDevices"] = run(
                [SDK / "platform-tools/adb", "devices", "-l"]
            ).decode()
            assert serial not in report["priorAdbDevices"]
            for candidate in [args.emulator_port, args.emulator_port + 1]:
                with socket.socket() as probe:
                    assert probe.connect_ex(("127.0.0.1", candidate)) != 0
            image = SDK / "system-images/android-34/default/arm64-v8a/source.properties"
            assert image.is_file()
            report["systemImageSourceProperties"] = {
                "sha256": sha(image),
                "utf8": image.read_text(),
            }
            run(
                [
                    SDK / "cmdline-tools/latest/bin/avdmanager",
                    "create",
                    "avd",
                    "--name",
                    device_name,
                    "--package",
                    "system-images;android-34;default;arm64-v8a",
                    "--device",
                    "pixel_7",
                ],
                data=b"no\n",
                timeout=120,
            )
            report["createdDevice"] = {
                "name": device_name,
                "serial": serial,
                "newInstance": True,
            }
            save()
            emulator_log = (out / "emulator.log").open("wb")
            emulator = subprocess.Popen(
                [
                    str(SDK / "emulator/emulator"),
                    "-avd",
                    device_name,
                    "-port",
                    str(args.emulator_port),
                    "-no-window",
                    "-no-audio",
                    "-no-boot-anim",
                ],
                stdout=emulator_log,
                stderr=subprocess.STDOUT,
            )
            owned = True
            for _ in range(240):
                if emulator.poll() is not None:
                    raise RuntimeError("New owned emulator exited")
                if (
                    adb("shell", "getprop", "sys.boot_completed", check=False).strip()
                    == b"1"
                ):
                    break
                time.sleep(0.5)
            else:
                raise TimeoutError("New owned emulator startup")
            assert device_name.encode() in adb("emu", "avd", "name")
            assert not adb(
                "shell", "pm", "path", package, check=False
            ).strip(), "New device unexpectedly has target app"
            report["reverseBefore"] = adb("reverse", "--list").decode()
            assert "tcp:" + str(port) not in report["reverseBefore"]
        else:
            inventory = json.loads(sim("list", "devices", "-j"))
            report["priorSimulatorInventory"] = inventory
            assert not any(
                p["name"] == device_name
                for group in inventory["devices"].values()
                for p in group
            ), "Refusing preexisting simulator name"
            runtimes = json.loads(sim("list", "runtimes", "-j"))["runtimes"]
            candidates = [
                r for r in runtimes if r["isAvailable"] and r["version"] == "26.5"
            ]
            assert len(candidates) == 1
            runtime = candidates[0]
            device_type = "com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro"
            assert any(
                t["identifier"] == device_type for t in runtime["supportedDeviceTypes"]
            )
            simulator = (
                sim("create", device_name, device_type, runtime["identifier"])
                .decode()
                .strip()
            )
            created_simulator = True
            report["createdDevice"] = {
                "name": device_name,
                "udid": simulator,
                "runtime": runtime["identifier"],
                "newInstance": True,
            }
            save()
            sim("boot", simulator)
            owned = True
            sim("bootstatus", simulator, "-b", timeout=180)
            assert package not in json.loads(
                sim("listapps", simulator)
            ), "New simulator unexpectedly has target app"
        stages = (
            ["external-first", "external-cold"]
            if mode == "external"
            else [
                "main-old-write",
                "main-new-read",
                "main-old-read",
                "main-new-restore",
                "main-new-cold",
            ]
        )
        prepared = {}
        if platform == "ios":
            for key in (
                ["external-ios"]
                if mode == "external"
                else ["main-old-ios", "main-new-ios"]
            ):
                directory = temp / key
                directory.mkdir()
                archive = ROOT / source["products"][key]["path"]
                # Frozen generated archives are already validated by builder;
                # normal tar preserves Framework symlinks and original identity.
                run(["tar", "-xzf", archive, "-C", directory])
                apps = [
                    p for p in directory.iterdir() if p.is_dir() and p.suffix == ".app"
                ]
                assert len(apps) == 1
                prepared[key] = apps[0]
        for index, phase in enumerate(stages):
            previous = report["stages"][-1] if report["stages"] else None
            with lock:
                selected.clear()
                selected.update(
                    {
                        "runId": source["runId"],
                        "phase": phase,
                        "stageToken": uuid.uuid4().hex,
                    }
                )
                if previous:
                    selected.update(
                        {
                            "previousBootId": previous["state"]["bootId"],
                            "previousRevision": previous["state"]["revision"],
                        }
                    )
                    if previous.get("journal"):
                        selected["expectedJournal"] = previous["journal"]
            key = (
                "external-" + platform
                if mode == "external"
                else (
                    "main-old-"
                    if phase in ["main-old-write", "main-old-read"]
                    else "main-new-"
                )
                + platform
            )
            needs_install = index == 0 or (
                mode == "main-upgrade" and phase != "main-new-cold"
            )
            boundary = None
            if platform == "android":
                if index > 0:
                    adb("shell", "am", "force-stop", package)
                if needs_install and index > 0:
                    boundary = {
                        "phase": phase,
                        "before": install_boundary(
                            phase + "-before-install",
                            (
                                "main-new-android"
                                if phase == "main-old-read"
                                else "main-old-android"
                            ),
                        ),
                    }
                    report.setdefault("installBoundaries", []).append(boundary)
                    save()
                if needs_install:
                    adb(
                        "install",
                        "-r",
                        "-d",
                        ROOT / source["originalProducts"][key]["path"],
                        timeout=120,
                    )
                    actual = (
                        adb("shell", "pm", "path", package)
                        .decode()
                        .strip()
                        .removeprefix("package:")
                    )
                    assert (
                        hashlib.sha256(
                            adb("exec-out", "cat", actual, binary=True)
                        ).hexdigest()
                        == source["originalProducts"][key]["sha256"]
                    )
                    if boundary:
                        boundary["after"] = install_boundary(
                            phase + "-after-install-before-startup", key
                        )
                        save()
                        assert_install_preserved(
                            boundary["before"], boundary["after"], platform
                        )
                        boundary["rawSealedBytesPreserved"] = True
                adb("shell", "am", "force-stop", package)
                if index == 0:
                    present = (
                        own("if test -f " + pref + "; then echo PRESENT; fi").strip()
                        == b"PRESENT"
                    )
                    pref_before = own("cat " + pref, binary=True) if present else None
                    document = (
                        ET.fromstring(pref_before) if pref_before else ET.Element("map")
                    )
                    for child in list(document):
                        if child.get("name") == "debug_http_host":
                            document.remove(child)
                    ET.SubElement(
                        document, "string", {"name": "debug_http_host"}
                    ).text = "127.0.0.1:" + str(port)
                    value = ET.tostring(document)
                    own("mkdir -p shared_prefs; cat > " + pref, data=value)
                    assert own("cat " + pref, binary=True) == value
                    pref_changed = True
                    adb("reverse", "tcp:" + str(port), "tcp:" + str(port))
                    reverse = True
                run_result = adb(
                    "shell", "am", "start", "-W", "-n", package + "/.MainActivity"
                )
                (out / (phase + "-launch.log")).write_bytes(run_result)
                process = ""
                for _ in range(100):
                    process = (
                        adb("shell", "pidof", package, check=False).decode().strip()
                    )
                    if process:
                        break
                    time.sleep(0.1)
                assert re.fullmatch(
                    r"\d+", process
                ), "Single actual target PID required"
            else:
                sim("terminate", simulator, package, check=False)
                if console:
                    console.wait(timeout=15)
                    console_handle.close()
                if needs_install and index > 0:
                    previous_key = report["stages"][-1]["productKey"]
                    boundary = {
                        "phase": phase,
                        "before": install_boundary(
                            phase + "-before-install", previous_key
                        ),
                    }
                    report.setdefault("installBoundaries", []).append(boundary)
                    save()
                if needs_install:
                    sim("install", simulator, prepared[key])
                    if boundary:
                        boundary["after"] = install_boundary(
                            phase + "-after-install-before-startup", key
                        )
                        save()
                        assert_install_preserved(
                            boundary["before"], boundary["after"], platform
                        )
                        boundary["rawSealedBytesPreserved"] = True
                console_handle = (out / (phase + "-native-console.log")).open("wb")
                console = subprocess.Popen(
                    ["xcrun", "simctl", "launch", "--console-pty", simulator, package],
                    stdout=console_handle,
                    stderr=subprocess.STDOUT,
                )
                process = ""
                for _ in range(100):
                    listing = sim("spawn", simulator, "launchctl", "list").decode()
                    matches = [
                        line.split()[0]
                        for line in listing.splitlines()
                        if package in line and line.split()[0].isdigit()
                    ]
                    if len(matches) == 1:
                        process = matches[0]
                        break
                    time.sleep(0.1)
                assert process, "Actual simulator process PID required"
            completed = wait_completed(selected["stageToken"])
            if previous:
                assert (
                    process != previous["pid"]
                    and completed["realm"] != previous["realm"]
                )
            stage = {
                "phase": phase,
                "pid": process,
                "realm": completed["realm"],
                "state": completed["value"]["state"],
                "journal": completed["value"].get("journal"),
                "productKey": key,
                "productSha256": source["originalProducts"][key]["sha256"],
                "stageToken": selected["stageToken"],
                "installedThisStage": needs_install,
            }
            report["stages"].append(stage)
            save()
            capture(phase)
        report["status"] = (
            "PASSED_ACTUAL_OS_NATIVE_BOOT_BRIDGE_AND_SAME_INSTALL_HISTORY"
            if mode == "main-upgrade"
            else "PASSED_ACTUAL_OS_FRESH_ONLY_NATIVE_BOOT_ELEVEN_METHODS_AND_COLD"
        )
    except Exception as error:
        report["status"] = "FAILED"
        report["error"] = repr(error)
        raise
    finally:
        errors = []

        def cleanup_step(action):
            try:
                action()
            except Exception as error:
                errors.append(repr(error))

        if owned:
            if platform == "android":

                def stop_android():
                    adb("shell", "am", "force-stop", package)
                    report["cleanup"]["targetPidAfterStop"] = (
                        adb("shell", "pidof", package, check=False).decode().strip()
                    )

                cleanup_step(stop_android)

                def restore_preferences():
                    if pref_changed:
                        if pref_before is None:
                            own("rm -f " + pref)
                        else:
                            own("cat > " + pref, data=pref_before)
                            assert own("cat " + pref, binary=True) == pref_before
                        report["cleanup"]["debugTransportPreferencesRestored"] = True

                cleanup_step(restore_preferences)

                def remove_reverse():
                    if reverse:
                        adb("reverse", "--remove", "tcp:" + str(port))
                        report["cleanup"]["reverseAfter"] = adb(
                            "reverse", "--list"
                        ).decode()

                cleanup_step(remove_reverse)

                def shutdown_android():
                    adb("emu", "kill")
                    emulator.wait(timeout=40)
                    report["cleanup"]["ownedEmulatorExited"] = (
                        emulator.poll() is not None
                    )

                cleanup_step(shutdown_android)
            else:

                def stop_ios():
                    sim("terminate", simulator, package, check=False)
                    if console:
                        console.wait(timeout=15)
                        console_handle.close()

                cleanup_step(stop_ios)
        if created_simulator:

            def shutdown_ios():
                inventory = json.loads(sim("list", "devices", "-j"))
                entry = next(
                    p
                    for group in inventory["devices"].values()
                    for p in group
                    if p["udid"] == simulator
                )
                assert entry["name"] == device_name
                if entry["state"] != "Shutdown":
                    sim("shutdown", simulator)
                final = json.loads(sim("list", "devices", "-j"))
                report["cleanup"]["ownedSimulatorState"] = next(
                    p["state"]
                    for group in final["devices"].values()
                    for p in group
                    if p["udid"] == simulator
                )

            cleanup_step(shutdown_ios)
        if server:
            cleanup_step(server.shutdown)
            cleanup_step(server.server_close)
        if emulator_log:
            cleanup_step(emulator_log.close)
        cleanup_step(lambda: shutil.rmtree(temp))
        report["cleanup"].update(
            {
                "errors": errors,
                "temporaryWorkspaceRemoved": not temp.exists(),
                "deviceDataPreserved": True,
                "noWipeClearUninstallOrNativeFileMutation": True,
            }
        )
        if errors and report["status"].startswith("PASSED"):
            report["status"] = "FAILED_CLEANUP"
        save()


if __name__ == "__main__":
    main()
