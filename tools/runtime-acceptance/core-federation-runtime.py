#!/usr/bin/env python3
"""Run actual Federation test bundles on owned Android/iOS RN/Hermes hosts.

No app-data clear, native build, production module enrollment or signed manifest
modification. iOS substitutes explicit test JS in an identity-preserving app copy.
"""
import argparse
import base64
import datetime
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import socket
import subprocess
import tarfile
import tempfile
import threading
import time
from urllib.parse import urlsplit, unquote
import xml.etree.ElementTree as ET
from core_federation_log import parse_native_records

ROOT = Path(__file__).resolve().parents[2]
NODE = Path(
    "/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
)
SDK = Path.home() / "Library/Android/sdk"
AVD = "foundation_connectivity_delivery_api34_20261024"
SIM = "D1245761-6D7F-4434-A709-2C3F85FF6E9F"
APK = ROOT / "artifacts/foundation-v2/config-upgrade/main-mobile/Boilerplate-debug.apk"
IOS = (
    ROOT
    / "artifacts/foundation-v2/config-upgrade/main-mobile/Boilerplate-release.app.tgz"
)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--platform", choices=["android", "ios"], required=True)
    parser.add_argument("--build", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--emulator-port", type=int, default=5584)
    args = parser.parse_args()
    build, out = args.build.resolve(), args.out.resolve()
    out.relative_to(ROOT / "artifacts/foundation-v2/core-federation")
    built = json.loads((build / "verification.json").read_text())
    assert (
        built["status"] == "PASSED_TEST_JS_FEDERATION_BUILDS_NOT_OS"
        and not built["inputDrift"]
    )
    out.mkdir(parents=True, exist_ok=False)
    run_id, port, platform = built["runId"], built["port"], args.platform
    package = (
        "com.boilerplate"
        if platform == "android"
        else "org.reactjs.native.example.Boilerplate"
    )
    serial = "emulator-" + str(args.emulator_port)
    work = Path(tempfile.mkdtemp(prefix="foundation-core-mf-runtime-"))
    report = {
        "status": "RUNNING",
        "runId": run_id,
        "platform": platform,
        "applicationId": package,
        "buildReportSha256": sha((build / "verification.json").read_bytes()),
        "runnerSha256": sha(Path(__file__).read_bytes()),
        "startedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "commands": [],
        "stages": [],
    }
    records, requests, selected = [], [], {"variant": "good"}
    mutex = threading.RLock()
    server = emulator = emulator_log = console_child = console_handle = (
        native_log_child
    ) = native_log_handle = None
    native_log_path = out / "ios-native-console.log"
    console_path = None
    container = None
    owned = reverse = pref_changed = False
    before_pref = None
    cache_before = {}
    cache_directory = None
    source_paths = [
        Path(__file__).resolve(),
        Path(__file__).with_name("core_federation_log.py"),
        Path(__file__).with_name("prepare-core-federation-ios.mjs"),
        ROOT / "packages/tooling/ios-candidate-key-signing-gate.mjs",
    ]
    snapshots = [
        {
            "path": str(p.relative_to(ROOT)),
            "sha256": sha(p.read_bytes()),
            "bytes": p.stat().st_size,
            "utf8Source": p.read_text(),
        }
        for p in source_paths
    ]
    (out / "executed-inputs.json").write_text(json.dumps(snapshots, indent=2) + "\n")

    def save():
        with mutex:
            (out / "runtime-report.json").write_text(
                json.dumps(report, indent=2) + "\n"
            )
            (out / "records.json").write_text(json.dumps(records, indent=2) + "\n")
            (out / "served-responses.json").write_text(
                json.dumps(requests, indent=2) + "\n"
            )

    def command(argv, check=True, timeout=60, input=None, log_output=True):
        result = subprocess.run(
            list(map(str, argv)), capture_output=True, timeout=timeout, input=input
        )
        with mutex:
            report["commands"].append(
                {
                    "argv": list(map(str, argv)),
                    "exitCode": result.returncode,
                    "stdout": (
                        result.stdout.decode(errors="replace")
                        if log_output
                        else "<binary " + str(len(result.stdout)) + " bytes>"
                    ),
                    "stderr": result.stderr.decode(errors="replace"),
                }
            )
            save()
        if check and result.returncode:
            raise RuntimeError(str(report["commands"][-1]))
        return result.stdout

    def adb(*parts, **options):
        return command([SDK / "platform-tools/adb", "-s", serial, *parts], **options)

    def own(script, **options):
        return adb(
            "shell", "run-as", package, "sh", "-c", shlex.quote(script), **options
        )

    def sim(*parts, **options):
        return command(["xcrun", "simctl", *parts], **options)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_GET(self):
            path = unquote(urlsplit(self.path).path)
            if path == "/status":
                body, mime, source = b"packager-status:running", "text/plain", None
            else:
                if path.startswith("/index.bundle"):
                    target = (
                        build / "host" / platform / selected["variant"] / "index.bundle"
                    )
                elif path.startswith("/index.map"):
                    target = (
                        build / "host" / platform / selected["variant"] / "index.map"
                    )
                else:
                    target = (build / path.lstrip("/")).resolve()
                try:
                    target.relative_to(build)
                except ValueError:
                    self.send_error(403)
                    return
                if not target.is_file():
                    self.send_error(404)
                    return
                body, mime, source = (
                    target.read_bytes(),
                    (
                        "application/json"
                        if target.suffix in [".json", ".map"]
                        else "application/javascript"
                    ),
                    str(target.relative_to(build)),
                )
            checksum = sha(body)
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
            with mutex:
                requests.append(
                    {
                        "url": self.path,
                        "platform": platform,
                        "hostVariant": selected["variant"],
                        "source": source,
                        "bytes": len(body),
                        "sha256": checksum,
                        "status": 200,
                        "at": time.time(),
                    }
                )
                if source and not (out / ("served-" + checksum + ".bundle")).exists():
                    (out / ("served-" + checksum + ".bundle")).write_bytes(body)
                save()

        def do_POST(self):
            if self.path != "/records":
                self.send_error(404)
                return
            value = json.loads(
                self.rfile.read(int(self.headers.get("Content-Length", 0)))
            )
            if value.get("runId") != run_id or value.get("platform") != platform:
                self.send_error(403)
                return
            with mutex:
                existing = next(
                    (
                        r
                        for r in records
                        if r["realm"] == value["realm"]
                        and r["ordinal"] == value["ordinal"]
                    ),
                    None,
                )
                if existing is None:
                    records.append(
                        {
                            **value,
                            "collectorReceivedAt": time.time(),
                            "evidenceSource": "http",
                        }
                    )
                else:
                    existing["collectorReceivedAt"] = time.time()
                save()
            self.send_response(204)
            self.end_headers()

    def absorb_native_row(row, source):
        if row.get("runId") != run_id or row.get("platform") != platform:
            return
        with mutex:
            existing = next(
                (
                    r
                    for r in records
                    if r["realm"] == row["realm"] and r["ordinal"] == row["ordinal"]
                ),
                None,
            )
            if existing is None:
                records.append({**row, "evidenceSource": source})
            else:
                existing["alsoObservedInNativeEvidence"] = True

    def refresh_native_records():
        if platform == "android":
            raw = adb(
                "logcat",
                "-d",
                "-v",
                "raw",
                "-s",
                "ReactNativeJS:V",
                check=False,
                log_output=False,
            )
            (out / "native-console.log").write_bytes(raw)
        elif console_path and console_path.is_file():
            raw = (
                console_path.read_bytes()
                + b"\n"
                + (native_log_path.read_bytes() if native_log_path.is_file() else b"")
            )
            if container:
                directory = (
                    container
                    / "Library/Application Support/foundation/staging/core-federation"
                    / run_id
                )
                if directory.is_dir():
                    for file in directory.glob("*.json"):
                        data = file.read_bytes()
                        try:
                            native_rows = json.loads(data)
                        except ValueError:
                            continue
                        assert isinstance(native_rows, list)
                        (out / ("native-record-" + file.name)).write_bytes(data)
                        for row in native_rows:
                            absorb_native_row(row, "ios-native-staging-file")
        else:
            return
        for parsed in parse_native_records(
            raw.decode(errors="replace"), run_id, platform
        ):
            absorb_native_row(
                parsed["value"],
                "android-logcat" if platform == "android" else "ios-native-log",
            )
        save()

    def wait_completion(since):
        until = time.monotonic() + 100
        while time.monotonic() < until:
            refresh_native_records()
            with mutex:
                current = records[since:]
            failures = [r for r in current if r["kind"] == "failed"]
            if failures:
                raise RuntimeError("Actual RN probe failed: " + json.dumps(failures))
            done = [r for r in current if r["kind"] == "completed"]
            if done:
                return done[-1], current
            time.sleep(0.2)
        raise TimeoutError(
            "No completed actual RN probe; native recovery or runtime failure is not bypassed"
        )

    def cache_snapshot():
        if platform == "android":
            names = (
                own("find files/scripts -type f 2>/dev/null", check=False)
                .decode()
                .splitlines()
            )
            return {
                name: own("cat " + shlex.quote(name), log_output=False)
                for name in names
            }
        return (
            {
                str(p.relative_to(cache_directory)): p.read_bytes()
                for p in cache_directory.rglob("*")
                if p.is_file()
            }
            if cache_directory.is_dir()
            else {}
        )

    def capture(label, variant):
        if platform == "android":
            remote = "/sdcard/" + run_id + ".xml"
            adb("shell", "uiautomator", "dump", remote)
            xml = adb("exec-out", "cat", remote)
            (out / (label + ".uiautomator.xml")).write_bytes(xml)
            nodes = list(ET.fromstring(xml).iter("node"))
            if variant == "good":
                assert any(
                    n.get("text") == "Core Federation verification" for n in nodes
                )
                assert any(n.get("text") == "completed" for n in nodes)
            (out / (label + ".png")).write_bytes(
                adb("exec-out", "screencap", "-p", log_output=False)
            )
            (out / (label + "-activity.log")).write_bytes(
                adb("shell", "dumpsys", "activity", "top")
            )
            adb("shell", "rm", "-f", remote)
        else:
            sim("io", SIM, "screenshot", out / (label + ".png"))

    def assert_records(rows, variant):
        assert rows and all(row["hermes"] and row["variant"] == variant for row in rows)
        assert len({row["realm"] for row in rows}) == 1
        kinds = [row["kind"] for row in rows]
        completed_row = next(
            row for row in reversed(rows) if row["kind"] == "completed"
        )
        assert "mounted" in kinds and "host-ready" in kinds
        expected_remote = (
            "core_remote_incompatible"
            if variant == "incompatible"
            else "core_remote_good"
        )
        assert any(
            row["kind"] == "script-loaded" and row.get("scriptId") == expected_remote
            for row in rows
        ), "Native ScriptManager must load actual remote entry"
        if variant == "good":
            assert "identity-confirmed" in kinds and "lifetime-confirmed" in kinds
            assert not any(row["kind"] == "shared-rejected" for row in rows)
            assert [x["variant"] for x in completed_row["remoteEvaluations"]] == [
                "good"
            ]
        else:
            assert "identity-confirmed" not in kinds
            assert (
                completed_row["outcome"]
                == (
                    "incompatible-version-rejected"
                    if variant == "incompatible"
                    else "no-provider-rejected"
                )
                and not completed_row["remoteEvaluations"]
            )
            assert any(
                row["kind"] == "shared-rejected" and row["actualFederationErrors"]
                for row in rows
            )

    try:
        with socket.socket() as connection:
            assert (
                connection.connect_ex(("127.0.0.1", port)) != 0
            ), "Collector port in use"
        server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        report["serverPort"] = port
        if platform == "android":
            assert (
                sha(APK.read_bytes())
                == "8cf9bcdf71d79f7304ba773857e4312cf423254d86b21c11d86f4b2bc0aee97f"
            )
            report["originalNativeArchive"] = {
                "path": str(APK.relative_to(ROOT)),
                "sha256": sha(APK.read_bytes()),
            }
            devices = command([SDK / "platform-tools/adb", "devices", "-l"]).decode()
            assert serial not in devices
            for device_port in [args.emulator_port, args.emulator_port + 1]:
                with socket.socket() as connection:
                    assert connection.connect_ex(("127.0.0.1", device_port)) != 0
            emulator_log = (out / "emulator.log").open("w")
            emulator = subprocess.Popen(
                [
                    str(SDK / "emulator/emulator"),
                    "-avd",
                    AVD,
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
                    raise RuntimeError("Owned emulator exited")
                if (
                    adb("shell", "getprop", "sys.boot_completed", check=False).strip()
                    == b"1"
                ):
                    break
                time.sleep(0.5)
            else:
                raise TimeoutError("Owned AVD boot")
            assert (
                AVD.encode() in adb("emu", "avd", "name")
                and adb("shell", "getprop", "ro.build.version.sdk").strip() == b"34"
            )
            report["device"] = {"serial": serial, "avd": AVD, "api": 34}
            prior_observation = adb(
                "exec-out", "cat", "/sdcard/core-mf-observation.xml", check=False
            )
            if prior_observation.startswith(b"<?xml"):
                (out / "prior-r2-observation.uiautomator.xml").write_bytes(
                    prior_observation
                )
                adb("shell", "rm", "-f", "/sdcard/core-mf-observation.xml")
            report["reverseBefore"] = adb("reverse", "--list").decode()
            assert f"tcp:{port}" not in report["reverseBefore"]
            adb("install", "-r", APK, timeout=120)
            adb("shell", "am", "force-stop", package)
            native_path = (
                adb("shell", "pm", "path", package)
                .decode()
                .strip()
                .removeprefix("package:")
            )
            assert (
                sha(adb("exec-out", "cat", native_path, log_output=False))
                == report["originalNativeArchive"]["sha256"]
            )
            report["installedApkUnmodified"] = True
            cache_before = cache_snapshot()
            stale = []
            for name, data in list(cache_before.items()):
                basename = Path(name).name
                mapping = {
                    "core_remote_good.script.bundle": "remote/android/good/core_remote_good.container.bundle",
                    "core_remote_good___federation_expose_Probe.script.bundle": "remote/android/good/__federation_expose_Probe.chunk.bundle",
                    "core_remote_incompatible.script.bundle": "remote/android/incompatible/core_remote_incompatible.container.bundle",
                    "core_remote_incompatible___federation_expose_Probe.script.bundle": "remote/android/incompatible/__federation_expose_Probe.chunk.bundle",
                }
                if basename in mapping:
                    previous_build = (
                        ROOT
                        / "artifacts/foundation-v2/core-federation/build-r1"
                        / mapping[basename]
                    )
                    if previous_build.is_file() and data == previous_build.read_bytes():
                        stale.append(
                            {
                                "name": name,
                                "sha256": sha(data),
                                "sameFrozenR3LoadedBytes": True,
                            }
                        )
                        own("rm -f " + shlex.quote(name))
                        del cache_before[name]
            report["historicalR3OwnedCacheFollowup"] = {
                "removed": stale,
                "scope": "Only four raw-R3-loading IDs whose current bytes equal R3 frozen served scripts; prior R3 cache-empty command retained. Original R3 cleanup error is not rewritten.",
            }
            report["scriptCacheBefore"] = {k: sha(v) for k, v in cache_before.items()}
            prefs = "shared_prefs/" + package + "_preferences.xml"
            existing = own("test -f " + prefs, check=False)
            # A missing file and an empty file are kept distinct.
            had_pref = (
                own("if test -f " + prefs + "; then echo PRESENT; fi").strip()
                == b"PRESENT"
            )
            before_pref = own("cat " + prefs, log_output=False) if had_pref else None
            root = ET.fromstring(before_pref) if before_pref else ET.Element("map")
            for child in list(root):
                if child.attrib.get("name") == "debug_http_host":
                    root.remove(child)
            ET.SubElement(root, "string", {"name": "debug_http_host"}).text = (
                "localhost:" + str(port)
            )
            own("mkdir -p shared_prefs; cat > " + prefs, input=ET.tostring(root))
            pref_changed = True
            assert own("cat " + prefs, log_output=False) == ET.tostring(
                root
            ), "Preference transport must write exact bytes"
            adb("reverse", f"tcp:{port}", f"tcp:{port}")
            reverse = True
        else:
            assert (
                sha(IOS.read_bytes())
                == "1a4355f43cfdf1525426a4c21ecc924c48bcb77a949401bb63df424ed87f1f3c"
            )
            report["originalNativeArchive"] = {
                "path": str(IOS.relative_to(ROOT)),
                "sha256": sha(IOS.read_bytes()),
            }
            inventory = json.loads(sim("list", "devices", "-j"))
            device = next(
                x
                for group in inventory["devices"].values()
                for x in group
                if x["udid"] == SIM
            )
            assert (
                device["name"] == "FoundationAppInfoUpgrade-iOS26-20261025"
                and device["state"] == "Shutdown"
            )
            report["device"] = device
            with tarfile.open(IOS) as archive:
                members = [
                    m
                    for m in archive.getmembers()
                    if not any(x.startswith("._") for x in Path(m.name).parts)
                ]
                for member in members:
                    assert (
                        not Path(member.name).is_absolute()
                        and ".." not in Path(member.name).parts
                    )
                for member in members:
                    assert (
                        member.isdir()
                        or member.isfile()
                        or member.issym()
                        or member.islnk()
                    )
                    if member.issym():
                        assert not Path(member.linkname).is_absolute()
                        (work / member.name).parent.joinpath(
                            member.linkname
                        ).resolve().relative_to(work)
                    if member.islnk():
                        (work / member.linkname).resolve().relative_to(work)
                archive.extractall(work, members=members)
            original_app = next(p for p in work.rglob("*.app") if p.is_dir())
            report["appleDoubleMetadataExcluded"] = True
            sim("boot", SIM)
            owned = True
            sim("bootstatus", SIM, "-b", timeout=120)
            native_log_handle = native_log_path.open("wb")
            native_log_argv = [
                "xcrun",
                "simctl",
                "spawn",
                SIM,
                "log",
                "stream",
                "--style",
                "compact",
                "--level",
                "debug",
                "--predicate",
                'process == "Boilerplate"',
            ]
            native_log_child = subprocess.Popen(
                native_log_argv, stdout=native_log_handle, stderr=subprocess.STDOUT
            )
            report["commands"].append(
                {"argv": native_log_argv, "asyncNativeLog": native_log_path.name}
            )
            time.sleep(0.5)
        previous_pid = None
        previous_realm = None
        for label, variant in [
            ("first", "good"),
            ("process-cold", "good"),
            ("incompatible", "incompatible"),
            ("no-provider", "no-provider"),
        ]:
            selected["variant"] = variant
            since = len(records)
            if platform == "android":
                adb("shell", "am", "force-stop", package)
                (out / (label + "-launch.log")).write_bytes(
                    adb("shell", "am", "start", "-n", package + "/.MainActivity")
                )
                pid = ""
                for _ in range(100):
                    pid = adb("shell", "pidof", package, check=False).decode().strip()
                    if pid:
                        break
                    time.sleep(0.1)
                assert pid, "Asynchronous Activity launch did not start a process"
            else:
                app = work / (label + ".app")
                command(
                    [
                        NODE,
                        ROOT
                        / "tools/runtime-acceptance/prepare-core-federation-ios.mjs",
                        original_app,
                        build / "host/ios" / variant / "index.bundle",
                        app,
                        out / (label + "-app-proof.json"),
                    ],
                    timeout=90,
                )
                sim("terminate", SIM, package, check=False)
                sim("install", SIM, app)
                container = Path(
                    sim("get_app_container", SIM, package, "data").decode().strip()
                )
                cache_directory = container / "Library" / package / "scripts"
                if label == "first":
                    cache_before = cache_snapshot()
                    report["scriptCacheBefore"] = {
                        k: sha(v) for k, v in cache_before.items()
                    }
                if console_child:
                    console_child.wait(timeout=10)
                    console_handle.close()
                console_path = out / (label + "-launch-console.log")
                console_handle = console_path.open("wb")
                launch_argv = [
                    "xcrun",
                    "simctl",
                    "launch",
                    "--console-pty",
                    SIM,
                    package,
                ]
                console_child = subprocess.Popen(
                    launch_argv, stdout=console_handle, stderr=subprocess.STDOUT
                )
                report["commands"].append(
                    {"argv": launch_argv, "asyncConsoleLog": console_path.name}
                )
                pid = None
                for _ in range(100):
                    text = console_path.read_text(errors="replace")
                    match = re.search(
                        re.escape(package) + r":\s*([0-9]+)", text
                    ) or re.search(r"Boilerplate\[([0-9]+):", text)
                    if match:
                        pid = match.group(1)
                        break
                    time.sleep(0.1)
                assert pid, "Simulator launch did not report PID"
            completed, rows = wait_completion(since)
            assert_records(rows, variant)
            assert pid and (previous_pid is None or pid != previous_pid)
            assert previous_realm is None or completed["realm"] != previous_realm
            capture(label, variant)
            report["stages"].append(
                {
                    "label": label,
                    "variant": variant,
                    "pid": pid,
                    "realm": completed["realm"],
                    "firstRecordOrdinal": rows[0]["ordinal"],
                    "recordCount": len(rows),
                    "outcome": completed["outcome"],
                    "screenshotSha256": sha((out / (label + ".png")).read_bytes()),
                }
            )
            save()
            previous_pid, previous_realm = pid, completed["realm"]
        assert all(request["status"] == 200 for request in requests)
        assert any(
            request["source"]
            and "remote/" in request["source"]
            and "container.bundle" in request["source"]
            for request in requests
        )
        report["status"] = (
            "PASS_REAL_RN_HERMES_FEDERATION_IDENTITY_LIFETIME_STRICT_REJECTION"
        )
    except Exception as error:
        report.update({"status": "FAILED", "error": repr(error)})
        refresh_native_records()
        if owned and platform == "android":
            (out / "failure-logcat.log").write_bytes(
                adb("logcat", "-d", "-v", "threadtime", check=False)
            )
            (out / "failure.png").write_bytes(
                adb("exec-out", "screencap", "-p", check=False, log_output=False)
            )
            remote_xml = "/sdcard/" + run_id + "-failure.xml"
            adb("shell", "uiautomator", "dump", remote_xml, check=False)
            (out / "failure.uiautomator.xml").write_bytes(
                adb("exec-out", "cat", remote_xml, check=False)
            )
            adb("shell", "rm", "-f", remote_xml, check=False)
        if owned and platform == "ios":
            sim("io", SIM, "screenshot", out / "failure.png", check=False)
        raise
    finally:
        errors = []

        def clean(label, fn):
            try:
                fn()
            except Exception as error:
                errors.append(label + ": " + repr(error))

        if owned:
            if platform == "android":
                clean("stop-app", lambda: adb("shell", "am", "force-stop", package))
            else:
                clean("stop-app", lambda: sim("terminate", SIM, package, check=False))
                if console_child:
                    try:
                        console_child.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        console_child.terminate()
                        console_child.wait(timeout=5)
                    console_handle.close()
            refresh_native_records()

            def restore_scripts():
                after = cache_snapshot()
                changed = []
                allowed = set()
                for event in records:
                    if event["kind"] != "script-loading":
                        continue
                    allowed.add(
                        (str(event["caller"]) + "_" if event.get("caller") else "")
                        + str(event["scriptId"])
                        + ".script.bundle"
                    )
                for name in set(cache_before) | set(after):
                    if cache_before.get(name) == after.get(name):
                        continue
                    assert Path(name).name in allowed, (
                        "Refusing unobserved cache cleanup: " + name
                    )
                    changed.append(
                        {
                            "name": name,
                            "before": (
                                sha(cache_before[name])
                                if name in cache_before
                                else None
                            ),
                            "after": sha(after[name]) if name in after else None,
                        }
                    )
                    if platform == "android":
                        if name in cache_before:
                            own("cat > " + shlex.quote(name), input=cache_before[name])
                        else:
                            own("rm -f " + shlex.quote(name))
                    else:
                        path = cache_directory / name
                        if name in cache_before:
                            path.write_bytes(cache_before[name])
                        else:
                            path.unlink()
                final = cache_snapshot()
                assert final == cache_before
                report["scriptCacheRestored"] = {
                    "exactNamesOnly": True,
                    "changes": changed,
                    "matchesOriginalBytes": True,
                }

            clean("script-cache-restore", restore_scripts)
            if platform == "ios" and container:

                def clean_evidence():
                    directory = (
                        container
                        / "Library/Application Support/foundation/staging/core-federation"
                        / run_id
                    )
                    removed = []
                    if directory.is_dir():
                        for file in directory.iterdir():
                            assert (
                                file.is_file()
                                and not file.is_symlink()
                                and file.suffix == ".json"
                            )
                            data = file.read_bytes()
                            value = json.loads(data)
                            assert all(
                                row.get("runId") == run_id
                                and row.get("platform") == "ios"
                                for row in value
                            )
                            (out / ("native-record-" + file.name)).write_bytes(data)
                            removed.append(
                                {
                                    "name": file.name,
                                    "bytes": len(data),
                                    "sha256": sha(data),
                                }
                            )
                            file.unlink()
                        directory.rmdir()
                    report["nativeEvidenceArchivedAndRemoved"] = {
                        "ownRunOnly": True,
                        "files": removed,
                        "runDirectoryRemoved": not directory.exists(),
                    }

                clean("own-staging-evidence", clean_evidence)
            if platform == "android":
                if pref_changed:

                    def restore_pref():
                        if before_pref is not None:
                            own("cat > " + prefs, input=before_pref)
                            assert own("cat " + prefs, log_output=False) == before_pref
                        else:
                            own("rm -f " + prefs)

                    clean("preferences-restore", restore_pref)
                if reverse:
                    clean(
                        "remove-reverse",
                        lambda: adb("reverse", "--remove", f"tcp:{port}"),
                    )
                clean("shutdown-owned-avd", lambda: adb("emu", "kill"))
                if emulator:
                    try:
                        emulator.wait(timeout=30)
                    except subprocess.TimeoutExpired:
                        errors.append("Owned emulator did not stop normally")
            else:
                if native_log_child:
                    native_log_child.terminate()
                    try:
                        native_log_child.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        native_log_child.kill()
                        native_log_child.wait(timeout=5)
                    native_log_handle.close()
                clean("shutdown-owned-sim", lambda: sim("shutdown", SIM))
        if server:
            server.shutdown()
            server.server_close()
        if emulator_log:
            emulator_log.close()
        shutil.rmtree(work)
        report["executionEndSourceHashes"] = {
            str(p.relative_to(ROOT)): sha(p.read_bytes()) for p in source_paths
        }
        report["cleanup"] = {
            "errors": errors,
            "temporaryRootRemoved": not work.exists(),
            "serverClosed": True,
            "ownedDeviceNormallyStopped": owned
            and not any("shutdown" in e or "emulator" in e.lower() for e in errors),
            "preferencesRestored": platform != "android"
            or not pref_changed
            or not any("preferences" in e for e in errors),
            "noClearUninstallGrantWipeOrAuthorityStoreRewrite": True,
        }
        report["finishedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        save()
        if errors:
            raise RuntimeError("Cleanup errors: " + repr(errors))


if __name__ == "__main__":
    main()
