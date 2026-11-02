#!/usr/bin/env python3
"""Frozen default AppStore APK only: real RN bridge E_UNAVAILABLE, first/cold process.
No store/fixture launch, data clear, uninstall, permission change or native rebuild.
"""
import argparse, datetime, hashlib, json, os, re, shlex, shutil, socket
import subprocess, tempfile, time, urllib.request, xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SDK = Path.home() / "Library/Android/sdk"
ADB = SDK / "platform-tools/adb"
PACKAGE = "org.example.appstoreconsumer"
AVD = "foundation_connectivity_delivery_api34_20261024"
PROBE = (
    "import React,{useEffect,useRef,useState} from 'react';\n"
    "import {AppRegistry,NativeModules,Platform,Text,View,Button} from 'react-native';\n"
    'export function register({runId}) {\n'
    " function App(){const [state,setState]=useState('ready');const realm=useRef('realm-'+Date.now()+'-'+Math.random());\n"
    " const emit=(kind,more={})=>console.log('APPSTORE_DEFAULT_RUNTIME '+JSON.stringify({runId,realm:realm.current,"
    'kind,at:Date.now(),platform:Platform.OS,hermes:!!globalThis.HermesInternal,...more}));\n'
    " useEffect(()=>{emit('mounted',{openMethod:typeof NativeModules.FoundationAppStore?.openAppStore==='function'});},[]);\n"
    " async function invoke(){emit('call-start');try{const value=await "
    "NativeModules.FoundationAppStore.openAppStore({protocolVersion:1,appId:'external-appstore-fixture',"
    "binaryAppId:'org.example.appstoreconsumer',environment:'development',platform:Platform.OS,channel:'internal',"
    "targetId:'approved-fixture',uri:'https://example.invalid/app-store-fixture'});emit('unexpected-success',"
    "{value});setState('UNEXPECTED_SUCCESS');}catch(error){const code=String(error?.code||error?.message||error);"
    "emit('rejected',{code});setState(code);}}\n"
    ' return React.createElement(View,{style:{paddingTop:80,paddingHorizontal:20}},React.createElement(Text,null,'
    "'AppStore default verification'),React.createElement(Text,null,'Empty native catalog; rejection only'),"
    "React.createElement(Button,{title:'Invoke empty catalog',onPress:invoke}),React.createElement(Text,{testID:'appstore-result'},state));}\n"
    " AppRegistry.registerComponent('AppStoreConsumer',()=>App);\n"
    '}'
)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apk", type=Path, required=True)
    parser.add_argument("--consumer", type=Path, required=True)
    parser.add_argument("--out-dir", type=Path, required=True)
    parser.add_argument("--emulator-port", type=int, default=5582)
    parser.add_argument("--metro-port", type=int, default=8099)
    args = parser.parse_args()
    out = args.out_dir.resolve()
    if out.exists():
        parser.error("Fresh evidence directory required")
    apk = args.apk.resolve()
    consumer = args.consumer.resolve()
    modules = consumer / "node_modules"
    sha = lambda b: hashlib.sha256(b).hexdigest()
    badging = subprocess.check_output(
        [str(SDK / "build-tools/35.0.0/aapt"), "dump", "badging", str(apk)], text=True
    )
    assert (
        "package: name='org.example.appstoreconsumer'" in badging
        and "application-debuggable" in badging
    )
    assert "application: label=" in badging
    assert (
        sha(apk.read_bytes())
        == "b61775a753b041bcd8ad0c003a62650f973790db4cba0cf79cf48a5997c1566d"
    ), "This bounded run accepts only frozen installed-r1 default APK"
    assert (
        modules.is_dir()
        and (modules / "@foundation/native-app-store").is_dir()
        and not (modules / "@foundation/native-app-store").is_symlink()
    )
    out.mkdir(parents=True)
    (out / "apk-badging.log").write_text(badging)
    run_id = "appstore-default-" + str(time.time_ns())
    serial = "emulator-" + str(args.emulator_port)
    work = Path(tempfile.mkdtemp(prefix="appstore-default-rn-probe-")).resolve()
    inputs = {
        "runner": {
            "sha256": sha(Path(__file__).read_bytes()),
            "utf8Source": Path(__file__).read_text(),
        },
        "probe": {"sha256": sha(PROBE.encode()), "utf8Source": PROBE},
    }
    (out / "executed-inputs.json").write_text(json.dumps(inputs, indent=2) + "\n")
    report = {
        "runId": run_id,
        "status": "RUNNING",
        "scope": "Default empty native catalog real RN rejection plus process cold start only; no store opened, no fixture/second identity or native upgrade",
        "apk": str(apk),
        "apkSha256": sha(apk.read_bytes()),
        "consumer": str(consumer),
        "serial": serial,
        "avd": AVD,
        "metroPort": args.metro_port,
        "executedInputsSha256": sha((out / "executed-inputs.json").read_bytes()),
        "runnerSha256": inputs["runner"]["sha256"],
        "probeSha256": inputs["probe"]["sha256"],
        "dataCleared": False,
        "nativeRebuilt": False,
        "apkModified": False,
        "steps": [],
    }
    prefs = f"shared_prefs/{PACKAGE}_preferences.xml"
    backup = prefs + "." + run_id + ".backup"
    remote = "/sdcard/" + run_id + ".xml"
    metro = emulator = metro_log = emu_log = None
    owned = False
    reverse = False
    pref_changed = False
    had_prefs = False
    old_prefs = None

    def adb(*parts, check=True, timeout=45, input=None):
        r = subprocess.run(
            [str(ADB), "-s", serial, *parts],
            capture_output=True,
            timeout=timeout,
            input=input,
        )
        if check and r.returncode:
            raise RuntimeError(str(parts) + ": " + repr(r.stdout) + repr(r.stderr))
        return r.stdout

    def own(script, input=None):
        return adb(
            "shell", "run-as", PACKAGE, "sh", "-c", shlex.quote(script), input=input
        )

    def events():
        rows = []
        for line in (
            adb("logcat", "-d", "-v", "raw", "-s", "ReactNativeJS:I", check=False)
            .decode(errors="replace")
            .splitlines()
        ):
            if "APPSTORE_DEFAULT_RUNTIME " not in line:
                continue
            try:
                x = json.loads(line.split("APPSTORE_DEFAULT_RUNTIME ", 1)[1])
            except ValueError:
                continue
            if x.get("runId") == run_id:
                rows.append(x)
        return rows

    def wait_for(fn, timeout=100):
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            found = [x for x in events() if fn(x)]
            if found:
                return found[-1]
            time.sleep(0.4)
        raise RuntimeError("RN event timeout")

    def tree():
        adb("shell", "uiautomator", "dump", remote)
        return adb("exec-out", "cat", remote)

    def capture(label, event):
        xml = tree()
        nodes = list(ET.fromstring(xml).iter("node"))
        assert any(x.get("text") == "AppStore default verification" for x in nodes)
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
                "pid": adb("shell", "pidof", PACKAGE).decode().strip(),
                "event": event,
                "nativeTextNodes": sum(
                    x.get("class") == "android.widget.TextView" for x in nodes
                ),
            }
        )

    def invoke(realm):
        for x in ET.fromstring(tree()).iter("node"):
            if x.get("text", "").casefold() == "invoke empty catalog":
                a, b, c, d = map(int, re.findall(r"\d+", x.get("bounds")))
                adb("shell", "input", "tap", str((a + c) // 2), str((b + d) // 2))
                break
        else:
            raise RuntimeError("Probe action missing")
        result = wait_for(
            lambda x: x.get("realm") == realm
            and x["kind"] in ["rejected", "unexpected-success"]
        )
        assert (
            result["kind"] == "rejected" and result["code"] == "E_UNAVAILABLE"
        ), result
        return result

    try:
        devices = subprocess.check_output([str(ADB), "devices", "-l"], text=True)
        report["devicesBefore"] = devices
        assert serial not in devices and AVD not in devices
        for port in [args.metro_port, args.emulator_port, args.emulator_port + 1]:
            with socket.socket() as s:
                assert s.connect_ex(("127.0.0.1", port)) != 0, "Port occupied"
        emu_log = (out / "emulator.log").open("w")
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
            stdout=emu_log,
            stderr=subprocess.STDOUT,
        )
        owned = True
        for _ in range(180):
            if emulator.poll() is not None:
                raise RuntimeError("Owned emulator exited")
            if (
                adb("shell", "getprop", "sys.boot_completed", check=False).strip()
                == b"1"
            ):
                break
            time.sleep(0.5)
        else:
            raise RuntimeError("Boot timeout")
        assert AVD.encode() in adb("emu", "avd", "name")
        report["api"] = adb("shell", "getprop", "ro.build.version.sdk").decode().strip()
        assert report["api"] == "34"
        report["packageBeforeInstall"] = adb(
            "shell", "pm", "path", PACKAGE, check=False
        ).decode()
        report["reverseBefore"] = adb("reverse", "--list").decode()
        assert f"tcp:{args.metro_port}" not in report["reverseBefore"]
        (out / "install.log").write_bytes(adb("install", "-r", str(apk), timeout=120))
        adb("shell", "am", "force-stop", PACKAGE)
        path = (
            adb("shell", "pm", "path", PACKAGE)
            .decode()
            .strip()
            .removeprefix("package:")
        )
        assert sha(adb("exec-out", "cat", path)) == report["apkSha256"]
        report["installedApkByteIdentical"] = True
        (work / "node_modules").symlink_to(modules, target_is_directory=True)
        (work / "package.json").write_text('{"private":true}')
        (work / "probe.js").write_text(PROBE)
        (work / "index.js").write_text(
            'import {register} from "./probe.js";register('
            + json.dumps({"runId": run_id})
            + ");\n"
        )
        (work / "react-native.config.cjs").write_text(
            'const p=require("@react-native/community-cli-plugin");module.exports={commands:[p.startCommand,p.bundleCommand]};\n'
        )
        (work / "babel.config.cjs").write_text(
            'module.exports={presets:[require.resolve("@react-native/babel-preset")]};\n'
        )
        config = (
            "const fs=require('fs'),crypto=require('crypto');const {getDefaultConfig}=require(METRO);const "
            'base=getDefaultConfig(__dirname);let responses=[];module.exports={...base,maxWorkers:2,projectRoot:__dirname,'
            'watchFolders:[MODULES],cacheStores:[],fileMapCacheDirectory:CACHE,resolver:{...base.resolver,'
            'disableHierarchicalLookup:false,nodeModulesPaths:[MODULES]},server:{...base.server,'
            "enhanceMiddleware:(middleware)=>(req,res,next)=>{if(req.url.includes('.bundle')){let chunks=[];const "
            'write=res.write.bind(res),end=res.end.bind(res);res.write=(b,...rest)=>{if(b)chunks.push(Buffer.from(b));'
            'return write(b,...rest)};res.end=(b,...rest)=>{if(b)chunks.push(Buffer.from(b));const '
            "bytes=Buffer.concat(chunks),hash=crypto.createHash('sha256').update(bytes).digest('hex');"
            "fs.writeFileSync(OUT+'/served-'+hash+'.bundle',bytes);responses.push({url:req.url,status:res.statusCode,"
            "bytes:bytes.length,sha256:hash});fs.writeFileSync(OUT+'/served-responses.json',JSON.stringify(responses,null,"
            '2));return end(b,...rest)}}return middleware(req,res,next)}}};'
        )
        for key, value in {
            "METRO": str(modules / "@react-native/metro-config/dist/index.js"),
            "MODULES": str(modules),
            "CACHE": str(work / "metro-cache"),
            "OUT": str(out),
        }.items():
            config = config.replace(key, json.dumps(value))
        (work / "metro.config.cjs").write_text(config)
        inputs["generated"] = {
            name: (work / name).read_text()
            for name in [
                "index.js",
                "babel.config.cjs",
                "react-native.config.cjs",
                "metro.config.cjs",
            ]
        }
        (out / "executed-inputs.json").write_text(json.dumps(inputs, indent=2) + "\n")
        report["executedInputsSha256"] = sha(
            (out / "executed-inputs.json").read_bytes()
        )
        metro_log = (out / "metro.log").open("w")
        metro = subprocess.Popen(
            [
                "node",
                str(modules / "@react-native-community/cli/build/bin.js"),
                "start",
                "--config",
                str(work / "metro.config.cjs"),
                "--port",
                str(args.metro_port),
            ],
            cwd=work,
            env={**os.environ, "CI": "1"},
            stdout=metro_log,
            stderr=subprocess.STDOUT,
        )
        for _ in range(100):
            if metro.poll() is not None:
                raise RuntimeError("Metro exited")
            try:
                if (
                    b"packager-status:running"
                    in urllib.request.urlopen(
                        f"http://127.0.0.1:{args.metro_port}/status", timeout=1
                    ).read()
                ):
                    break
            except OSError:
                pass
            time.sleep(0.4)
        else:
            raise RuntimeError("Metro timeout")
        had_prefs = own(f"if [ -e {prefs} ]; then echo yes; fi").strip() == b"yes"
        if had_prefs:
            old_prefs = own("cat " + prefs)
            own(f"test ! -e {backup} && mv {prefs} {backup}")
        pref_changed = True
        own(
            "mkdir -p shared_prefs;umask 077;cat > " + prefs,
            input=f'<?xml version="1.0" encoding="utf-8"?><map><string name="debug_http_host">127.0.0.1:{args.metro_port}</string></map>'.encode(),
        )
        adb("reverse", f"tcp:{args.metro_port}", f"tcp:{args.metro_port}")
        reverse = True

        def launch():
            return adb("shell", "am", "start", "-W", "-n", PACKAGE + "/.MainActivity")

        (out / "first-launch.log").write_bytes(launch())
        first = wait_for(lambda x: x["kind"] == "mounted")
        assert first["hermes"] and first["openMethod"]
        capture("01-first-ready", first)
        capture("02-first-unavailable", invoke(first["realm"]))
        first_pid = adb("shell", "pidof", PACKAGE).strip()
        adb("shell", "am", "force-stop", PACKAGE)
        (out / "cold-launch.log").write_bytes(launch())
        cold = wait_for(
            lambda x: x["kind"] == "mounted" and x["realm"] != first["realm"]
        )
        assert cold["hermes"] and cold["openMethod"]
        assert adb("shell", "pidof", PACKAGE).strip() != first_pid
        capture("03-cold-ready", cold)
        capture("04-cold-unavailable", invoke(cold["realm"]))
        responses = json.loads((out / "served-responses.json").read_text())
        assert responses and all(x["status"] == 200 for x in responses)
        for x in responses:
            body = (out / ("served-" + x["sha256"] + ".bundle")).read_bytes()
            assert sha(body) == x["sha256"] and len(body) == x["bytes"]
            assert run_id.encode() in body and b"APPSTORE_DEFAULT_RUNTIME " in body
        report["servedJavascript"] = {
            "responses": responses,
            "runIdAndProbeMarkerInExactServedBytes": True,
            "runtimeSourceMapClaimed": False,
        }
        assert not any(x["kind"] == "unexpected-success" for x in events())
        report["status"] = "PASS_DEFAULT_EMPTY_CATALOG_FIRST_AND_PROCESS_COLD_REAL_RN"
    except Exception as error:
        report["status"] = "FAILED"
        report["error"] = repr(error)
        if owned:
            (out / "failure-logcat.log").write_bytes(
                adb("logcat", "-d", "-v", "threadtime", check=False)
            )
        raise
    finally:
        errors = []

        def clean(label, fn):
            try:
                fn()
            except Exception as error:
                errors.append(label + ": " + repr(error))

        if owned:
            clean("stop-app", lambda: adb("shell", "am", "force-stop", PACKAGE))
            if pref_changed:

                def restore():
                    if had_prefs:
                        own(f"mv -f {backup} {prefs}")
                        assert own("cat " + prefs) == old_prefs
                    else:
                        own("rm -f " + prefs)
                        assert own("test ! -e " + prefs) == b""

                clean("restore-preferences", restore)
            if reverse:
                clean(
                    "remove-reverse",
                    lambda: adb("reverse", "--remove", f"tcp:{args.metro_port}"),
                )
            clean("remove-ui-xml", lambda: adb("shell", "rm", "-f", remote))
            report["events"] = events()
            report["reverseAfter"] = adb("reverse", "--list", check=False).decode()
        if metro:
            metro.terminate()
            try:
                metro.wait(timeout=10)
            except subprocess.TimeoutExpired:
                metro.kill()
                metro.wait(timeout=5)
        if metro_log:
            metro_log.close()
        shutil.rmtree(work)
        if owned:
            clean("normal-owned-avd-stop", lambda: adb("emu", "kill"))
            try:
                emulator.wait(timeout=25)
            except subprocess.TimeoutExpired:
                errors.append("Owned emulator did not exit normally")
        if emu_log:
            emu_log.close()
        report["cleanup"] = {
            "errors": errors,
            "metroStopped": metro is None or metro.poll() is not None,
            "ownedEmulatorStopped": emulator is None or emulator.poll() is not None,
            "temporaryRootRemoved": not work.exists(),
            "appDataPreserved": True,
            "preferencesRestored": pref_changed
            and not any("preferences" in e for e in errors),
            "reverseRemoved": reverse
            and f"tcp:{args.metro_port}" not in report.get("reverseAfter", ""),
            "noClearUninstallGrantWipe": True,
        }
        report["finishedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        (out / "runtime-report.json").write_text(json.dumps(report, indent=2) + "\n")
        if errors:
            raise RuntimeError("Cleanup errors: " + repr(errors))


if __name__ == "__main__":
    main()
