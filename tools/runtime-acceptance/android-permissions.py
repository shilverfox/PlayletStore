#!/usr/bin/env python3
"""Real installed-archive Permissions consumer, test-only Metro UI and OS captures.
Never clears app data, grants permissions via shell, edits APKs, or touches another app.
"""
import argparse
import datetime
import hashlib
import importlib.util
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
PACKAGE = "org.example.permissionsconsumer"


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--apk", type=Path, required=True)
    p.add_argument("--consumer", type=Path, required=True)
    p.add_argument("--out-dir", type=Path, required=True)
    p.add_argument("--profile", choices=["default", "camera"], required=True)
    p.add_argument("--serial", default="emulator-5580")
    p.add_argument("--port", type=int, default=8098)
    a = p.parse_args()
    out = a.out_dir.resolve()
    if out.exists():
        p.error("Use a fresh evidence directory")
    badging = subprocess.check_output(
        [str(SDK / "build-tools/35.0.0/aapt"), "dump", "badging", str(a.apk.resolve())],
        text=True,
    )
    assert re.search(
        r"^package: name='org\.example\.permissionsconsumer'", badging, re.M
    )
    assert "application-debuggable" in badging
    assert ("uses-permission: name='android.permission.CAMERA'" in badging) == (
        a.profile == "camera"
    )
    modules = a.consumer.resolve() / "node_modules"
    installed_sdk = modules / "@foundation/permissions"
    assert installed_sdk.is_dir() and not installed_sdk.is_symlink()
    sdk_manifest = json.loads((installed_sdk / "package.json").read_text())
    assert sdk_manifest["version"] == "0.1.0-next.0"
    out.mkdir(parents=True)
    (out / "apk-badging.txt").write_text(badging)
    run_id = "permissions-" + str(time.time_ns())
    temp = Path(tempfile.mkdtemp(prefix="permissions-rn-probe-")).resolve()
    probe = Path(__file__).with_name("permissions-probe.js")
    report = {
        "runId": run_id,
        "profile": a.profile,
        "apk": str(a.apk.resolve()),
        "apkSha256": hashlib.sha256(a.apk.read_bytes()).hexdigest(),
        "ownedPackage": PACKAGE,
        "device": a.serial,
        "temporaryRoot": str(temp),
        "sdk": {
            "physicalPath": str(installed_sdk),
            "version": sdk_manifest["version"],
            "distSha256": hashlib.sha256(
                (installed_sdk / "dist/index.js").read_bytes()
            ).hexdigest(),
        },
        "toolSha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
        "probeSha256": hashlib.sha256(probe.read_bytes()).hexdigest(),
        "nativeRebuilt": False,
        "apkModified": False,
        "dataCleared": False,
        "steps": [],
    }
    prefs = f"shared_prefs/{PACKAGE}_preferences.xml"
    backup = prefs + "." + run_id + ".backup"
    remote_xml = "/sdcard/" + run_id + "-window.xml"
    metro = log = None
    reverse = prefs_changed = prefs_existed = False
    prefs_original = None

    def adb(*parts, check=True, input=None, timeout=40):
        r = subprocess.run(
            [str(ADB), "-s", a.serial, *parts],
            input=input,
            capture_output=True,
            timeout=timeout,
        )
        if check and r.returncode:
            raise RuntimeError(f"adb {parts}: {r.stdout!r} {r.stderr!r}")
        return r.stdout

    def own(script, input=None):
        return adb(
            "shell", "run-as", PACKAGE, "sh", "-c", shlex.quote(script), input=input
        )

    def records():
        result = []
        for line in (
            adb("logcat", "-d", "-v", "raw", "-s", "ReactNativeJS:I")
            .decode(errors="replace")
            .splitlines()
        ):
            if "PERMISSIONS_RUNTIME " in line:
                try:
                    item = json.loads(line.split("PERMISSIONS_RUNTIME ", 1)[1])
                except ValueError:
                    continue
                if item.get("runId") == run_id:
                    result.append(item)
        return result

    def wait_record(predicate, timeout=90):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            matched = [x for x in records() if predicate(x)]
            if matched:
                return matched[-1]
            time.sleep(0.5)
        raise RuntimeError("Real RN record timeout")

    def tree():
        adb("shell", "uiautomator", "dump", remote_xml)
        return adb("exec-out", "cat", remote_xml)

    def capture(label, event=None, expect_probe=True):
        xml = tree()
        nodes = list(ET.fromstring(xml).iter("node"))
        if expect_probe:
            assert any(
                n.attrib.get("text") == "Permissions runtime" for n in nodes
            ), "Probe not visible"
        (out / (label + ".uiautomator.xml")).write_bytes(xml)
        (out / (label + ".png")).write_bytes(adb("exec-out", "screencap", "-p"))
        (out / (label + "-activity.log")).write_bytes(
            adb("shell", "dumpsys", "activity", "top")
        )
        (out / (label + "-package.log")).write_bytes(
            adb("shell", "dumpsys", "package", PACKAGE)
        )
        report["steps"].append(
            {
                "label": label,
                "event": event,
                "nativeTextNodes": sum(
                    n.attrib.get("class") == "android.widget.TextView" for n in nodes
                ),
                "pid": adb("shell", "pidof", PACKAGE, check=False).decode().strip(),
            }
        )

    def tap(text):
        for node in ET.fromstring(tree()).iter("node"):
            if (
                node.attrib.get("text", "").casefold() == text.casefold()
                or node.attrib.get("resource-id") == text
            ):
                x1, y1, x2, y2 = map(int, re.findall(r"\d+", node.attrib["bounds"]))
                assert x2 > x1 and y2 > y1
                adb("shell", "input", "tap", str((x1 + x2) // 2), str((y1 + y2) // 2))
                return
        raise RuntimeError("Visible button missing: " + text)

    def action(text, action_name, expected_status=None, expected_error=None):
        before = max((x["at"] for x in records()), default=0)
        tap(text)
        event = wait_record(
            lambda x: x["at"] > before
            and x.get("action") == action_name
            and x["kind"] in ["end", "error"]
        )
        if expected_error:
            assert event.get("error") == expected_error, event
        else:
            assert event["kind"] == "end" and "value" in event, event
            if expected_status:
                assert event["value"] == {
                    "permission": "camera",
                    "status": expected_status,
                    "canRequest": expected_status in ["not-determined", "denied"],
                }, event
        return event

    def launch():
        return adb("shell", "am", "start", "-W", "-n", PACKAGE + "/.MainActivity")

    try:
        assert adb("get-state").strip() == b"device"
        assert adb("shell", "getprop", "sys.boot_completed").strip() == b"1"
        with socket.socket() as sock:
            assert sock.connect_ex(("127.0.0.1", a.port)) != 0
        report["beforeReverseMappings"] = adb("reverse", "--list").decode()
        assert not re.search(rf"\btcp:{a.port}\b", report["beforeReverseMappings"])
        report["packageBeforeInstall"] = adb(
            "shell", "pm", "path", PACKAGE, check=False
        ).decode()
        (out / "install.log").write_bytes(
            adb("install", "-r", str(a.apk.resolve()), timeout=100)
        )
        adb("shell", "am", "force-stop", PACKAGE)
        installed_apk = (
            adb("shell", "pm", "path", PACKAGE)
            .decode()
            .strip()
            .removeprefix("package:")
        )
        assert (
            hashlib.sha256(adb("exec-out", "cat", installed_apk)).hexdigest()
            == report["apkSha256"]
        )
        report["installedApkByteIdentical"] = True
        (out / "before-package.log").write_bytes(
            adb("shell", "dumpsys", "package", PACKAGE)
        )
        report["cameraHistoryBefore"] = own(
            "if [ -f shared_prefs/foundation-permissions.xml ]; then cat shared_prefs/foundation-permissions.xml; fi"
        ).decode()
        (temp / "node_modules").symlink_to(modules, target_is_directory=True)
        (temp / "package.json").write_text(
            json.dumps({"name": "permissions-runtime-probe", "private": True})
        )
        (temp / "permissions-probe.js").write_bytes(probe.read_bytes())
        (temp / "index.js").write_text(
            'import {registerPermissionsProbe} from "./permissions-probe.js";\nregisterPermissionsProbe('
            + json.dumps({"componentName": "PermissionsConsumer", "runId": run_id})
            + ");\n"
        )
        (temp / "babel.config.cjs").write_text(
            'module.exports={presets:[require.resolve("@react-native/babel-preset")]};\n'
        )
        (temp / "react-native.config.cjs").write_text(
            'const p=require("@react-native/community-cli-plugin");module.exports={commands:[p.startCommand,p.bundleCommand]};\n'
        )
        config = (
            "const fs=require('fs'),crypto=require('crypto');\n"
            "const {getDefaultConfig}=require(METRO_CONFIG);const base=getDefaultConfig(__dirname);let responses=[];\n"
            "module.exports={...base,projectRoot:__dirname,watchFolders:[CONSUMER_MODULES,TOOLS],cacheStores:[],fileMapCacheDirectory:FILE_MAP,\n"
            "resolver:{...base.resolver,disableHierarchicalLookup:false,nodeModulesPaths:[CONSUMER_MODULES],"
            "extraNodeModules:{'@foundation/permissions':PUBLIC_SDK}},\n"
            "server:{...base.server,enhanceMiddleware:(middleware)=>(req,res,next)=>{\n"
            "if(req.url.includes('.bundle')){let chunks=[];const write=res.write.bind(res),end=res.end.bind(res);"
            "res.write=(b,...rest)=>{if(b)chunks.push(Buffer.from(b));return write(b,...rest)};res.end=(b,"
            "...rest)=>{if(b)chunks.push(Buffer.from(b));const bytes=Buffer.concat(chunks),"
            "sha256=crypto.createHash('sha256').update(bytes).digest('hex');"
            "fs.writeFileSync(OUT+'/probe-served-'+sha256+'.bundle',bytes);responses.push({url:req.url,"
            "status:res.statusCode,bytes:bytes.length,sha256});fs.writeFileSync(OUT+'/metro-bundle-responses.json',"
            "JSON.stringify(responses,null,2));return end(b,...rest)}}return middleware(req,res,next)}}};"
        )
        for key, value in {
            "METRO_CONFIG": str(modules / "@react-native/metro-config/dist/index.js"),
            "CONSUMER_MODULES": str(modules),
            "PUBLIC_SDK": str(installed_sdk),
            "TOOLS": str(probe.parent),
            "FILE_MAP": str(temp / "metro-file-map"),
            "OUT": str(out),
        }.items():
            config = config.replace(key, json.dumps(value))
        (temp / "metro.config.cjs").write_text(config)
        log = (out / "metro.log").open("w")
        metro = subprocess.Popen(
            [
                "node",
                str(modules / "@react-native-community/cli/build/bin.js"),
                "start",
                "--config",
                str(temp / "metro.config.cjs"),
                "--port",
                str(a.port),
            ],
            cwd=temp,
            env={**os.environ, "CI": "1"},
            stdout=log,
            stderr=subprocess.STDOUT,
        )
        for _ in range(100):
            if metro.poll() is not None:
                raise RuntimeError("Metro exited")
            try:
                if (
                    b"packager-status:running"
                    in urllib.request.urlopen(
                        f"http://127.0.0.1:{a.port}/status", timeout=1
                    ).read()
                ):
                    break
            except OSError:
                pass
            time.sleep(0.5)
        else:
            raise RuntimeError("Metro unavailable")
        prefs_existed = (
            own(f"if [ -e {shlex.quote(prefs)} ]; then echo yes; fi").strip() == b"yes"
        )
        if prefs_existed:
            prefs_original = own("cat " + shlex.quote(prefs))
            own(
                f"test ! -e {shlex.quote(backup)} && mv {shlex.quote(prefs)} {shlex.quote(backup)}"
            )
        prefs_changed = True
        own(
            "mkdir -p shared_prefs; umask 077; cat > " + shlex.quote(prefs),
            input=f'<?xml version="1.0" encoding="utf-8"?><map><string name="debug_http_host">127.0.0.1:{a.port}</string></map>'.encode(),
        )
        adb("reverse", f"tcp:{a.port}", f"tcp:{a.port}")
        reverse = True
        (out / "launch.log").write_bytes(launch())
        mounted = wait_record(lambda x: x["kind"] == "mounted")
        assert mounted["hermes"] and all(mounted["nativeMethods"].values()), mounted
        capture("01-real-rn-bridge", mounted)
        initial = action(
            "Read status", "status", "unavailable" if a.profile == "default" else None
        )
        capture("02-initial-status", initial)
        cancelled = action(
            "Request and cancel now", "request", expected_error="E_CANCELLED"
        )
        assert any(
            x["kind"] == "immediate-cancel" and x.get("cancelled") is True
            for x in records()
        )
        capture("03-immediate-cancellation", cancelled)
        if a.profile == "default":
            capture(
                "04-default-request", action("Request camera", "request", "unavailable")
            )
        else:
            assert (
                initial["value"]["status"] == "not-determined"
            ), "Fresh-camera scenario requires an unasked app; no reset is performed"
            before = max(x["at"] for x in records())
            tap("Request camera")
            time.sleep(1)
            capture("04-real-system-dialog-deny", expect_probe=False)
            tap("com.android.permissioncontroller:id/permission_deny_button")
            denied = wait_record(
                lambda x: x["at"] > before
                and x.get("action") == "request"
                and x["kind"] == "end"
            )
            assert denied["value"]["status"] == "denied", denied
            capture("05-user-denied", denied)
            capture("06-rationale-status", action("Read status", "status", "denied"))
            before = max(x["at"] for x in records())
            tap("Request camera")
            time.sleep(1)
            capture("07-real-system-dialog-grant", expect_probe=False)
            tap(
                "com.android.permissioncontroller:id/permission_allow_foreground_only_button"
            )
            granted = wait_record(
                lambda x: x["at"] > before
                and x.get("action") == "request"
                and x["kind"] == "end"
            )
            assert granted["value"] == {
                "permission": "camera",
                "status": "granted",
                "canRequest": False,
            }, granted
            capture("08-user-granted", granted)
            capture(
                "09-already-granted", action("Request camera", "request", "granted")
            )
        settings = action("Open settings", "settings")
        assert settings["value"] == {"opened": True}
        time.sleep(0.8)
        capture("10-settings-activity", settings, expect_probe=False)
        assert (
            "com.android.settings"
            in (out / "10-settings-activity-activity.log").read_text()
        )
        adb("shell", "input", "keyevent", "4")
        time.sleep(0.7)
        capture(
            "11-settings-return",
            action(
                "Read status",
                "status",
                "unavailable" if a.profile == "default" else "granted",
            ),
        )
        tap("Dispose provider")
        capture(
            "12-disposed", action("Read status", "status", expected_error="E_DISPOSED")
        )
        tap("New provider")
        capture(
            "13-new-provider",
            action(
                "Read status",
                "status",
                "unavailable" if a.profile == "default" else "granted",
            ),
        )
        first_pid = adb("shell", "pidof", PACKAGE).strip()
        prior_realms = {x["realmId"] for x in records()}
        adb("shell", "am", "force-stop", PACKAGE)
        launch()
        cold = wait_record(
            lambda x: x["kind"] == "mounted" and x["realmId"] not in prior_realms
        )
        assert adb("shell", "pidof", PACKAGE).strip() != first_pid
        capture("14-process-cold-start", cold)
        capture(
            "15-cold-status",
            action(
                "Read status",
                "status",
                "unavailable" if a.profile == "default" else "granted",
            ),
        )
        spec = importlib.util.spec_from_file_location(
            "app_info_runtime", Path(__file__).with_name("android-app-info.py")
        )
        helper = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(helper)
        report["servedJavascript"] = helper.inspect_served_javascript(out)
        report["cameraHistoryAfter"] = own(
            "if [ -f shared_prefs/foundation-permissions.xml ]; then cat shared_prefs/foundation-permissions.xml; fi"
        ).decode()
        report["status"] = "PASSED_REAL_ANDROID_RN_BRIDGE_AND_SCOPED_OS_FLOW"
        report["scope"] = (
            "Frozen published-consumer Debug APK + test-only Metro JS/public physical SDK. Same native/SDK versions across default/camera host-policy builds; not native package upgrade, physical-device, iOS/Harmony OS, or full cross-realm physical-gate acceptance."
        )
    except Exception as error:
        report["status"] = "FAILED"
        report["error"] = repr(error)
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
                check=False,
            )
        )
        raise
    finally:
        errors = []

        def cleanup(label, fn):
            try:
                fn()
            except Exception as error:
                errors.append(label + ": " + repr(error))

        cleanup("stop-own-app", lambda: adb("shell", "am", "force-stop", PACKAGE))
        if prefs_changed:

            def restore():
                if prefs_existed:
                    own(f"mv -f {shlex.quote(backup)} {shlex.quote(prefs)}")
                    assert own("cat " + shlex.quote(prefs)) == prefs_original
                else:
                    own("rm -f " + shlex.quote(prefs))
                    assert own("test ! -e " + shlex.quote(prefs)) == b""

            cleanup("restore-original-dev-preferences", restore)
        if reverse:
            cleanup(
                "remove-owned-reverse",
                lambda: adb("reverse", "--remove", f"tcp:{a.port}"),
            )
        cleanup("remove-owned-remote-xml", lambda: adb("shell", "rm", "-f", remote_xml))
        if metro:
            metro.terminate()
            try:
                metro.wait(timeout=10)
            except subprocess.TimeoutExpired:
                metro.kill()
                metro.wait(timeout=5)
        if log:
            log.close()
        shutil.rmtree(temp)
        report["allRecords"] = records()
        report["cleanup"] = {
            "errors": errors,
            "temporaryRootRemoved": not temp.exists(),
            "metroStopped": metro is None or metro.poll() is not None,
            "appStopped": not adb("shell", "pidof", PACKAGE, check=False).strip(),
            "devPreferencesRestored": prefs_changed
            and not any("preferences" in x for x in errors),
            "appDataPreserved": True,
            "noShellPermissionGrantOrRevoke": True,
        }
        report["finishedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        (out / "runtime-report.json").write_text(json.dumps(report, indent=2) + "\n")
        if errors:
            raise RuntimeError("Cleanup failed: " + repr(errors))


if __name__ == "__main__":
    main()
