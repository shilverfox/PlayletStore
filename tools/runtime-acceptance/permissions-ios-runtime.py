#!/usr/bin/env python3
"""Owned Simulator actual RN/SDK Permissions runtime. No native rebuild or TCC reset."""
import argparse, datetime, hashlib, importlib.util, json, os, pathlib, plistlib, shutil, subprocess, tempfile, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = pathlib.Path(__file__).resolve().parents[2]
NODE = pathlib.Path(
    "/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
)
SIM = "173917FB-915D-4908-9823-3574ED1DBF52"
APP_ID = "org.example.permissionsconsumer"
NAME = "PermissionsConsumer"


def sha(p):
    return hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()


def execute(a):
    out = pathlib.Path(a.output).resolve()
    out.mkdir(parents=True, exist_ok=False)
    buildpath = pathlib.Path(a.build_report).resolve()
    build = json.loads(buildpath.read_text())
    consumer = pathlib.Path(build["consumer"]).resolve()
    assert (
        build["status"] == "PASSED_BUILDS_ONLY"
        and build["applicationId"] == APP_ID
        and build["componentName"] == NAME
    )
    assert (
        build["installed"]["permissions"]["version"]
        == build["installed"]["native-permissions"]["version"]
        == "0.1.0-next.0"
    )
    assert consumer.is_dir() and not consumer.is_relative_to(ROOT)
    work = pathlib.Path(
        tempfile.mkdtemp(prefix="foundation-permissions-ios-runtime-")
    ).resolve()
    files = [
        pathlib.Path(__file__).resolve(),
        ROOT / "tools/runtime-acceptance/permissions-ios-ui.swift",
        ROOT / "tools/runtime-acceptance/create-permissions-ios-ui-runner.rb",
        ROOT / "tools/runtime-acceptance/permissions-probe.js",
    ]
    report = {
        "status": "RUNNING",
        "startedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "scope": "Real RN/Hermes public SDK and unchanged published native library on explicitly owned iOS Simulator. JS-only test app copies are not original Production UI acceptance; no real camera authorization claim without hardware/dialog evidence.",
        "sourceHashesAtStart": {str(p): sha(p) for p in files},
        "buildReport": {"path": str(buildpath), "sha256": sha(buildpath)},
        "consumer": str(consumer),
        "device": SIM,
        "appId": APP_ID,
        "componentName": NAME,
        "commands": [],
        "stages": [],
        "cleanup": {},
        "nativeProducts": {},
    }
    records = []
    lock = threading.RLock()
    started = False
    authorized = False
    server = None
    stream = None
    handles = []
    session = "permissions-ios-" + str(time.time_ns())
    runs = {v: session + "-" + v for v in ["default", "camera"]}
    report["runs"] = runs
    env = dict(
        os.environ, PATH=str(NODE.parent) + os.pathsep + os.environ.get("PATH", "")
    )
    spec = importlib.util.spec_from_file_location(
        "permissions_text_hash_helper",
        ROOT / "tools/runtime-acceptance/security-runtime.py",
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    text_hashes = module.native_text_hashes
    report["nativeTextHelperSha256"] = sha(
        ROOT / "tools/runtime-acceptance/security-runtime.py"
    )

    def save():
        with lock:
            (out / "runtime-report.json").write_text(
                json.dumps(report, indent=2) + "\n"
            )
            (out / "records.json").write_text(json.dumps(records, indent=2) + "\n")

    def command(argv, label=None, check=True, cwd=None, timeout=180):
        r = subprocess.run(
            [str(x) for x in argv],
            cwd=cwd,
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            timeout=timeout,
        )
        row = {
            "argv": [str(x) for x in argv],
            "cwd": str(cwd),
            "exitCode": r.returncode,
        }
        if label:
            (out / (label + ".log")).write_text(r.stdout)
            row["log"] = label + ".log"
            row["logSha256"] = sha(out / (label + ".log"))
        else:
            row["stdout"] = r.stdout
        report["commands"].append(row)
        save()
        if check and r.returncode:
            raise RuntimeError(str(row) + "\n" + r.stdout[-1200:])
        return r.stdout.strip()

    def sim(*args, **kwargs):
        return command(["xcrun", "simctl", *args], **kwargs)

    def wait(predicate, label, seconds=45):
        until = time.monotonic() + seconds
        while time.monotonic() < until:
            value = predicate()
            if value:
                return value
            time.sleep(0.1)
        raise TimeoutError(label)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_GET(self):
            from urllib.parse import urlparse, parse_qs

            q = urlparse(self.path)
            run = parse_qs(q.query).get("runId", [""])[0]
            if q.path != "/events" or run not in runs.values():
                self.send_error(403)
                return
            with lock:
                body = json.dumps(
                    [r for r in records if r.get("runId") == run]
                ).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self):
            record = json.loads(
                self.rfile.read(int(self.headers.get("Content-Length", "0")))
            )
            if self.path != "/records" or record.get("runId") not in runs.values():
                self.send_error(403)
                return
            with lock:
                record["collectorOrdinal"] = len(records) + 1
                records.append(record)
                save()
            self.send_response(204)
            self.end_headers()

    try:
        # Guard exact archived products and actual installed public SDK before Simulator mutation.
        installed = consumer / "node_modules/@foundation/permissions/dist/index.js"
        assert (
            sha(installed)
            == "dd95f0b03140b75e1ad988344052797abc8b6f7cbab9f8d6acf3506b4a80cb7e"
        )
        report["installedSdkDistSha256"] = sha(installed)
        report["installedNativeSourceProof"] = build["installedAfterBuild"][
            "native-permissions"
        ]
        inventory = json.loads(sim("list", "devices", "-j"))
        (out / "devices-before.json").write_text(json.dumps(inventory, indent=2) + "\n")
        device = [
            d for g in inventory["devices"].values() for d in g if d["udid"] == SIM
        ]
        assert (
            len(device) == 1
            and device[0]["name"].startswith("FoundationSceneConsumer_26_5_")
            and device[0]["isAvailable"]
        )
        authorized = True
        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        port = server.server_address[1]
        threading.Thread(target=server.serve_forever, daemon=True).start()
        report["collectorPort"] = port
        # Freeze only our additional entry/probe files; do not touch Android's entry or shared source.
        payload = (ROOT / "tools/runtime-acceptance/permissions-probe.js").read_bytes()
        fixed = consumer / "permissions-ios-shared-fixed.js"
        assert not fixed.exists()
        fixed.write_bytes(payload)
        assert (
            sha(fixed)
            == report["sourceHashesAtStart"][
                str(ROOT / "tools/runtime-acceptance/permissions-probe.js")
            ]
        )
        for variant, productKey in [
            ("default", "ios-default-production"),
            ("camera", "ios-camera-release"),
        ]:
            product = build["products"][productKey]
            archive = pathlib.Path(product["archive"])
            assert sha(archive) == product["sha256"]
            dest = work / variant
            dest.mkdir()
            command(["tar", "-xzf", archive, "-C", dest], variant + "-extract")
            apps = list(dest.glob("*.app"))
            assert len(apps) == 1
            app = apps[0]
            info = plistlib.loads((app / "Info.plist").read_bytes())
            assert info["CFBundleIdentifier"] == APP_ID and info[
                "CFBundleSupportedPlatforms"
            ] == ["iPhoneSimulator"]
            binary = app / info["CFBundleExecutable"]
            original = {
                str(p.relative_to(app)): sha(p) for p in app.rglob("*") if p.is_file()
            }
            originalText = text_hashes(binary)
            assert sha(binary) == product["nativeSha256"]
            entry = consumer / ("permissions-ios-entry-" + variant + ".js")
            assert not entry.exists()
            config = {
                "componentName": NAME,
                "runId": runs[variant],
                "endpoint": "http://localhost:" + str(port),
            }
            entry.write_text(
                "const config="
                + json.dumps(config)
                + ";\n"
                + (
                    "const {NativeModules}=require('react-native');\n"
                    "const originalLog=console.log.bind(console);let rawCancelObserved=false;\n"
                    "const send=record=>{fetch(config.endpoint+'/records',{method:'POST',"
                    "headers:{'Content-Type':'application/json'},body:JSON.stringify(record)}).catch(()=>{})};\n"
                    "console.log=(...values)=>{originalLog(...values);const text=values[0];if(typeof "
                    "text==='string'&&text.startsWith('PERMISSIONS_RUNTIME ')){const "
                    "record=JSON.parse(text.slice('PERMISSIONS_RUNTIME '.length));send(record);"
                    "if(record.kind==='mounted'&&!rawCancelObserved){rawCancelObserved=true;"
                    "Promise.resolve().then(()=>NativeModules.FoundationPermissions.cancel({requestId:'ios-raw-cancel',"
                    "moduleId:'permissions-ios',sessionId:config.runId})).then(value=>send({runId:config.runId,"
                    "realmId:record.realmId,kind:'ios-raw-cancel',value,actualNativeBridge:true}),error=>send({runId:config.runId,"
                    "kind:'ios-raw-cancel-error',error:String(error.code||error)}));}}};\n"
                    "require('./permissions-ios-shared-fixed').registerPermissionsProbe(config);\n"
                )
            )
            bundle = out / (variant + "-probe.jsbundle")
            sm = out / (variant + "-probe.map")
            command(
                [
                    NODE,
                    "node_modules/react-native/cli.js",
                    "bundle",
                    "--platform",
                    "ios",
                    "--dev",
                    "false",
                    "--entry-file",
                    entry.name,
                    "--bundle-output",
                    bundle,
                    "--sourcemap-output",
                    sm,
                ],
                variant + "-metro-bundle",
                cwd=consumer,
            )
            mapdata = json.loads(sm.read_text())
            idx = [
                i
                for i, s in enumerate(mapdata["sources"])
                if s.endswith("/@foundation/permissions/dist/index.js")
            ]
            assert idx and hashlib.sha256(
                mapdata["sourcesContent"][idx[0]].encode()
            ).hexdigest() == sha(installed)
            shutil.copyfile(bundle, app / "main.jsbundle")
            changed = [p for p, v in original.items() if sha(app / p) != v]
            assert changed == ["main.jsbundle"]
            assert text_hashes(binary) == originalText
            report["nativeProducts"][variant] = {
                "originalArchive": str(archive),
                "originalArchiveSha256": sha(archive),
                "originalNativeSha256": product["nativeSha256"],
                "probeNativeSha256": sha(binary),
                "nativeTextSha256": originalText,
                "changedFiles": changed,
                "probeBundleSha256": sha(bundle),
                "probeMapSha256": sha(sm),
                "entrySha256": sha(entry),
                "info": info,
                "sdkMapSource": mapdata["sources"][idx[0]],
                "nativeCodeUnchanged": True,
                "path": str(app),
            }
            save()
        # Separate UI automation project; no target-app implementation or main DD build.
        runner = work / "runner"
        rubyenv = dict(env, GEM_HOME="/opt/homebrew/Cellar/cocoapods/1.17.0/libexec")
        r = subprocess.run(
            [
                "ruby",
                str(
                    ROOT
                    / "tools/runtime-acceptance/create-permissions-ios-ui-runner.rb"
                ),
                str(runner),
            ],
            env=rubyenv,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )
        (out / "ui-runner-generation.log").write_text(r.stdout)
        assert r.returncode == 0
        command(
            [
                "xcodebuild",
                "-project",
                runner / "PermissionsUI.xcodeproj",
                "-scheme",
                "PermissionsUI",
                "-sdk",
                "iphonesimulator",
                "-destination",
                "generic/platform=iOS Simulator",
                "-derivedDataPath",
                work / "ui-derived",
                "CODE_SIGNING_ALLOWED=YES",
                "CODE_SIGN_IDENTITY=-",
                "build-for-testing",
            ],
            "ui-runner-build",
            timeout=240,
        )
        xcts = list((work / "ui-derived/Build/Products").glob("*.xctestrun"))
        assert len(xcts) == 1
        report["compiledUiTestSourceSha256"] = sha(runner / "PermissionsUI.swift")
        assert report["compiledUiTestSourceSha256"] == sha(
            ROOT / "tools/runtime-acceptance/permissions-ios-ui.swift"
        )
        if device[0]["state"] == "Shutdown":
            sim("boot", SIM)
            started = True
            sim("bootstatus", SIM, "-b", timeout=120)
        fd = (out / "native-console.log").open("w")
        handles.append(fd)
        stream = subprocess.Popen(
            [
                "xcrun",
                "simctl",
                "spawn",
                SIM,
                "log",
                "stream",
                "--style",
                "compact",
                "--predicate",
                'process == "PermissionsConsumer"',
            ],
            stdout=fd,
            stderr=subprocess.STDOUT,
        )

        def test(variant, method, label):
            run = plistlib.loads(xcts[0].read_bytes())

            def inject(value):
                if isinstance(value, dict):
                    if "TestBundlePath" in value:
                        value.setdefault("EnvironmentVariables", {})[
                            "PERMISSIONS_COLLECTOR"
                        ] = (
                            "http://127.0.0.1:"
                            + str(port)
                            + "/events?runId="
                            + runs[variant]
                        )
                    for v in value.values():
                        inject(v)
                elif isinstance(value, list):
                    for v in value:
                        inject(v)

            inject(run)
            testfile = xcts[0].parent / (label + ".xctestrun")
            testfile.write_bytes(plistlib.dumps(run))
            report.setdefault("testRunInputs", {})[label] = {
                "sha256": sha(testfile),
                "runId": runs[variant],
            }
            save()
            command(
                [
                    "xcodebuild",
                    "test-without-building",
                    "-xctestrun",
                    testfile,
                    "-destination",
                    "id=" + SIM,
                    "-only-testing:PermissionsUI/PermissionsIOSUI/" + method,
                    "-parallel-testing-enabled",
                    "NO",
                    "-resultBundlePath",
                    out / (label + ".xcresult"),
                ],
                label + "-xctest",
                timeout=240,
            )
            sim("io", SIM, "screenshot", out / (label + ".png"))
            report["stages"].append(
                {
                    "stage": label,
                    "records": len(records),
                    "screenshotSha256": sha(out / (label + ".png")),
                }
            )
            save()

        for variant in ["default", "camera"]:
            app = pathlib.Path(report["nativeProducts"][variant]["path"])
            sim("terminate", SIM, APP_ID, check=False)
            sim("install", SIM, app)
            before = len(records)
            pid = sim("launch", SIM, APP_ID)
            mounted = wait(
                lambda: next(
                    (
                        r
                        for r in records[before:]
                        if r.get("runId") == runs[variant]
                        and r.get("kind") == "mounted"
                    ),
                    None,
                ),
                "actual native/SDK mounted",
            )
            assert mounted["hermes"] and all(mounted["nativeMethods"].values())
            realm = mounted["realmId"]
            report["nativeProducts"][variant]["firstLaunch"] = pid
            test(
                variant,
                "testDefaultFlow" if variant == "default" else "testCameraFlow",
                variant + "-flow",
            )
            before = len(records)
            sim("terminate", SIM, APP_ID)
            newpid = sim("launch", SIM, APP_ID)
            cold = wait(
                lambda: next(
                    (
                        r
                        for r in records[before:]
                        if r.get("runId") == runs[variant]
                        and r.get("kind") == "mounted"
                    ),
                    None,
                ),
                "actual cold mounted",
            )
            assert cold["realmId"] != realm
            report["nativeProducts"][variant]["coldLaunch"] = {
                "first": pid,
                "cold": newpid,
                "firstRealm": realm,
                "coldRealm": cold["realmId"],
            }
            test(variant, "testColdStatus", variant + "-cold")
            target = out / (variant + "-actual-probe.app.tgz")
            command(
                ["tar", "-czf", target, "-C", app.parent, app.name],
                variant + "-archive",
            )
            report["nativeProducts"][variant]["probeArchive"] = {
                "path": str(target),
                "sha256": sha(target),
            }
            save()
        cameraStatuses = [
            r["value"]
            for r in records
            if r.get("runId") == runs["camera"]
            and r.get("kind") == "end"
            and r.get("action") == "status"
        ]
        assert cameraStatuses
        report["cameraSimulatorObservedStatuses"] = cameraStatuses
        report["cameraHardwareLimit"] = (
            "Real AVFoundation/RN state reports unavailable; no physical camera grant/denial/prompt/late-result acceptance claimed."
            if all(r["status"] == "unavailable" for r in cameraStatuses)
            else "See actual status and XCTest OS dialog behavior; do not infer unobserved authorization branches."
        )
        assert sha(buildpath) == report["buildReport"]["sha256"]
        report["status"] = (
            "PASSED_REAL_IOS_SDK_AND_NATIVE_LIMITED_BY_OBSERVED_SIMULATOR_CAPABILITIES"
        )
        save()
    except Exception as e:
        report["status"] = "FAILED"
        report["error"] = repr(e)
        save()
        raise
    finally:
        errors = []
        if authorized:
            try:
                sim("terminate", SIM, APP_ID, check=False)
            except Exception as e:
                errors.append(str(e))
            if started:
                try:
                    sim("shutdown", SIM)
                except Exception as e:
                    errors.append(str(e))
        if stream and stream.poll() is None:
            stream.terminate()
            stream.wait(timeout=10)
        if server:
            server.shutdown()
            server.server_close()
        for h in handles:
            h.close()
        shutil.rmtree(work)
        report["cleanup"] = {
            "errors": errors,
            "startedOwnedSimulator": started,
            "temporaryRuntimeWorkspaceRemoved": not work.exists(),
            "simulatorDataErased": False,
            "externalConsumerRetainedUntilRootReview": True,
            "mainDerivedDataUntouched": True,
            "sharedCachesRetained": True,
        }
        report["finishedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        save()


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--build-report", required=True)
    p.add_argument("--output", required=True)
    execute(p.parse_args())
