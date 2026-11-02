#!/usr/bin/env python3
"""Real RN/Hermes Security bridge and same-identity old/new native persistence.
Only the explicit owned consumer and dedicated devices are mutable. No wipes,
key reset, native API shim, real credential, or production signing is used.
"""
import argparse, datetime, hashlib, json, os, plistlib, re, shlex, shutil, socket, struct, subprocess, tarfile, tempfile, threading, time, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
NODE = Path(
    "/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
)
os.environ["PATH"] = str(NODE.parent) + os.pathsep + os.environ.get("PATH", "")
os.environ["JAVA_HOME"] = (
    "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home"
)
APP_ID = "org.example.securityconsumer"
COMPONENT = "SecurityConsumer"
SDK = Path.home() / "Library/Android/sdk"
AVD = "foundation_connectivity_delivery_api34_20261024"
SIM = "173917FB-915D-4908-9823-3574ED1DBF52"
sha = lambda p: hashlib.sha256(Path(p).read_bytes()).hexdigest()


def native_text_hashes(path):
    data = Path(path).read_bytes()
    slices = [(0, len(data))]
    if data[:4] in [b"\xca\xfe\xba\xbe", b"\xca\xfe\xba\xbf"]:
        fat64 = data[:4] == b"\xca\xfe\xba\xbf"
        slices = []
        for n in range(struct.unpack_from(">I", data, 4)[0]):
            offset = 8 + n * (32 if fat64 else 20)
            start, size = struct.unpack_from(
                ">QQ" if fat64 else ">II", data, offset + 8
            )
            slices.append((start, size))
    result = {}
    for start, size in slices:
        thin = data[start : start + size]
        assert thin[:4] == b"\xcf\xfa\xed\xfe"
        cpu, sub = struct.unpack_from("<II", thin, 4)
        offset = 32
        found = False
        for _ in range(struct.unpack_from("<I", thin, 16)[0]):
            cmd, length = struct.unpack_from("<II", thin, offset)
            if cmd == 0x19:
                for n in range(struct.unpack_from("<I", thin, offset + 64)[0]):
                    section = offset + 72 + n * 80
                    if (
                        thin[section : section + 16].rstrip(b"\0") == b"__text"
                        and thin[section + 16 : section + 32].rstrip(b"\0") == b"__TEXT"
                    ):
                        count = struct.unpack_from("<Q", thin, section + 40)[0]
                        position = struct.unpack_from("<I", thin, section + 48)[0]
                        result[str(cpu) + ":" + str(sub)] = hashlib.sha256(
                            thin[position : position + count]
                        ).hexdigest()
                        found = True
            offset += length
        assert found
    return result


def execute(args):
    output = Path(args.output).resolve()
    output.mkdir(parents=True, exist_ok=False)
    build_path = Path(args.build_report).resolve()
    build = json.loads(build_path.read_text())
    consumer = Path(build["workspace"]) / COMPONENT
    upgrade = bool(args.old_build_report)
    old_build_path = Path(args.old_build_report).resolve() if upgrade else None
    old_build = json.loads(old_build_path.read_text()) if upgrade else None
    if upgrade:
        assert old_build["status"] == "PASSED" and old_build["applicationId"] == APP_ID
        for name in ["native-security", "security"]:
            assert old_build["installed"][name]["version"] == "0.1.0-next.0"
            assert build["installed"][name]["version"] == args.native_version
            for candidate in [old_build, build]:
                archive = candidate["tarballs"]["foundation-" + name]
                assert sha(archive["path"]) == archive["sha256"]
        build["products"]["legacyAndroid"] = old_build["products"]["finalAndroid"]
        build["products"]["legacyIos"] = old_build["products"]["finalIos"]
    probe = (
        Path(args.probe_source).resolve()
        if args.probe_source
        else Path(__file__).with_name("security-probe.js")
    )
    report = {
        "startedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "platform": args.platform,
        "applicationId": APP_ID,
        "sourceHashes": {str(p): sha(p) for p in [Path(__file__).resolve(), probe]},
        "buildReport": {"path": str(build_path), "sha256": sha(build_path)},
        "commands": [],
        "stages": [],
        "cleanup": {},
    }
    if upgrade:
        report["oldPublishedBuild"] = {
            "path": str(old_build_path),
            "sha256": sha(old_build_path),
            "scope": "Actual installed published candidate .0 final products, not original-source controls",
        }
    observer = Path(__file__).with_name("security-upgrade-observer.js")
    if upgrade:
        report["sourceHashes"][str(observer)] = sha(observer)
    records = []
    server = None
    bundle_server = None
    metro = None
    emulator = None
    handles = []
    authorized = False
    started = False
    fixture_path = None
    preference_backup = None
    preference_existed = False
    reverse = []
    phase = "starting"
    bundle_by_phase = {}
    session = "security-" + args.platform + "-" + str(time.time_ns())
    report["session"] = session
    lock = threading.RLock()

    def save():
        with lock:
            (output / "runtime-report.json").write_text(
                json.dumps(report, indent=2) + "\n"
            )
            (output / "records.json").write_text(json.dumps(records, indent=2) + "\n")

    def command(argv, check=True, timeout=60, binary=False, cwd=None):
        p = subprocess.run(
            list(map(str, argv)), cwd=cwd, capture_output=True, timeout=timeout
        )
        row = {
            "argv": list(map(str, argv)),
            "cwd": str(cwd),
            "exitCode": p.returncode,
            "stdout": None if binary else p.stdout.decode(errors="replace"),
            "stderr": p.stderr.decode(errors="replace"),
        }
        report["commands"].append(row)
        save()
        if check and p.returncode:
            raise RuntimeError(str(row))
        return p.stdout if binary else p.stdout.decode(errors="replace").strip()

    def adb(*argv, **kwargs):
        return command([SDK / "platform-tools/adb", "-s", args.device, *argv], **kwargs)

    def sim(*argv, **kwargs):
        return command(["xcrun", "simctl", *argv], **kwargs)

    def owned_shell(script, **kwargs):
        return adb("shell", "run-as", APP_ID, "sh", "-c", shlex.quote(script), **kwargs)

    def wait(predicate, label, timeout=90):
        until = time.monotonic() + timeout
        while time.monotonic() < until:
            failures = [
                r for r in records if r["phase"] == phase and r["kind"] == "probe-error"
            ]
            if failures:
                raise RuntimeError(str(failures))
            value = predicate()
            if value:
                return value
            time.sleep(0.1)
        raise TimeoutError(label)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_GET(self):
            if (
                self.path.startswith("/index.bundle")
                and upgrade
                and args.platform == "android"
            ):
                bundle = bundle_by_phase.get(phase)
                if not bundle:
                    self.send_error(503)
                    return
                payload = bundle.read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", "application/javascript")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
                with lock:
                    report.setdefault("staticServedBundles", []).append(
                        {
                            "phase": phase,
                            "url": self.path,
                            "bytes": len(payload),
                            "sha256": hashlib.sha256(payload).hexdigest(),
                        }
                    )
                    save()
                return
            self.send_response(200)
            self.end_headers()
            self.wfile.write(
                b"packager-status:running" if self.path.startswith("/status") else b"OK"
            )

        def do_POST(self):
            record = json.loads(
                self.rfile.read(int(self.headers.get("Content-Length", "0")))
            )
            if self.path != "/records" or record.get("session") != session:
                self.send_error(403)
                return
            records.append(record)
            save()
            self.send_response(204)
            self.end_headers()

    try:
        # Validate *both* products and installed-package input before any adb mutation.
        assert build["status"] == "PASSED" and build["applicationId"] == APP_ID
        if args.platform == "android":
            assert args.device == "emulator-5580" and args.avd == AVD
            certificates = []
            for key in ["legacyAndroid", "finalAndroid"]:
                product = build["products"][key]
                p = Path(product["path"])
                assert sha(p) == product["sha256"]
                badging = command(
                    [SDK / "build-tools/35.0.0/aapt", "dump", "badging", p]
                )
                found = re.search(r"^package: name='([^']+)'", badging, re.M)
                assert found and found.group(1) == APP_ID
                cert = command(
                    [SDK / "build-tools/35.0.0/apksigner", "verify", "--print-certs", p]
                )
                match = re.search(
                    r"Signer #1 certificate SHA-256 digest: ([0-9a-f]+)", cert
                )
                assert match
                certificates.append(match.group(1))
            assert len(set(certificates)) == 1
            report["sameAndroidSigningCertificateSha256"] = certificates[0]
        else:
            assert args.device == SIM
            for key in ["legacyIos", "finalIos"]:
                product = build["products"][key]
                app = Path(product["path"])
                assert (
                    plistlib.loads((app / "Info.plist").read_bytes())[
                        "CFBundleIdentifier"
                    ]
                    == APP_ID
                )
                for rel, expected in product["files"].items():
                    assert sha(app / rel) == expected, (key, rel)
        if args.platform == "ios":
            assert (
                build["products"]["legacyIos"]["signingInspection"]["entitlements"]
                == build["products"]["finalIos"]["signingInspection"]["entitlements"]
            )
            report["sameIosSigningEntitlements"] = build["products"]["finalIos"][
                "signingInspection"
            ]["entitlements"]
        # Public verification fixture: private signing key stays in this subprocess.
        payload_expression = (
            "('security'+String.fromCharCode(0)+'payload')"
            if args.diagnostic_only or upgrade
            else "'security-real-os-p256'"
        )
        fixture_script = (
            "const c=require('crypto');const k=c.generateKeyPairSync('ec',{namedCurve:'prime256v1'});const payload="
            + payload_expression
            + (
                ";const sign=v=>c.sign('sha256',Buffer.from(v),k.privateKey).toString('base64'),"
                "hash=v=>c.createHash('sha256').update(v).digest('hex');const cases=[['ascii','abc'],['unicode','中文🔐'],['nul',"
                "'a'+String.fromCharCode(0)+'b'],['composed','legacy 🔐 中文'+String.fromCharCode(0)+'record']].map(([name,"
                'value])=>({name,value,byteLength:Buffer.byteLength(value),hashes:{full:hash(value),'
                "prefix:hash(value.split(String.fromCharCode(0))[0]),space:hash(value.replaceAll(String.fromCharCode(0),' "
                "'))}}));process.stdout.write(JSON.stringify({payload,publicKey:k.publicKey.export({type:'spki',"
                "format:'der'}).toString('base64'),signature:sign(payload),"
                'prefixSignature:sign(payload.split(String.fromCharCode(0))[0]),'
                "spaceSignature:sign(payload.replaceAll(String.fromCharCode(0),' ')),diagnosticCases:cases,sha256:hash('abc'),"
                "payloadSha256:hash(payload),prefixHash:hash('a'),size:3}));"
            )
        )
        if upgrade and args.native_version == "0.1.0-next.2":
            fixture_script = fixture_script.replace(
                "const payload=('security'+",
                "const payload=(String.fromCharCode(0xfeff)+'security'+",
            )
        fixture = json.loads(command(["node", "-e", fixture_script], cwd=consumer))
        namespace = "security-" + str(time.time_ns())
        directory = namespace
        fixture.update(
            {
                "handle": directory + "/fixture.txt",
                "symlinkHandle": directory + "/link",
                "directoryHandle": directory,
            }
        )
        report["testNamespace"] = namespace
        report["fixture"] = fixture
        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        port = server.server_address[1]
        threading.Thread(target=server.serve_forever, daemon=True).start()
        report["collectorPort"] = port
        config = {
            "platform": args.platform,
            "componentName": COMPONENT,
            "endpoint": "http://localhost:" + str(port),
            "session": session,
            "namespace": namespace,
            "scope": hashlib.sha256((session + "main").encode()).hexdigest(),
            "otherScope": hashlib.sha256((session + "other").encode()).hexdigest(),
            "missingScope": hashlib.sha256((session + "missing").encode()).hexdigest(),
            "fixture": fixture,
        }
        if upgrade:
            config.update(
                {
                    "legacyValue": "legacy 🔐 中文 compatibility",
                    "legacyPayload": "legacy-state compatibility payload",
                    "legacyNulKey": "old-nul-prefix",
                    "legacyNulStoredPrefix": "old",
                    "newReadPrefix": "new 🔑 données",
                }
            )
        copied_observer = consumer / ("security-observer-" + args.platform + ".js")
        if upgrade:
            shutil.copyfile(observer, copied_observer)
            report["copiedObserverSha256"] = sha(copied_observer)
        copied_probe = consumer / ("security-probe-" + args.platform + ".js")
        entry_name = "security-probe-entry-" + args.platform + ".js"
        shutil.copyfile(probe, copied_probe)
        report["copiedProbeSha256"] = sha(copied_probe)
        assert report["copiedProbeSha256"] == sha(probe)

        def write_entry(value):
            source = (
                "globalThis.__FOUNDATION_SECURITY_PROBE__=" + json.dumps(value) + ";\n"
            )
            if upgrade:
                # Keep the Metro dependency graph identical across stages; only
                # the explicit runtime configuration changes, not require edges.
                source += (
                    'if (["legacy-write","downgrade-read"].includes(globalThis.__FOUNDATION_SECURITY_PROBE__.phase)) require("./security-observer-'
                    + args.platform
                    + '"); else require("./security-probe-'
                    + args.platform
                    + '");\n'
                )
            else:
                source += 'require("./security-probe-' + args.platform + '");\n'
            (consumer / entry_name).write_text(source)

        # Seed the watched entry before Metro builds its initial filesystem map.
        initial_config = {**config, "phase": "legacy-write"}
        write_entry(initial_config)
        if args.platform == "android":
            with socket.socket() as s:
                assert (
                    s.connect_ex(("127.0.0.1", args.metro_port)) != 0
                ), "Metro port in use"
            if adb("get-state", check=False) != "device":
                handle = (output / "emulator.log").open("w")
                handles.append(handle)
                emulator = subprocess.Popen(
                    [
                        str(SDK / "emulator/emulator"),
                        "-avd",
                        AVD,
                        "-port",
                        "5580",
                        "-no-window",
                        "-no-audio",
                        "-no-snapshot-save",
                    ],
                    stdout=handle,
                    stderr=subprocess.STDOUT,
                )
                started = True
                wait(
                    lambda: adb("shell", "getprop", "sys.boot_completed", check=False)
                    == "1",
                    "owned emulator boot",
                    120,
                )
            assert adb("emu", "avd", "name").splitlines()[0] == AVD
            authorized = True
            if upgrade:
                bundle_server = ThreadingHTTPServer(
                    ("127.0.0.1", args.metro_port), Handler
                )
                threading.Thread(
                    target=bundle_server.serve_forever, daemon=True
                ).start()
                report["androidBundleTransport"] = (
                    "Normal Metro CLI per-stage bundles served immutably by a loopback HTTP server; no live Metro/fast refresh"
                )
            else:
                config_file = consumer / "metro.security-probe.cjs"
                config_file.write_text(
                    (
                        "const fs=require('fs'),crypto=require('crypto');const config=require('./metro.config.cjs'),rows=[],out=OUTPUT;\n"
                        '    config.server={...config.server,enhanceMiddleware:middleware=>(req,res,'
                        "next)=>{if(req.url.startsWith('/index.bundle')||req.url.startsWith('/index.map'))req.url=req.url.replace('/ind"
                        "ex.','/security-probe-entry-android.');if(req.url.includes('.bundle')){const chunks=[],"
                        'write=res.write.bind(res),end=res.end.bind(res);res.write=(b,...rest)=>{if(b)chunks.push(Buffer.from(b));'
                        'return write(b,...rest)};res.end=(b,...rest)=>{if(b)chunks.push(Buffer.from(b));const '
                        "bytes=Buffer.concat(chunks),hash=crypto.createHash('sha256').update(bytes).digest('hex');"
                        "fs.writeFileSync(out+'/served-'+hash+'.bundle',bytes);rows.push({url:req.url,status:res.statusCode,"
                        "bytes:bytes.length,sha256:hash});fs.writeFileSync(out+'/metro-responses.json',JSON.stringify(rows,null,2));"
                        'return end(b,...rest)}}return middleware(req,res,next)}};module.exports=config;\n'
                        '    '
                    ).replace(
                        "OUTPUT", json.dumps(str(output))
                    )
                )
                report["metroConfigSha256"] = sha(config_file)
                handle = (output / "metro.log").open("w")
                handles.append(handle)
                metro = subprocess.Popen(
                    [
                        "node",
                        "node_modules/react-native/cli.js",
                        "start",
                        "--config",
                        str(config_file),
                        "--port",
                        str(args.metro_port),
                    ],
                    cwd=consumer,
                    stdout=handle,
                    stderr=subprocess.STDOUT,
                )

                def metro_ready():
                    if metro.poll() is not None:
                        raise RuntimeError("Metro exited")
                    try:
                        return (
                            urllib.request.urlopen(
                                "http://127.0.0.1:" + str(args.metro_port) + "/status",
                                timeout=1,
                            ).status
                            == 200
                        )
                    except OSError:
                        return False

                wait(metro_ready, "Metro startup", 60)
            for p in [port, args.metro_port]:
                adb("reverse", "tcp:" + str(p), "tcp:" + str(p))
                reverse.append(p)
        else:
            devices = json.loads(sim("list", "devices", "-j"))
            found = [
                d
                for group in devices["devices"].values()
                for d in group
                if d["udid"] == SIM
            ]
            assert len(found) == 1 and found[0]["name"].startswith(
                "FoundationSceneConsumer_26_5_"
            )
            authorized = True
            if found[0]["state"] == "Shutdown":
                sim("boot", SIM)
                started = True
                sim("bootstatus", SIM, "-b", timeout=120)
        previous = {}
        phases = (
            [("legacy-write", "legacy")]
            if args.diagnostic_only
            else [
                ("legacy-write", "legacy"),
                ("final-read", "final"),
                ("legacy-verify", "legacy"),
            ]
        )
        if upgrade:
            phases = [
                ("legacy-write", "legacy"),
                ("final-read", "final"),
                ("downgrade-read", "legacy"),
                ("legacy-verify", "final"),
            ]
        for phase, product_key in phases:
            # Stop the old JS realm before changing a watched Metro entry.
            if args.platform == "android":
                adb("shell", "am", "force-stop", APP_ID, check=False)
            config["phase"] = phase
            config.update(previous)
            entry = consumer / entry_name
            write_entry(config)
            stage = {
                "phase": phase,
                "testEntrySha256": sha(entry),
                "nativeProduct": product_key,
                "probeSha256": sha(
                    copied_observer
                    if upgrade and phase in ["legacy-write", "downgrade-read"]
                    else copied_probe
                ),
                "publishedNativeVersion": (
                    ("0.1.0-next.0" if product_key == "legacy" else args.native_version)
                    if upgrade
                    else None
                ),
            }
            report["stages"].append(stage)
            save()
            if args.platform == "android":
                if upgrade:
                    bundle = output / (phase + ".android.bundle")
                    source_map = output / (phase + ".android.map")
                    command(
                        [
                            "node",
                            "node_modules/react-native/cli.js",
                            "bundle",
                            "--platform",
                            "android",
                            "--dev",
                            "true",
                            "--entry-file",
                            entry.name,
                            "--bundle-output",
                            bundle,
                            "--sourcemap-output",
                            source_map,
                        ],
                        cwd=consumer,
                        timeout=180,
                    )
                    bundle_by_phase[phase] = bundle
                    stage["bundleSha256"] = sha(bundle)
                    stage["mapSha256"] = sha(source_map)
                # Build/HTTP preflight is explicitly not a device execution result.
                preflight_url = (
                    "http://127.0.0.1:"
                    + str(args.metro_port)
                    + "/index.bundle?platform=android&dev=true&minify=false&lazy=false&runModule=true"
                )
                with urllib.request.urlopen(preflight_url, timeout=120) as response:
                    assert response.status == 200
                    payload = response.read()
                    assert session.encode() in payload
                    if upgrade:
                        assert (
                            hashlib.sha256(payload).hexdigest() == stage["bundleSha256"]
                        )
                stage["metroPreflight"] = {
                    "status": 200,
                    "bytes": len(payload),
                    "sha256": hashlib.sha256(payload).hexdigest(),
                    "scope": "Host bundler HTTP only; native execution proven separately by actual device POST records",
                }
                save()
                adb("shell", "am", "force-stop", APP_ID, check=False)
                adb("install", "-r", build["products"][product_key + "Android"]["path"])
                if preference_backup is None:
                    pref = "shared_prefs/" + APP_ID + "_preferences.xml"
                    preference_backup = pref + "." + session + ".backup"
                    preference_existed = (
                        owned_shell("if [ -e " + pref + " ]; then echo yes; fi")
                        == "yes"
                    )
                    if preference_existed:
                        owned_shell(
                            "test ! -e "
                            + shlex.quote(preference_backup)
                            + " && mv "
                            + pref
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
                        + pref
                    )
                if fixture_path is None:
                    fixture_path = "files/foundation/" + directory
                    owned_shell(
                        "test ! -e "
                        + shlex.quote(fixture_path)
                        + " && mkdir -p "
                        + shlex.quote(fixture_path)
                        + " && printf abc > "
                        + shlex.quote(fixture_path + "/fixture.txt")
                        + " && ln -s fixture.txt "
                        + shlex.quote(fixture_path + "/link")
                    )
                stage["fixtureOsHash"] = owned_shell(
                    "sha256sum " + shlex.quote(fixture_path + "/fixture.txt")
                )
                adb("shell", "am", "start", "-n", APP_ID + "/.MainActivity")
            else:
                bundle = output / (phase + ".jsbundle")
                source_map = output / (phase + ".map")
                command(
                    [
                        "node",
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
                        source_map,
                    ],
                    cwd=consumer,
                    timeout=180,
                )
                stage["bundleSha256"] = sha(bundle)
                stage["mapSha256"] = sha(source_map)
                original = Path(build["products"][product_key + "Ios"]["path"])
                with tempfile.TemporaryDirectory(
                    prefix="foundation-security-ios-probe-"
                ) as temp:
                    app = Path(temp) / "SecurityConsumer.app"
                    shutil.copytree(original, app, symlinks=True)
                    shutil.copyfile(bundle, app / "main.jsbundle")
                    stage["preProbeNativeSha256"] = sha(app / COMPONENT)
                    stage["nativeTextHashesBefore"] = native_text_hashes(
                        app / COMPONENT
                    )
                    # The source app is an actual Xcode-linked Simulator build with embedded
                    # XML+DER identity. Outer re-signing must keep its empty dictionary.
                    entitlements = Path(temp) / "outer-empty.plist"
                    entitlements.write_bytes(plistlib.dumps({}))
                    command(
                        [
                            "codesign",
                            "--force",
                            "--sign",
                            "-",
                            "--entitlements",
                            entitlements,
                            "--timestamp=none",
                            "--generate-entitlement-der",
                            app,
                        ]
                    )
                    actual = json.loads(
                        command(
                            [
                                "node",
                                "--input-type=module",
                                "-e",
                                "import {inspectSignedIOSApp} from "
                                + json.dumps(
                                    str(
                                        ROOT
                                        / "packages/tooling/ios-candidate-key-signing-gate.mjs"
                                    )
                                )
                                + ";console.log(JSON.stringify(inspectSignedIOSApp(process.argv[1])));",
                                app,
                            ]
                        )
                    )
                    assert (
                        actual["entitlements"]
                        == build["products"][product_key + "Ios"]["signingInspection"][
                            "entitlements"
                        ]
                    )
                    assert (
                        actual["entitlementsSource"] == "simulator-embedded-der-and-xml"
                    )
                    stage["signingInspection"] = actual
                    stage["signedNativeSha256"] = sha(app / COMPONENT)
                    stage["nativeTextHashesAfter"] = native_text_hashes(app / COMPONENT)
                    assert (
                        stage["nativeTextHashesAfter"]
                        == stage["nativeTextHashesBefore"]
                    )
                    archive = output / (phase + "-signed-probe.app.tgz")
                    with tarfile.open(archive, "w:gz") as t:
                        t.add(app, arcname=app.name)
                    stage["signedAppArchiveSha256"] = sha(archive)
                    sim("terminate", SIM, APP_ID, check=False)
                    sim("install", SIM, app)
                container = Path(sim("get_app_container", SIM, APP_ID, "data"))
                stage["dataContainer"] = str(container)
                if fixture_path is not None:
                    current_fixture = (
                        container / "Library/Application Support/foundation" / directory
                    )
                    assert (
                        current_fixture.is_dir()
                        and (current_fixture / "fixture.txt").read_bytes() == b"abc"
                        and (current_fixture / "link").is_symlink()
                    ), "Installer did not preserve the owned fixture in the current same-app container"
                    if Path(fixture_path) != current_fixture:
                        stage["containerRelocation"] = {
                            "previousFixture": str(fixture_path),
                            "currentFixture": str(current_fixture),
                            "fixtureBytesAndSymlinkPreserved": True,
                            "scope": "simctl install may relocate the same-app data container; no clear or recreation performed",
                        }
                    fixture_path = current_fixture
                if fixture_path is None:
                    fixture_path = (
                        container / "Library/Application Support/foundation" / directory
                    )
                    assert not fixture_path.exists()
                    fixture_path.mkdir(parents=True)
                    (fixture_path / "fixture.txt").write_bytes(b"abc")
                    (fixture_path / "link").symlink_to("fixture.txt")
                stage["fixtureOsHash"] = sha(fixture_path / "fixture.txt")
                sim("launch", SIM, APP_ID)
            complete = wait(
                lambda: next(
                    (
                        r
                        for r in records
                        if r["phase"] == phase and r["kind"] == "complete"
                    ),
                    None,
                ),
                "actual " + phase + " native Security completion",
                120,
            )
            assert (
                next(
                    r for r in records if r["phase"] == phase and r["kind"] == "started"
                )["value"]["hermes"]
                is True
            )
            stage["result"] = complete
            if upgrade and args.platform == "android":
                stage["testCredentialCipherHashes"] = {}
                for key in ["compat", "old-nul-prefix"]:
                    filename = (
                        hashlib.sha256((namespace + "\0" + key).encode()).hexdigest()
                        + ".enc"
                    )
                    result = owned_shell(
                        "if [ -f no_backup/foundation-secure/"
                        + filename
                        + " ]; then sha256sum no_backup/foundation-secure/"
                        + filename
                        + "; else echo absent; fi"
                    )
                    stage["testCredentialCipherHashes"][key] = result.split()[0]
                if phase == "downgrade-read":
                    previous_cipher = next(
                        r for r in report["stages"] if r["phase"] == "final-read"
                    )["testCredentialCipherHashes"]
                    assert (
                        stage["testCredentialCipherHashes"] == previous_cipher
                    ), "Readonly published0 downgrade modified protected ciphertext"
                    stage["readonlyDowngradeCipherUnchanged"] = True
                if phase == "final-read":
                    original_cipher = report["stages"][0]["testCredentialCipherHashes"][
                        "old-nul-prefix"
                    ]
                    assert (
                        stage["testCredentialCipherHashes"]["old-nul-prefix"]
                        == original_cipher
                    ), "Original truncated credential was rewritten"
            save()
            if phase == "legacy-write" and not args.diagnostic_only:
                previous["legacyTag"] = complete["value"]["legacyTag"]
            if phase == "final-read":
                previous["newTag"] = complete["value"]["newTag"]
            screenshot = output / (phase + ".png")
            if args.platform == "android":
                screenshot.write_bytes(adb("exec-out", "screencap", "-p", binary=True))
                remote = "/sdcard/" + session + ".xml"
                adb("shell", "uiautomator", "dump", remote)
                (output / (phase + "-uiautomator.xml")).write_text(
                    adb("shell", "cat", remote)
                )
                adb("shell", "rm", remote)
                (output / (phase + "-activity.txt")).write_text(
                    adb("shell", "dumpsys", "activity", "top")
                )
            else:
                sim("io", SIM, "screenshot", screenshot)
            stage["screenshotSha256"] = sha(screenshot)
            save()
        report["status"] = "PASSED"
        report["scope"] = (
            "Legacy raw string transport diagnostic only; no new-library acceptance"
            if args.diagnostic_only
            else "Three actual RN/Hermes launches across old-native -> installed-final-native -> old-native, same app identity/install data and OS secure keys; JS test bundles differ, no native-only upgrade illusion."
        )
        if upgrade:
            report["scope"] = (
                "Four actual RN/Hermes launches: published native0 known NUL defect and non-NUL legacy seed -> "
                + args.native_version
                + " strict SDK+encoded transport -> published0 readonly known-defect downgrade -> "
                + args.native_version
                + " full-byte restore. Same appID, persistent OS secure keys/data; raw legacy methods remain NUL-unsafe. JS-only probes are separately hashed."
            )
    finally:
        errors = []
        if authorized:
            try:
                if args.platform == "android":
                    adb("shell", "am", "force-stop", APP_ID, check=False)
                    pid = adb("shell", "pidof", APP_ID, check=False)
                    pid_status = report["commands"][-1]["exitCode"]
                    report["cleanup"]["consumerRemainingPids"] = (
                        pid.split() if pid_status in [0, 1] else None
                    )
                    report["cleanup"]["pidObservationExitCode"] = pid_status
                    if pid_status not in [0, 1]:
                        errors.append("Consumer pid observation unavailable")
                    if fixture_path:
                        owned_shell("rm -rf " + shlex.quote(fixture_path), check=False)
                    if upgrade:
                        filename = (
                            hashlib.sha256(
                                (report["testNamespace"] + "\0old-nul-prefix").encode()
                            ).hexdigest()
                            + ".enc"
                        )
                        owned_shell(
                            "rm -f no_backup/foundation-secure/" + filename, check=False
                        )
                    if preference_backup:
                        owned_shell(
                            "rm -f "
                            + shlex.quote(pref)
                            + "; "
                            + (
                                "mv "
                                + shlex.quote(preference_backup)
                                + " "
                                + shlex.quote(pref)
                                if preference_existed
                                else "true"
                            ),
                            check=False,
                        )
                    for p in reverse:
                        adb("reverse", "--remove", "tcp:" + str(p), check=False)
                    report["cleanup"]["remainingReverse"] = adb(
                        "reverse", "--list", check=False
                    )
                    if started:
                        adb("emu", "kill", check=False)
                else:
                    sim("terminate", SIM, APP_ID, check=False)
                    if (
                        fixture_path
                        and Path(fixture_path).name == report["testNamespace"]
                        and Path(fixture_path).exists()
                    ):
                        shutil.rmtree(fixture_path)
                    if started:
                        sim("shutdown", SIM, check=False)
                    current = json.loads(sim("list", "devices", "-j"))
                    report["cleanup"]["deviceState"] = [
                        d["state"]
                        for group in current["devices"].values()
                        for d in group
                        if d["udid"] == SIM
                    ]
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
        if bundle_server:
            bundle_server.shutdown()
            bundle_server.server_close()
        if server:
            server.shutdown()
            server.server_close()
        for h in handles:
            h.close()
        report["cleanup"].update(
            {
                "errors": errors,
                "metroStopped": metro is None or metro.poll() is not None,
                "staticBundleServerClosed": bundle_server is None
                or bundle_server.fileno() == -1,
                "startedDevice": started,
                "deviceDataErased": False,
                "keysReset": False,
            }
        )
        report["finishedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        save()


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--platform", choices=["android", "ios"], required=True)
    p.add_argument("--build-report", required=True)
    p.add_argument("--output", required=True)
    p.add_argument("--device", required=True)
    p.add_argument("--avd", default=AVD)
    p.add_argument("--metro-port", type=int, default=8097)
    p.add_argument("--probe-source")
    p.add_argument("--diagnostic-only", action="store_true")
    p.add_argument("--old-build-report")
    p.add_argument("--native-version", default="0.1.0-next.1")
    execute(p.parse_args())
