#!/usr/bin/env python3
"""Real Android/RN AppInfo probe. Only the explicit disposable consumer is touched.
Uses shared JS dependencies, never rebuilds native code or edits an APK. Identity
fault injection always protects and restores the original file in a finally block.
"""
import argparse
import datetime
import email.parser
import email.policy
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import socket
import subprocess
import tempfile
import time
import urllib.request
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
SDK = Path.home() / "Library/Android/sdk"
ADB = SDK / "platform-tools/adb"
PACKAGE = "org.example.appinfoconsumer"
IDENTITY = "no_backup/foundation-app-info/installation.id"


def validate_apk_identity(apk):
    """Offline identity gate: never install an arbitrary --apk into another app."""
    result = subprocess.run(
        [str(SDK / "build-tools/35.0.0/aapt"), "dump", "badging", str(apk.resolve())],
        capture_output=True,
        text=True,
        timeout=30,
    )
    if result.returncode:
        raise ValueError("Cannot inspect APK identity: " + result.stderr)
    match = re.search(r"^package: name='([^']+)'", result.stdout, re.M)
    found = match.group(1) if match else None
    if found != PACKAGE:
        raise ValueError(
            f"Refusing APK application-id {found!r}; only {PACKAGE!r} is permitted"
        )
    return found


def observe_consumer_stop(serial):
    """Read-only evidence, not an unconditional cleanup-success assertion."""
    state = subprocess.run(
        [str(ADB), "-s", serial, "get-state"],
        capture_output=True,
        text=True,
        timeout=15,
    )
    if state.returncode or state.stdout.strip() != "device":
        return {
            "consumerStopped": "unknown",
            "deviceState": state.stdout.strip(),
            "deviceError": state.stderr.strip(),
        }
    result = subprocess.run(
        [str(ADB), "-s", serial, "shell", "pidof", PACKAGE],
        capture_output=True,
        text=True,
        timeout=15,
    )
    pids = result.stdout.strip().split()
    if result.stderr.strip() or result.returncode not in (0, 1):
        return {
            "consumerStopped": "unknown",
            "pidReturnCode": result.returncode,
            "remainingPids": pids,
            "error": result.stderr.strip(),
        }
    return {
        "consumerStopped": not pids,
        "deviceState": "device",
        "pidReturnCode": result.returncode,
        "remainingPids": pids,
    }


def inspect_served_javascript(out):
    """Separate Metro's multipart progress frames from the JS actually executed."""
    responses = json.loads((out / "metro-bundle-responses.json").read_text())
    proof, payloads = [], []
    for response in responses:
        raw = (out / ("probe-served-" + response["sha256"] + ".bundle")).read_bytes()
        assert (
            hashlib.sha256(raw).hexdigest() == response["sha256"]
            and response["status"] == 200
        )
        boundary = re.search(rb"^--([A-Za-z0-9]+)\r?$", raw, re.M)
        if boundary:
            header = (
                'Content-Type: multipart/mixed; boundary="'
                + boundary.group(1).decode()
                + '"\r\nMIME-Version: 1.0\r\n\r\n'
            ).encode()
            message = email.parser.BytesParser(policy=email.policy.default).parsebytes(
                header + raw
            )
            javascript = [
                part.get_payload(decode=True)
                for part in message.iter_parts()
                if part.get_content_type()
                in ("application/javascript", "text/javascript")
            ]
            assert len(javascript) == 1
            payload = javascript[0]
        else:
            payload = raw
        payloads.append(payload)
        proof.append(
            {
                "rawHttpBodySha256": response["sha256"],
                "javascriptSha256": hashlib.sha256(payload).hexdigest(),
                "javascriptBytes": len(payload),
            }
        )
    assert payloads and all(
        p == payloads[0] for p in payloads
    ), "Probe JS changed between native loads"
    (out / "probe-hermes-js.bundle").write_bytes(payloads[0])
    report = {
        "status": "ALL_NATIVE_BUNDLE_LOADS_CARRY_BYTE_IDENTICAL_JS",
        "actualJsSha256": hashlib.sha256(payloads[0]).hexdigest(),
        "responses": proof,
        "scope": "Multipart JSON build-progress frames may differ; actual JavaScript part must remain identical.",
    }
    (out / "served-js-byte-equality.json").write_text(
        json.dumps(report, indent=2) + "\n"
    )
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--apk",
        type=Path,
        default=ROOT
        / "artifacts/foundation-v2/native-app-info/android/external-app-info-consumer-debug.apk",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=ROOT / "artifacts/foundation-v2/native-app-info/android/runtime",
    )
    parser.add_argument("--serial", default="emulator-5580")
    parser.add_argument("--port", type=int, default=8097)
    parser.add_argument("--component-name", default="AppInfoConsumer")
    args = parser.parse_args()
    verified_application_id = validate_apk_identity(args.apk)
    out = args.out_dir.resolve()
    if (out / "runtime-report.json").exists():
        parser.error(
            "Evidence already exists; choose a fresh --out-dir instead of overwriting it"
        )
    out.mkdir(parents=True, exist_ok=True)
    run_id = "app-info-" + str(time.time_ns())
    temp = Path(tempfile.mkdtemp(prefix="app-info-rn-probe-")).resolve()
    report = {
        "runId": run_id,
        "apk": str(args.apk.resolve()),
        "apkSha256": hashlib.sha256(args.apk.read_bytes()).hexdigest(),
        "device": args.serial,
        "ownedPackage": PACKAGE,
        "nativeRebuilt": False,
        "apkModified": False,
        "preflightApplicationIdVerified": verified_application_id,
        "probe": str(Path(__file__).with_name("app-info-probe.js")),
        "probeSha256": hashlib.sha256(
            Path(__file__).with_name("app-info-probe.js").read_bytes()
        ).hexdigest(),
        "temporaryRoot": str(temp),
        "steps": [],
    }
    metro = None
    metro_log = None
    reverse_created = False
    prefs_backup = None
    prefs_existed = False
    identity_backup = None
    original_id = None
    succeeded = False
    prefs = f"shared_prefs/{PACKAGE}_preferences.xml"
    device_xml = f"/sdcard/{run_id}-window.xml"

    def adb(*parts, input=None, check=True, timeout=30):
        r = subprocess.run(
            [str(ADB), "-s", args.serial, *parts],
            input=input,
            capture_output=True,
            timeout=timeout,
        )
        if check and r.returncode:
            raise RuntimeError(
                f'adb {parts}: {r.stdout.decode(errors="replace")} {r.stderr.decode(errors="replace")}'
            )
        return r.stdout

    def own_shell(script, input=None, check=True):
        return adb(
            "shell",
            "run-as",
            PACKAGE,
            "sh",
            "-c",
            shlex.quote(script),
            input=input,
            check=check,
        )

    def stop():
        adb("shell", "am", "force-stop", PACKAGE)

    def pid():
        return adb("shell", "pidof", PACKAGE, check=False).decode().strip()

    def records():
        text = adb("logcat", "-d", "-v", "raw", "-s", "ReactNativeJS:I").decode(
            errors="replace"
        )
        result = []
        for line in text.splitlines():
            if "APPINFO_RUNTIME " not in line:
                continue
            raw = line.split("APPINFO_RUNTIME ", 1)[1]
            try:
                item = json.loads(raw)
            except ValueError:
                continue
            if item.get("runId") == run_id:
                result.append(item)
        return result

    def wait_record(predicate, timeout=75):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            matched = [r for r in records() if predicate(r)]
            if matched:
                return matched[-1]
            time.sleep(0.7)
        raise RuntimeError("Timed out waiting for real RN record; inspect Metro/logcat")

    def launch(label):
        text = adb(
            "shell", "am", "start", "-W", "-n", PACKAGE + "/.MainActivity"
        ).decode()
        (out / f"{label}-launch.log").write_text(text)

    def capture(label, record):
        (out / f"{label}.png").write_bytes(adb("exec-out", "screencap", "-p"))
        adb("shell", "uiautomator", "dump", device_xml, timeout=30)
        xml = adb("exec-out", "cat", device_xml)
        (out / f"{label}.uiautomator.xml").write_bytes(xml)
        (out / f"{label}-activity.log").write_bytes(
            adb("shell", "dumpsys", "activity", "top")
        )
        current_pid = pid()
        (out / f"{label}-logcat.log").write_bytes(
            adb("logcat", "-d", "--pid=" + current_pid, "-v", "threadtime")
        )
        texts = [n.attrib.get("text", "") for n in ET.fromstring(xml).iter("node")]
        assert any("AppInfo runtime probe" in t for t in texts), "Probe not visible"
        step = {
            "label": label,
            "pid": current_pid,
            "record": record,
            "screenshot": f"{label}.png",
            "viewTree": f"{label}.uiautomator.xml",
            "nativeTextNodes": sum(
                n.attrib.get("class") == "android.widget.TextView"
                for n in ET.fromstring(xml).iter("node")
            ),
        }
        report["steps"].append(step)
        return step

    def tap(text):
        adb("shell", "uiautomator", "dump", device_xml)
        tree = ET.fromstring(adb("exec-out", "cat", device_xml))
        for node in tree.iter("node"):
            if node.attrib.get("text", "").casefold() == text.casefold():
                bounds = list(map(int, re.findall(r"\d+", node.attrib["bounds"])))
                adb(
                    "shell",
                    "input",
                    "tap",
                    str((bounds[0] + bounds[2]) // 2),
                    str((bounds[1] + bounds[3]) // 2),
                )
                return
        raise RuntimeError("Visible probe button missing: " + text)

    try:
        assert adb("get-state").decode().strip() == "device"
        assert adb("shell", "getprop", "sys.boot_completed").decode().strip() == "1"
        with socket.socket() as sock:
            assert (
                sock.connect_ex(("127.0.0.1", args.port)) != 0
            ), "Metro port already in use"
        before_reverse = adb("reverse", "--list").decode()
        report["beforeReverseMappings"] = before_reverse
        assert not re.search(
            rf"\btcp:{args.port}\b", before_reverse
        ), "Refusing to replace an existing reverse mapping"
        report["packageBeforeInstall"] = adb(
            "shell", "pm", "path", PACKAGE, check=False
        ).decode()
        (out / "install.log").write_bytes(
            adb("install", "-r", str(args.apk.resolve()), timeout=90)
        )
        stop()
        assert own_shell("pwd").decode().strip().endswith("/" + PACKAGE)
        installed_apk = (
            adb("shell", "pm", "path", PACKAGE)
            .decode()
            .strip()
            .removeprefix("package:")
        )
        device_bytes = adb("exec-out", "cat", installed_apk)
        assert (
            hashlib.sha256(device_bytes).hexdigest() == report["apkSha256"]
        ), "Installed APK differs from frozen original"
        report["installedApkByteIdentical"] = True
        mobile = ROOT / "apps/mobile"
        modules = mobile / "node_modules"
        (temp / "node_modules").symlink_to(modules, target_is_directory=True)
        (temp / "package.json").write_text(
            json.dumps(
                {
                    "name": "app-info-runtime-probe",
                    "private": True,
                    "dependencies": {"react": "19.2.3", "react-native": "0.84.0"},
                }
            )
        )
        (temp / "index.js").write_text(
            "import {registerAppInfoProbe} from "
            + json.dumps(str(Path(__file__).with_name("app-info-probe.js")))
            + ";\nregisterAppInfoProbe("
            + json.dumps({"componentName": args.component_name, "runId": run_id})
            + ");\n"
        )
        (temp / "babel.config.cjs").write_text(
            'module.exports={presets:[require.resolve("@react-native/babel-preset",{paths:['
            + json.dumps(str(mobile))
            + "]})]};\n"
        )
        (temp / "react-native.config.cjs").write_text(
            'const p=require(require.resolve("@react-native/community-cli-plugin",{paths:['
            + json.dumps(str(mobile))
            + "]}));module.exports={commands:[p.startCommand,p.bundleCommand]};\n"
        )
        metro_config = (
            "const fs=require('fs'),crypto=require('crypto');\n"
            "const {getDefaultConfig}=require(METRO_CONFIG);\n"
            "const base=getDefaultConfig(__dirname);let responses=[];\n"
            "module.exports={...base,projectRoot:__dirname,watchFolders:[MOBILE_MODULES,ROOT_MODULES,TOOLS],cacheStores:[],fileMapCacheDirectory:FILE_MAP,\n"
            "resolver:{...base.resolver,disableHierarchicalLookup:true,nodeModulesPaths:[MOBILE_MODULES,ROOT_MODULES]},\n"
            "server:{...base.server,enhanceMiddleware:(middleware)=> (req,res,next)=>{\n"
            "if(req.url.includes('.bundle')){let chunks=[];const write=res.write.bind(res),end=res.end.bind(res);"
            "res.write=(b,...rest)=>{if(b)chunks.push(Buffer.from(b));return write(b,...rest)};res.end=(b,"
            "...rest)=>{if(b)chunks.push(Buffer.from(b));const bytes=Buffer.concat(chunks),"
            "sha256=crypto.createHash('sha256').update(bytes).digest('hex');"
            "fs.writeFileSync(OUT+'/probe-served-'+sha256+'.bundle',bytes);responses.push({url:req.url,"
            "status:res.statusCode,bytes:bytes.length,sha256});fs.writeFileSync(OUT+'/metro-bundle-responses.json',"
            "JSON.stringify(responses,null,2));return end(b,...rest)}}return middleware(req,res,next)}}};\n"
        )
        for key, value in {
            "METRO_CONFIG": str(modules / "@react-native/metro-config/dist/index.js"),
            "MOBILE_MODULES": str(modules),
            "ROOT_MODULES": str(ROOT / "node_modules"),
            "TOOLS": str(Path(__file__).parent),
            "FILE_MAP": str(temp / "metro-file-map"),
            "OUT": str(out),
        }.items():
            metro_config = metro_config.replace(key, json.dumps(value))
        (temp / "metro.config.cjs").write_text(metro_config)
        env = {**os.environ, "CI": "1"}
        metro_log = (out / "metro.log").open("w")
        metro = subprocess.Popen(
            [
                "node",
                str(modules / "@react-native-community/cli/build/bin.js"),
                "start",
                "--config",
                str(temp / "metro.config.cjs"),
                "--port",
                str(args.port),
            ],
            cwd=temp,
            env=env,
            stdout=metro_log,
            stderr=subprocess.STDOUT,
        )
        for _ in range(80):
            if metro.poll() is not None:
                raise RuntimeError("Metro exited; inspect metro.log")
            try:
                if (
                    b"packager-status:running"
                    in urllib.request.urlopen(
                        f"http://127.0.0.1:{args.port}/status", timeout=1
                    ).read()
                ):
                    break
            except Exception:
                pass
            time.sleep(0.5)
        else:
            raise RuntimeError("Metro unavailable")
        prefs_existed = (
            own_shell(f"if [ -e {shlex.quote(prefs)} ]; then echo yes; fi")
            .decode()
            .strip()
            == "yes"
        )
        prefs_backup = prefs + "." + run_id + ".backup"
        if prefs_existed:
            own_shell(
                f"test ! -e {shlex.quote(prefs_backup)} && mv {shlex.quote(prefs)} {shlex.quote(prefs_backup)}"
            )
        own_shell(
            f"mkdir -p shared_prefs; umask 077; cat > {shlex.quote(prefs)}",
            input=f'<?xml version="1.0" encoding="utf-8" standalone="yes"?><map><string name="debug_http_host">127.0.0.1:{args.port}</string></map>'.encode(),
        )
        adb("reverse", f"tcp:{args.port}", f"tcp:{args.port}")
        reverse_created = True
        launch("01-first")
        first = wait_record(lambda r: r["type"] == "native-info")
        original_id = first["info"]["installationId"]
        assert first["hermes"] and re.fullmatch("[a-f0-9]{32}", original_id)
        assert (
            first["info"]["appId"] == PACKAGE
            and first["info"]["hostVersion"]
            and first["info"]["screen"]["width"] > 0
        )
        assert own_shell("cat " + IDENTITY).decode() == original_id
        first_step = capture("01-first", first)
        tap("Reload JS realm")
        reload = wait_record(
            lambda r: r["type"] == "native-info" and r["realm"] != first["realm"]
        )
        assert (
            reload["info"]["installationId"] == original_id
            and pid() == first_step["pid"]
        )
        capture("02-js-realm-reload", reload)
        stop()
        launch("03-cold")
        cold = wait_record(
            lambda r: r["type"] == "native-info"
            and r["realm"] not in [first["realm"], reload["realm"]]
        )
        assert (
            cold["info"]["installationId"] == original_id and pid() != first_step["pid"]
        )
        capture("03-process-cold-start", cold)
        tap("Missing bridge lookup")
        missing = wait_record(lambda r: r["type"] == "bridge-missing")
        assert (
            missing["code"] == "E_BRIDGE_UNAVAILABLE"
            and missing["controlledMissingLookup"]
            and missing["actualAppInfoPresent"]
        )
        capture("04-controlled-missing-lookup", missing)
        for label, fifo in [("05-corrupt-id", False), ("06-fifo-id", True)]:
            stop()
            identity_backup = IDENTITY + "." + run_id + ".backup"
            own_shell(f"test ! -e {identity_backup} && mv {IDENTITY} {identity_backup}")
            try:
                if fifo:
                    own_shell("mkfifo -m 600 " + IDENTITY)
                else:
                    own_shell("umask 077; cat > " + IDENTITY, input=b"G" * 32)
                previous_realms = {r["realm"] for r in records()}
                started = time.monotonic()
                launch(label)
                error = wait_record(
                    lambda r: r["type"] == "native-error"
                    and r["realm"] not in previous_realms,
                    timeout=25,
                )
                assert (
                    error["code"] == "E_APP_INFO"
                    and error["message"] == "Native app info unavailable"
                )
                capture(label, error)[
                    "nativeErrorObservedWithinSecondsIncludingLaunch"
                ] = (time.monotonic() - started)
                if fifo:
                    assert (
                        own_shell("ls -l " + IDENTITY).decode().lstrip().startswith("p")
                    )
                else:
                    assert own_shell("cat " + IDENTITY) == b"G" * 32
            finally:
                stop()
                own_shell(f"mv -f {identity_backup} {IDENTITY}")
                identity_backup = None
                assert own_shell("cat " + IDENTITY).decode() == original_id
        previous_realms = {r["realm"] for r in records()}
        launch("07-restored")
        restored = wait_record(
            lambda r: r["type"] == "native-info" and r["realm"] not in previous_realms
        )
        assert restored["info"]["installationId"] == original_id
        capture("07-original-id-restored", restored)
        report["servedJsByteEquality"] = inspect_served_javascript(out)
        report["originalInstallationId"] = original_id
        report["identityRestoredByteIdentical"] = True
        report["allProbeRecords"] = records()
        report["status"] = "ACTUAL_RN_HERMES_APP_INFO_BRIDGE_ACCEPTED"
        report["scope"] = (
            "Original frozen Debug APK, Metro-served test-only JS. Missing bridge case uses an unregistered lookup name while real AppInfo remains installed. No native update, app upgrade, backup/restore or process-kill-during-commit test."
        )
        succeeded = True
    except Exception as error:
        report["status"] = "FAILED"
        report["error"] = repr(error)
        try:
            (out / "failure-logcat.log").write_bytes(
                adb(
                    "logcat",
                    "-d",
                    "-v",
                    "threadtime",
                    "-s",
                    "ReactNativeJS:I",
                    "ReactNative:E",
                    "AndroidRuntime:E",
                )
            )
        except Exception:
            pass
        raise
    finally:
        cleanup_errors = []

        def cleanup_action(label, action):
            try:
                action()
            except Exception as error:
                cleanup_errors.append(label + ": " + repr(error))

        cleanup_action("consumer-stop", stop)
        if identity_backup:

            def restore_identity():
                own_shell(f"mv -f {identity_backup} {IDENTITY}")
                if original_id:
                    assert own_shell("cat " + IDENTITY).decode() == original_id

            cleanup_action("original-identity-restore", restore_identity)
        if prefs_backup:
            cleanup_action(
                "preferences-restore",
                lambda: (
                    own_shell(f"mv -f {shlex.quote(prefs_backup)} {shlex.quote(prefs)}")
                    if prefs_existed
                    else own_shell("rm -f " + shlex.quote(prefs))
                ),
            )
        if reverse_created:
            cleanup_action(
                "owned-reverse-remove",
                lambda: adb("reverse", "--remove", f"tcp:{args.port}"),
            )
        cleanup_action(
            "owned-window-file-remove",
            lambda: adb("shell", "rm", "-f", device_xml, check=False),
        )
        stop_observation = {"consumerStopped": "unknown"}
        try:
            stop_observation = observe_consumer_stop(args.serial)
            if stop_observation["consumerStopped"] is not True:
                cleanup_errors.append(
                    "consumer stop not established: " + repr(stop_observation)
                )
        except Exception as error:
            cleanup_errors.append("consumer-stop-observation: " + repr(error))
        if metro:
            metro.terminate()
            try:
                metro.wait(timeout=10)
            except subprocess.TimeoutExpired:
                metro.kill()
                metro.wait(timeout=5)
        if metro_log:
            metro_log.close()
        shutil.rmtree(temp)
        report["cleanup"] = {
            "temporaryRootRemoved": not temp.exists(),
            "metroStopped": metro is None or metro.poll() is not None,
            "sharedDependenciesAndCachesUntouched": True,
            "consumerStopped": stop_observation["consumerStopped"],
            "consumerStopObservation": stop_observation,
            "errors": cleanup_errors,
        }
        report["finishedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        (out / "runtime-report.json").write_text(json.dumps(report, indent=2) + "\n")
        if succeeded and cleanup_errors:
            raise RuntimeError("Cleanup failed: " + repr(cleanup_errors))


if __name__ == "__main__":
    main()
