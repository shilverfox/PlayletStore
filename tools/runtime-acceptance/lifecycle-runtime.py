#!/usr/bin/env python3
"""Real RN/Hermes Lifecycle SDK probe on explicitly owned test applications.
No lifecycle events are synthesized. Original generated native products remain
unchanged; iOS uses a documented JS-only app copy and Android uses a test Metro
entry rewrite. Loopback HTTP provides test control/records without ATS changes.
"""
import argparse
import datetime
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import shutil
import shlex
import socket
import subprocess
import tarfile
import tempfile
import threading
import time
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
SDK = Path.home() / "Library/Android/sdk"
APP_ID = "org.example.lifecycleconsumer"
COMPONENT = "LifecycleConsumer"
NODE = Path(
    "/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
)


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def run_probe(args):
    output = Path(args.output).resolve()
    output.mkdir(parents=True, exist_ok=False)
    consumer = Path(args.consumer).resolve()
    probe = Path(__file__).with_name("lifecycle-probe.js")
    report = {
        "startedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "platform": args.platform,
        "applicationId": APP_ID,
        "executionStartSourceHashes": {
            str(p): sha(p) for p in [Path(__file__).resolve(), probe]
        },
        "consumer": str(consumer),
        "commands": [],
        "stages": [],
        "cleanup": {},
    }
    records = []
    action = "idle"
    server = None
    metro = None
    emulator = None
    started_device = False
    device_authorized = False
    preference_backup = None
    preference_existed = False
    save_lock = threading.RLock()
    reversed_ports = []
    handles = []
    session = f"lifecycle-{args.platform}-{time.time_ns()}"
    report["session"] = session

    def save():
        with save_lock:
            (output / "runtime-report.json").write_text(
                json.dumps(report, indent=2) + "\n"
            )
            (output / "records.json").write_text(json.dumps(records, indent=2) + "\n")

    def command(argv, check=True, timeout=60, binary=False):
        p = subprocess.run(list(map(str, argv)), capture_output=True, timeout=timeout)
        report["commands"].append(
            {
                "argv": list(map(str, argv)),
                "exitCode": p.returncode,
                "stdout": None if binary else p.stdout.decode(errors="replace"),
                "stderr": p.stderr.decode(errors="replace"),
            }
        )
        save()
        if check and p.returncode:
            raise RuntimeError(str(report["commands"][-1]))
        return p.stdout if binary else p.stdout.decode(errors="replace").strip()

    def wait(predicate, description, timeout=45):
        until = time.monotonic() + timeout
        while time.monotonic() < until:
            if any(r["kind"] == "probe-error" for r in records):
                raise RuntimeError(
                    str([r for r in records if r["kind"] == "probe-error"])
                )
            value = predicate()
            if value:
                return value
            time.sleep(0.1)
        raise TimeoutError(description)

    def adb(*arguments, **kwargs):
        return command(
            [SDK / "platform-tools/adb", "-s", args.device, *arguments], **kwargs
        )

    def sim(*arguments, **kwargs):
        return command(["xcrun", "simctl", *arguments], **kwargs)

    def capture(label):
        if args.platform == "android":
            (output / f"{label}.png").write_bytes(
                adb("exec-out", "screencap", "-p", binary=True)
            )
            remote = f"/sdcard/foundation-lifecycle-{session}.xml"
            adb("shell", "uiautomator", "dump", remote)
            (output / f"{label}-uiautomator.xml").write_text(
                adb("shell", "cat", remote)
            )
            adb("shell", "rm", remote)
            (output / f"{label}-activity.txt").write_text(
                adb("shell", "dumpsys", "activity", "top")
            )
        else:
            sim("io", args.device, "screenshot", output / f"{label}.png")
        report["stages"].append(
            {
                "stage": label,
                "recordCount": len(records),
                "screenshotSha256": sha(output / f"{label}.png"),
            }
        )
        save()

    def background_foreground():
        if args.platform == "android":
            adb("shell", "input", "keyevent", "KEYCODE_HOME")
            time.sleep(3)
            adb("shell", "am", "start", "-n", APP_ID + "/.MainActivity")
        else:
            sim("launch", args.device, "com.apple.Preferences")
            time.sleep(3)
            sim("launch", args.device, APP_ID)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_GET(self):
            body = json.dumps({"action": action}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self):
            body = self.rfile.read(int(self.headers["Content-Length"]))
            record = json.loads(body)
            if self.path != "/records" or record.get("session") != session:
                self.send_error(403)
                return
            records.append(record)
            save()
            self.send_response(204)
            self.end_headers()

    try:
        # Offline identity validation precedes device mutation.
        if args.platform == "android":
            if (
                args.device != "emulator-5580"
                or args.avd != "foundation_connectivity_delivery_api34_20261024"
            ):
                raise ValueError(
                    "Only the explicit owned emulator/AVD pair is accepted"
                )
            apk = Path(args.apk).resolve()
            badging = command([SDK / "build-tools/35.0.0/aapt", "dump", "badging", apk])
            found = re.search(r"^package: name='([^']+)'", badging, re.M)
            if not found or found.group(1) != APP_ID:
                raise ValueError("Refusing APK outside the owned Lifecycle consumer")
            report["originalApkSha256"] = sha(apk)
        else:
            if args.device != "173917FB-915D-4908-9823-3574ED1DBF52":
                raise ValueError(
                    "Only the explicit owned iOS 26.5 simulator is accepted"
                )
            app = Path(args.ios_app).resolve()
            info = json.loads(
                command(["plutil", "-convert", "json", "-o", "-", app / "Info.plist"])
            )
            if info["CFBundleIdentifier"] != APP_ID:
                raise ValueError(
                    "Refusing iOS app outside the owned Lifecycle consumer"
                )
            report["originalAppFiles"] = {
                str(p.relative_to(app)): sha(p)
                for p in sorted(app.rglob("*"))
                if p.is_file()
            }
        packages = {}
        for name in ["native-lifecycle", "lifecycle", "core"]:
            package = consumer / "node_modules/@foundation" / name
            metadata = json.loads((package / "package.json").read_text())
            packages[metadata["name"]] = {
                "version": metadata["version"],
                "files": {
                    str(p.relative_to(package)): sha(p)
                    for p in [
                        package / "package.json",
                        *[package / name for name in metadata["files"]],
                    ]
                },
            }
        report["installedPackages"] = packages
        save()
        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        port = server.server_address[1]
        threading.Thread(target=server.serve_forever, daemon=True).start()
        report["collectorPort"] = port
        configuration = {
            "componentName": COMPONENT,
            "endpoint": f"http://localhost:{port}",
            "session": session,
        }
        # Test entry files are additional files, not edits to generated index/App.
        shutil.copyfile(probe, consumer / "lifecycle-probe.js")
        (consumer / "lifecycle-probe-entry.js").write_text(
            "globalThis.__FOUNDATION_LIFECYCLE_PROBE__="
            + json.dumps(configuration)
            + ';\nrequire("./lifecycle-probe");\n'
        )
        report["testEntrySha256"] = sha(consumer / "lifecycle-probe-entry.js")
        if args.platform == "android":
            with socket.socket() as connection:
                if connection.connect_ex(("127.0.0.1", args.metro_port)) == 0:
                    raise ValueError("Metro port already in use")
            state = command(
                [SDK / "platform-tools/adb", "-s", args.device, "get-state"],
                check=False,
            )
            if state != "device":
                if not args.avd or args.device != "emulator-5580":
                    raise ValueError("Only explicit owned emulator-5580 may be started")
                handle = (output / "emulator.log").open("w")
                handles.append(handle)
                emulator = subprocess.Popen(
                    [
                        str(SDK / "emulator/emulator"),
                        "-avd",
                        args.avd,
                        "-port",
                        "5580",
                        "-no-window",
                        "-no-audio",
                        "-no-snapshot-save",
                    ],
                    stdout=handle,
                    stderr=subprocess.STDOUT,
                )
                started_device = True
                until = time.monotonic() + 120
                while time.monotonic() < until:
                    p = subprocess.run(
                        [
                            str(SDK / "platform-tools/adb"),
                            "-s",
                            args.device,
                            "shell",
                            "getprop",
                            "sys.boot_completed",
                        ],
                        capture_output=True,
                        text=True,
                    )
                    if p.returncode == 0 and p.stdout.strip() == "1":
                        break
                    time.sleep(0.5)
                else:
                    raise TimeoutError("Owned emulator boot")
            actual_avd = adb("emu", "avd", "name").splitlines()[0]
            if actual_avd != args.avd:
                raise ValueError("Connected emulator does not match explicit owned AVD")
            device_authorized = True
            response_file = output / "metro-bundle-responses.json"
            configuration_file = consumer / "metro.lifecycle-probe.cjs"
            configuration_file.write_text(
                (
                    "const fs=require('fs'),crypto=require('crypto');\n"
                    "const config=require('./metro.config.cjs');const rows=[];const out=OUTPUT;\n"
                    'config.server={...config.server,enhanceMiddleware:middleware=>(req,res,next)=>{\n'
                    "if(req.url.startsWith('/index.bundle')||req.url.startsWith('/index.map'))req.url=req.url.replace('/index.','/lifecycle-probe-entry.');\n"
                    "if(req.url.includes('.bundle')){let chunks=[];const write=res.write.bind(res),end=res.end.bind(res);"
                    'res.write=(b,...rest)=>{if(b)chunks.push(Buffer.from(b));return write(b,...rest)};res.end=(b,'
                    '...rest)=>{if(b)chunks.push(Buffer.from(b));const bytes=Buffer.concat(chunks),'
                    "hash=crypto.createHash('sha256').update(bytes).digest('hex');"
                    "fs.writeFileSync(out+'/metro-served-'+hash+'.bundle',bytes);rows.push({url:req.url,status:res.statusCode,"
                    "bytes:bytes.length,sha256:hash});fs.writeFileSync(out+'/metro-bundle-responses.json',JSON.stringify(rows,null,"
                    '2));return end(b,...rest)}}return middleware(req,res,next)}};\n'
                    'module.exports=config;\n'
                ).replace(
                    "OUTPUT", json.dumps(str(output))
                )
            )
            report["metroConfigSha256"] = sha(configuration_file)
            handle = (output / "metro.log").open("w")
            handles.append(handle)
            metro = subprocess.Popen(
                [
                    str(NODE),
                    "node_modules/react-native/cli.js",
                    "start",
                    "--config",
                    str(configuration_file),
                    "--port",
                    str(args.metro_port),
                ],
                cwd=consumer,
                stdout=handle,
                stderr=subprocess.STDOUT,
            )
            until = time.monotonic() + 60
            while time.monotonic() < until:
                if metro.poll() is not None:
                    raise RuntimeError("Metro exited")
                try:
                    if (
                        urllib.request.urlopen(
                            f"http://127.0.0.1:{args.metro_port}/status", timeout=1
                        ).status
                        == 200
                    ):
                        break
                except OSError:
                    pass
                time.sleep(0.2)
            else:
                raise TimeoutError("Metro startup")
            adb("reverse", f"tcp:{args.metro_port}", f"tcp:{args.metro_port}")
            reversed_ports.append(args.metro_port)
            adb("reverse", f"tcp:{port}", f"tcp:{port}")
            reversed_ports.append(port)
            adb("install", "-r", apk)
            # Protect and restore existing owned-consumer test preferences.
            preference_path = "shared_prefs/" + APP_ID + "_preferences.xml"
            preference_backup = preference_path + "." + session + ".backup"

            def owned_shell(script):
                return adb("shell", "run-as", APP_ID, "sh", "-c", shlex.quote(script))

            preference_existed = (
                owned_shell("if [ -e " + preference_path + " ]; then echo yes; fi")
                == "yes"
            )
            if preference_existed:
                owned_shell(
                    "test ! -e "
                    + shlex.quote(preference_backup)
                    + " && mv "
                    + preference_path
                    + " "
                    + shlex.quote(preference_backup)
                )
            preference = (
                '<map><string name="debug_http_host">127.0.0.1:'
                + str(args.metro_port)
                + "</string></map>"
            )
            owned_shell(
                "mkdir -p shared_prefs; umask 077; printf %s "
                + shlex.quote(preference)
                + " > "
                + preference_path
            )
            adb("shell", "am", "start", "-n", APP_ID + "/.MainActivity")
        else:
            inventory = json.loads(sim("list", "devices", "-j"))
            existing = [
                d
                for group in inventory["devices"].values()
                for d in group
                if d["udid"] == args.device
            ]
            if len(existing) != 1 or not existing[0]["name"].startswith(
                "FoundationSceneConsumer_26_5_"
            ):
                raise ValueError(
                    "Only the pre-authorized dedicated iOS 26.5 consumer simulator may be used"
                )
            device_authorized = True
            if existing[0]["state"] == "Shutdown":
                sim("boot", args.device)
                started_device = True
                sim("bootstatus", args.device, "-b", timeout=120)
            bundle = output / "lifecycle-probe.jsbundle"
            map_file = output / "lifecycle-probe.map"
            result = subprocess.run(
                [
                    str(NODE),
                    "node_modules/react-native/cli.js",
                    "bundle",
                    "--platform",
                    "ios",
                    "--dev",
                    "false",
                    "--entry-file",
                    "lifecycle-probe-entry.js",
                    "--bundle-output",
                    str(bundle),
                    "--sourcemap-output",
                    str(map_file),
                ],
                cwd=consumer,
                capture_output=True,
                text=True,
                timeout=180,
            )
            (output / "probe-bundle.log").write_text(result.stdout + result.stderr)
            if result.returncode:
                raise RuntimeError("Probe Metro bundle failed")
            report["probeBundleSha256"] = sha(bundle)
            with tempfile.TemporaryDirectory(
                prefix="foundation-lifecycle-ios-product-"
            ) as work:
                probe_app = Path(work) / app.name
                shutil.copytree(app, probe_app, symlinks=True)
                shutil.copyfile(bundle, probe_app / "main.jsbundle")
                changed = [
                    name
                    for name, expected in report["originalAppFiles"].items()
                    if sha(probe_app / name) != expected
                ]
                if changed != ["main.jsbundle"]:
                    raise ValueError(str(changed))
                report["jsOnlyAppChangedFiles"] = changed
                archive = output / "LifecycleConsumer-js-probe.app.tgz"
                with tarfile.open(archive, "w:gz") as packed:
                    packed.add(probe_app, arcname=probe_app.name)
                report["probeAppArchiveSha256"] = sha(archive)
                sim("install", args.device, probe_app)
            sim("launch", args.device, APP_ID)
        ready = wait(
            lambda: next((r for r in records if r["kind"] == "ready"), None),
            "actual Native Lifecycle ready",
            90,
        )
        if (
            ready["value"]["snapshot"]["appState"] != "foreground"
            or not ready["value"]["hermes"]
        ):
            raise AssertionError("Actual foreground/Hermes initial state required")
        capture("initial")
        background_foreground()
        wait(
            lambda: next(
                (r for r in records if r["kind"] == "background-resource-release"), None
            ),
            "actual OS background resource release",
        )
        wait(
            lambda: next(
                (
                    r
                    for r in records
                    if r["ordinal"] > ready["ordinal"]
                    and r["kind"] == "sdk-observation"
                    and r["value"].get("state", {}).get("event") == "foreground"
                ),
                None,
            ),
            "actual OS foreground",
        )
        action = "checkpoint"
        checkpoint = wait(
            lambda: next((r for r in records if r["kind"] == "checkpoint"), None),
            "foreground checkpoint",
        )
        if checkpoint["counts"]["backgroundReleases"] != 1:
            raise AssertionError("Background release exactly once")
        capture("foreground")
        action = "dispose"
        disposed = wait(
            lambda: next((r for r in records if r["kind"] == "disposed"), None),
            "explicit dispose",
        )
        if (
            disposed["counts"]["coordinatorRemoves"] != 1
            or disposed["counts"]["explicitReleases"] != 1
            or disposed["counts"]["backgroundReleases"] != 1
        ):
            raise AssertionError("Single native unsubscribe and resource cleanup")
        background_foreground()
        wait(
            lambda: any(
                r["kind"] == "raw-native"
                and r["phase"] == "disposed"
                and r["value"]["event"] == "foreground"
                for r in records
            ),
            "actual OS events after SDK disposal",
        )
        action = "stop"
        stopped = wait(
            lambda: next((r for r in records if r["kind"] == "stopped"), None),
            "raw observation cleanup",
        )
        capture("disposed")
        if (
            stopped["counts"]["sdkAfterDispose"] != 0
            or stopped["counts"]["rawAfterDispose"] < 3
        ):
            raise AssertionError(
                "Raw OS events must continue while disposed SDK receives none"
            )
        values = [r["value"] for r in records if r["kind"] == "raw-native"]
        expected_identity = (
            ready["value"]["snapshot"]["processId"],
            ready["value"]["snapshot"]["realmId"],
        )
        if any((v["processId"], v["realmId"]) != expected_identity for v in values):
            raise AssertionError("Process/realm changed during background cycle")
        if any(b["sequence"] <= a["sequence"] for a, b in zip(values, values[1:])):
            raise AssertionError("Non-monotonic raw native sequence")
        report["result"] = {
            "passed": True,
            "initialSnapshot": ready["value"]["snapshot"],
            "nativeEvents": values,
            "finalCounts": stopped["counts"],
            "scopeBackgroundReleaseExactlyOnce": True,
            "postDisposeRealNativeEventsWithoutSDKDelivery": True,
        }
    finally:
        errors = []
        try:
            if args.platform == "android" and device_authorized:
                adb("shell", "am", "force-stop", APP_ID, check=False)
                pid = adb("shell", "pidof", APP_ID, check=False)
                report["cleanup"]["consumerRemainingPids"] = pid.split()
                if preference_backup:
                    script = (
                        "rm -f "
                        + shlex.quote(preference_path)
                        + "; "
                        + (
                            "mv "
                            + shlex.quote(preference_backup)
                            + " "
                            + shlex.quote(preference_path)
                            if preference_existed
                            else "true"
                        )
                    )
                    adb(
                        "shell",
                        "run-as",
                        APP_ID,
                        "sh",
                        "-c",
                        shlex.quote(script),
                        check=False,
                    )
                for port in reversed_ports:
                    adb("reverse", "--remove", f"tcp:{port}", check=False)
                if started_device:
                    adb("emu", "kill", check=False)
            elif args.platform == "ios" and device_authorized:
                sim("terminate", args.device, APP_ID, check=False)
                if started_device:
                    sim("shutdown", args.device, check=False)
        except Exception as error:
            errors.append(str(error))
        for process in [metro, emulator]:
            if process and process.poll() is None:
                try:
                    process.terminate()
                    process.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=5)
        if server:
            server.shutdown()
            server.server_close()
        for handle in handles:
            handle.close()
        report["cleanup"].update(
            {
                "errors": errors,
                "metroStopped": metro is None or metro.poll() is not None,
                "deviceStartedByRunner": started_device,
                "simulatorDataErased": False,
            }
        )
        report["finishedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        save()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--platform", choices=["android", "ios"], required=True)
    parser.add_argument("--consumer", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--device", required=True)
    parser.add_argument("--apk")
    parser.add_argument("--ios-app")
    parser.add_argument("--avd")
    parser.add_argument("--metro-port", type=int, default=8097)
    run_probe(parser.parse_args())
