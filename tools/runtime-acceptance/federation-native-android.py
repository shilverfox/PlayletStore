#!/usr/bin/env python3
"""Original generated Federation thin-shell runtime. No JS replacement or native rebuild."""
import argparse, datetime, hashlib, json, os, pathlib, re, shutil, socket, subprocess, threading, time, urllib.parse, urllib.request, xml.etree.ElementTree as ET
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = pathlib.Path(__file__).resolve().parents[2]
SDK = pathlib.Path.home() / "Library/Android/sdk"
ADB = SDK / "platform-tools/adb"
NODE = pathlib.Path(
    "/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
)
AVD = "foundation_connectivity_delivery_api34_20261024"


def sha(p):
    return hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()


def main(a):
    out = pathlib.Path(a.output).resolve()
    out.mkdir(parents=True, exist_ok=False)
    receiptpath = pathlib.Path(a.native_report).resolve()
    native = json.loads(receiptpath.read_text())
    assert native["status"] == "PASSED_NATIVE_BUILDS_NO_OS_RUN"
    report = {
        "status": "RUNNING",
        "startedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "scope": "Original CLI .5-generated Android Debug thin shells on owned API34; actual native Connectivity and original Load local remote/Core identity checks, first process and cold process. No substituted JS entry or SDK/native mock.",
        "receipt": {"path": str(receiptpath), "sha256": sha(receiptpath)},
        "stages": [],
        "commands": [],
        "requests": [],
        "cleanup": {},
        "inputs": {},
    }
    sources = [
        pathlib.Path(__file__).resolve(),
        ROOT / "tools/runtime-acceptance/federation-http-observer.cjs",
    ]
    report["executedSources"] = [
        {"path": str(p), "sha256": sha(p), "utf8Source": p.read_text()} for p in sources
    ]
    emulator = server = repack = logcat = None
    handles = []
    owned = False
    package = None
    reverse = []
    serial = "emulator-" + str(a.port)
    env = dict(
        os.environ,
        PATH=str(NODE.parent) + os.pathsep + os.environ.get("PATH", ""),
        CI="1",
        FOUNDATION_MODULE="",
        FOUNDATION_HOST_ENTRY="",
    )
    env.pop("FOUNDATION_FEDERATION_REMOTE", None)
    env.pop("FOUNDATION_MODULE", None)
    env.pop("FOUNDATION_HOST_ENTRY", None)

    def save():
        (out / "runtime-report.json").write_text(json.dumps(report, indent=2) + "\n")

    def command(args, label=None, check=True, timeout=120, cwd=None):
        r = subprocess.run(
            [str(x) for x in args],
            cwd=cwd,
            env=env,
            capture_output=True,
            timeout=timeout,
        )
        row = {
            "args": [str(x) for x in args],
            "exitCode": r.returncode,
            "cwd": str(cwd),
        }
        if label:
            (out / (label + ".log")).write_bytes(r.stdout + r.stderr)
            row["log"] = label + ".log"
            row["sha256"] = sha(out / (label + ".log"))
        else:
            row["stdout"] = (r.stdout + r.stderr).decode(errors="replace")
        report["commands"].append(row)
        save()
        if check and r.returncode:
            raise RuntimeError(
                str(row) + (r.stdout + r.stderr).decode(errors="replace")[-2000:]
            )
        return r.stdout

    def adb(*parts, **kw):
        return command([ADB, "-s", serial, *parts], **kw)

    def available(port):
        with socket.socket() as sock:
            assert (
                sock.connect_ex(("127.0.0.1", port)) != 0
            ), "Owned service port already in use: " + str(port)

    def wait(fn, label, seconds=90):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            value = fn()
            if value:
                return value
            time.sleep(0.5)
        raise TimeoutError(label)

    def xml():
        adb("shell", "uiautomator", "dump", "/sdcard/foundation-fed-window.xml")
        return adb("exec-out", "cat", "/sdcard/foundation-fed-window.xml")

    def tree_has(text):
        try:
            return any(
                text in n.attrib.get("text", "")
                for n in ET.fromstring(xml()).iter("node")
            )
        except Exception:
            return False

    def capture(label):
        tree = xml()
        nodes = list(ET.fromstring(tree).iter("node"))
        (out / (label + ".xml")).write_bytes(tree)
        (out / (label + ".png")).write_bytes(adb("exec-out", "screencap", "-p"))
        (out / (label + "-activity.log")).write_bytes(
            adb("shell", "dumpsys", "activity", "top")
        )
        (out / (label + "-package.log")).write_bytes(
            adb("shell", "dumpsys", "package", package)
        )
        texts = [n.attrib.get("text", "") for n in nodes if n.attrib.get("text")]
        assert any("Connectivity consumer" in t for t in texts)
        assert any('"kind": "state"' in t for t in texts), texts
        observation = next(
            json.loads(t) for t in texts if t.lstrip().startswith("{") and '"kind"' in t
        )
        assert (
            observation["kind"] == "state"
            and observation["state"]["schemaVersion"] == 1
        )
        return {
            "screenshot": label + ".png",
            "screenshotSHA256": sha(out / (label + ".png")),
            "xml": label + ".xml",
            "xmlSHA256": sha(out / (label + ".xml")),
            "texts": texts,
            "observation": observation,
            "nativeTextNodeCount": sum(
                n.attrib.get("class") == "android.widget.TextView" for n in nodes
            ),
        }

    class Static(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_GET(self):
            parsed = urllib.parse.urlparse(self.path)
            file = (
                staticroot / urllib.parse.unquote(parsed.path.lstrip("/"))
            ).resolve()
            if not file.is_relative_to(staticroot) or not file.is_file():
                self.send_error(404)
                return
            data = file.read_bytes()
            row = {
                "ordinal": len(report["requests"]) + 1,
                "at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                "consumer": currentname,
                "stage": currentstage,
                "path": self.path,
                "status": 200,
                "source": str(file),
                "bytes": len(data),
                "sha256": hashlib.sha256(data).hexdigest(),
            }
            report["requests"].append(row)
            save()
            self.send_response(200)
            self.send_header(
                "Content-Type",
                (
                    "application/json"
                    if file.suffix == ".json"
                    else "application/javascript"
                ),
            )
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    try:
        assert not [
            line
            for line in command([ADB, "devices"]).decode().splitlines()[1:]
            if line.strip()
        ]
        available(a.port)
        available(a.port + 1)
        available(8081)
        available(9100)
        avds = command([SDK / "emulator/emulator", "-list-avds"]).decode().splitlines()
        assert AVD in avds
        avdconfig = pathlib.Path.home() / ".android/avd" / (AVD + ".avd") / "config.ini"
        assert avdconfig.is_file()
        report["ownedDevice"] = {
            "avd": AVD,
            "serial": serial,
            "configSHA256": sha(avdconfig),
            "api": 34,
        }
        h = (out / "emulator.log").open("wb")
        handles.append(h)
        emulator = subprocess.Popen(
            [
                str(SDK / "emulator/emulator"),
                "-avd",
                AVD,
                "-port",
                str(a.port),
                "-no-window",
                "-no-audio",
                "-no-boot-anim",
            ],
            stdout=h,
            stderr=subprocess.STDOUT,
        )
        wait(
            lambda: adb("shell", "getprop", "sys.boot_completed", check=False).strip()
            == b"1",
            "Owned AVD boot",
            150,
        )
        assert AVD.encode() in adb("emu", "avd", "name")
        assert adb("shell", "getprop", "ro.build.version.sdk").strip() == b"34"
        owned = True
        report["reverseBefore"] = adb("reverse", "--list").decode()
        assert not re.search(r"\btcp:(8081|9100)\b", report["reverseBefore"])
        for port in [8081, 9100]:
            adb("reverse", "tcp:" + str(port), "tcp:" + str(port))
            reverse.append(port)
        for c in native["consumers"]:
            currentname = c["name"]
            app = pathlib.Path(c["app"])
            package = c["applicationId"]
            apk = pathlib.Path(c["android"]["apk"])
            assert sha(apk) == c["android"]["sha256"]
            declaration = json.loads((app / "federation/modules.json").read_text())
            assert declaration["developmentOrigin"] == "http://localhost:9100"
            frozen = {
                f: sha(app / f)
                for f in [
                    "index.js",
                    "App.tsx",
                    "federation/host.js",
                    "federation/remote.js",
                    "federation/modules.json",
                    "rspack.config.mjs",
                    "package.json",
                    "package-lock.json",
                ]
            }
            report["inputs"][currentname] = {
                "apk": str(apk),
                "apkSHA256": sha(apk),
                "originalSources": frozen,
                "publicCoreSHA256": sha(
                    app / "node_modules/@foundation/core/dist/index.js"
                ),
                "publicBuildSHA256": sha(
                    app / "node_modules/@foundation/federation-build/config.mjs"
                ),
                "nativeConnectivitySHA256": sha(
                    app
                    / "node_modules/@foundation/connectivity/android/src/main/java/org/foundation/connectivity/FoundationConnectivityPackage.kt"
                ),
            }
            save()
            command(
                [NODE, "federation/bundle-remote.mjs", "android"],
                currentname + "-remote-build",
                cwd=app,
                timeout=300,
            )
            staticroot = (app / "dist/federation").resolve()
            remote = staticroot / "android" / declaration["remote"]["name"]
            assert (remote / "mf-manifest.json").is_file()
            dest = out / (currentname + "-remote-products")
            shutil.copytree(remote, dest)
            report["inputs"][currentname]["remoteProducts"] = [
                {
                    "path": str(p.relative_to(dest)),
                    "sha256": sha(p),
                    "bytes": p.stat().st_size,
                }
                for p in sorted(dest.rglob("*"))
                if p.is_file()
            ]
            server = ThreadingHTTPServer(("127.0.0.1", 9100), Static)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            observed = out / (currentname + "-host-http")
            observed.mkdir()
            h = (out / (currentname + "-repack.log")).open("wb")
            handles.append(h)
            repack = subprocess.Popen(
                [
                    str(NODE),
                    "node_modules/@react-native-community/cli/build/bin.js",
                    "start",
                    "--config",
                    "rspack.config.mjs",
                    "--port",
                    "8081",
                ],
                cwd=app,
                env=dict(
                    env,
                    NODE_OPTIONS="--require=" + str(sources[1]),
                    FEDERATION_HTTP_EVIDENCE=str(observed),
                ),
                stdout=h,
                stderr=subprocess.STDOUT,
            )

            def ready():
                if repack.poll() != None:
                    raise RuntimeError("Actual Repack server exited")
                try:
                    return (
                        b"packager-status:running"
                        in urllib.request.urlopen(
                            "http://127.0.0.1:8081/status", timeout=2
                        ).read()
                    )
                except Exception:
                    return False

            wait(ready, "Repack ready", 90)
            adb("install", "-r", apk, label=currentname + "-install", timeout=120)
            installed = (
                adb("shell", "pm", "path", package)
                .decode()
                .strip()
                .removeprefix("package:")
            )
            assert hashlib.sha256(adb("exec-out", "cat", installed)).hexdigest() == sha(
                apk
            )
            h = (out / (currentname + "-native-console.log")).open("wb")
            handles.append(h)
            logcat = subprocess.Popen(
                [str(ADB), "-s", serial, "logcat", "-v", "threadtime"],
                stdout=h,
                stderr=subprocess.STDOUT,
            )
            priorpid = None
            firstrealm = None
            for currentstage in ["first", "cold"]:
                startrequests = len(report["requests"])
                adb("shell", "am", "force-stop", package)
                adb(
                    "shell",
                    "am",
                    "start",
                    "-W",
                    "-n",
                    package + "/.MainActivity",
                    label=currentname + "-" + currentstage + "-launch",
                )
                wait(
                    lambda: tree_has("Connectivity consumer")
                    and tree_has('"kind": "state"'),
                    "Original native Connectivity page",
                    120,
                )
                pid = adb("shell", "pidof", package).decode().strip()
                assert pid and pid != priorpid
                before = capture(currentname + "-" + currentstage + "-before")
                realm = before["observation"]["state"]["realmId"]
                assert realm and realm != firstrealm
                for n in ET.fromstring(xml()).iter("node"):
                    if n.attrib.get("text", "").casefold() == "load local remote":
                        x1, y1, x2, y2 = map(
                            int, re.findall(r"\d+", n.attrib["bounds"])
                        )
                        adb(
                            "shell",
                            "input",
                            "tap",
                            str((x1 + x2) // 2),
                            str((y1 + y2) // 2),
                        )
                        break
                else:
                    raise AssertionError("Original Load local remote button missing")
                wait(
                    lambda: tree_has(
                        "Local remote loaded: public Core constructors are shared"
                    ),
                    "Actual remote/Core shared UI",
                    90,
                )
                after = capture(currentname + "-" + currentstage + "-after")
                requests = report["requests"][startrequests:]
                assert any(
                    r["path"].endswith("/mf-manifest.json") for r in requests
                ), requests
                assert any(".bundle" in r["path"] for r in requests)
                report["stages"].append(
                    {
                        "consumer": currentname,
                        "applicationId": package,
                        "stage": currentstage,
                        "pid": pid,
                        "realmId": realm,
                        "before": before,
                        "after": after,
                        "requests": requests,
                        "originalEntryUnmodified": True,
                        "actualNativeConnectivity": True,
                        "actualCoreConstructorAndScopeIdentityUI": True,
                    }
                )
                save()
                priorpid = pid
                firstrealm = realm
            adb("shell", "am", "force-stop", package)
            logcat.terminate()
            logcat.wait(timeout=10)
            logcat = None
            repack.terminate()
            repack.wait(timeout=15)
            repack = None
            server.shutdown()
            server.server_close()
            server = None
            assert {f: sha(app / f) for f in frozen} == frozen
            hostrows = [
                json.loads(l)
                for l in (observed / "responses.jsonl").read_text().splitlines()
            ]
            assert (
                sum(r["status"] == 200 and ".bundle" in r["url"] for r in hostrows) >= 2
            )
            report["inputs"][currentname]["actualHostResponses"] = hostrows
            report["inputs"][currentname]["nativeAndOriginalJSUnmodified"] = (
                sha(apk) == c["android"]["sha256"]
            )
            save()
        assert sha(receiptpath) == report["receipt"]["sha256"]
        assert all(
            sha(p) == r["sha256"] for p, r in zip(sources, report["executedSources"])
        )
        report["status"] = (
            "PASSED_ORIGINAL_ANDROID_THIN_SHELL_FIRST_COLD_TWO_IDENTITIES"
        )
        save()
    except Exception as e:
        report["status"] = "FAILED"
        report["error"] = repr(e)
        save()
        raise
    finally:
        errors = []
        if owned:
            if package:
                try:
                    adb("shell", "am", "force-stop", package)
                except Exception as e:
                    errors.append(str(e))
            for port in reverse:
                try:
                    adb("reverse", "--remove", "tcp:" + str(port))
                except Exception as e:
                    errors.append(str(e))
            try:
                adb("shell", "rm", "-f", "/sdcard/foundation-fed-window.xml")
                adb("emu", "kill")
                emulator.wait(timeout=40)
            except Exception as e:
                errors.append(str(e))
        for proc in [logcat, repack]:
            if proc and proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=15)
        if server:
            server.shutdown()
            server.server_close()
        for h in handles:
            h.close()
        report["cleanup"] = {
            "errors": errors,
            "ownedDeviceNormallyStopped": owned and emulator.poll() != None,
            "reverseRemoved": reverse,
            "noClearUninstallGrantWipeOrAuthorityMutation": True,
            "externalConsumersRetained": True,
            "sharedCachesRetained": True,
        }
        report["completedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        save()


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--native-report", required=True)
    p.add_argument("--output", required=True)
    p.add_argument("--port", type=int, default=5584)
    main(p.parse_args())
