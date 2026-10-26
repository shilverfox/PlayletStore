#!/usr/bin/env python3
"""Original generated Release Hermes apps; simulator-only signing, real XCTest buttons."""
import argparse, datetime, hashlib, importlib.util, json, os, pathlib, plistlib, shutil, socket, subprocess, tempfile, threading, time, urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = pathlib.Path(__file__).resolve().parents[2]
NODE = pathlib.Path(
    "/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
)
SIM = "D1245761-6D7F-4434-A709-2C3F85FF6E9F"


def sha(p):
    return hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()


def main(a):
    out = pathlib.Path(a.output).resolve()
    out.mkdir(parents=True, exist_ok=False)
    receipt = pathlib.Path(a.native_report).resolve()
    native = json.loads(receipt.read_text())
    assert native["status"] == "PASSED_NATIVE_BUILDS_NO_OS_RUN"
    work = pathlib.Path(tempfile.mkdtemp(prefix="foundation-federation-ios-runtime-"))
    env = dict(
        os.environ, PATH=str(NODE.parent) + os.pathsep + os.environ.get("PATH", "")
    )
    [
        env.pop(k, None)
        for k in [
            "FOUNDATION_MODULE",
            "FOUNDATION_HOST_ENTRY",
            "FOUNDATION_FEDERATION_REMOTE",
        ]
    ]
    sources = [
        pathlib.Path(__file__).resolve(),
        ROOT / "tools/runtime-acceptance/federation-native-ios-ui.swift",
        ROOT / "tools/runtime-acceptance/create-federation-ios-ui-runner.rb",
        ROOT / "tools/runtime-acceptance/security-runtime.py",
    ]
    report = {
        "status": "RUNNING",
        "startedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "scope": "Original generated Federation iOS Release/Hermes app, unchanged original JS entry and bytes. Real native Connectivity plus original remote/Core identity UI, first/cold for two identities. Simulator-only adhoc signature changes are recorded; no OS permission/production release admission claim.",
        "receipt": {"path": str(receipt), "sha256": sha(receipt)},
        "executedSources": [
            {"path": str(p), "sha256": sha(p), "utf8Source": p.read_text()}
            for p in sources
        ],
        "commands": [],
        "products": {},
        "stages": [],
        "requests": [],
        "cleanup": {},
        "temporaryWorkspace": str(work),
    }
    helper = importlib.util.spec_from_file_location("fed_sign_text", sources[3])
    m = importlib.util.module_from_spec(helper)
    helper.loader.exec_module(m)
    texts = m.native_text_hashes
    owned = started = False
    server = stream = None
    handles = []
    identity = None

    def save():
        (out / "runtime-report.json").write_text(json.dumps(report, indent=2) + "\n")

    def command(args, label=None, cwd=None, check=True, timeout=180):
        r = subprocess.run(
            [str(x) for x in args],
            cwd=cwd,
            env=env,
            capture_output=True,
            timeout=timeout,
        )
        row = {
            "args": [str(x) for x in args],
            "cwd": str(cwd),
            "exitCode": r.returncode,
        }
        if label:
            (out / (label + ".log")).write_bytes(r.stdout + r.stderr)
            row.update(log=label + ".log", sha256=sha(out / (label + ".log")))
        else:
            row["stdout"] = (r.stdout + r.stderr).decode(errors="replace")
        report["commands"].append(row)
        save()
        if check and r.returncode:
            raise RuntimeError(
                str(row) + (r.stdout + r.stderr).decode(errors="replace")[-2000:]
            )
        return r.stdout

    def sim(*parts, **kw):
        return command(["xcrun", "simctl", *parts], **kw)

    class Static(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_GET(self):
            file = (
                staticroot
                / urllib.parse.unquote(
                    urllib.parse.urlparse(self.path).path.lstrip("/")
                )
            ).resolve()
            if not file.is_relative_to(staticroot) or not file.is_file():
                self.send_error(404)
                return
            data = file.read_bytes()
            report["requests"].append(
                {
                    "ordinal": len(report["requests"]) + 1,
                    "at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                    "consumer": name,
                    "stage": phase,
                    "path": self.path,
                    "status": 200,
                    "source": str(file),
                    "bytes": len(data),
                    "sha256": hashlib.sha256(data).hexdigest(),
                }
            )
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
        with socket.socket() as sock:
            assert sock.connect_ex(("127.0.0.1", 9100)) != 0
        inventory = json.loads(sim("list", "devices", "-j"))
        devices = [
            d for g in inventory["devices"].values() for d in g if d["udid"] == SIM
        ]
        assert (
            len(devices) == 1
            and devices[0]["name"] == "FoundationAppInfoUpgrade-iOS26-20261025"
            and devices[0]["isAvailable"]
        )
        assert devices[0]["state"] == "Shutdown"
        owned = True
        report["ownedDevice"] = devices[0]
        runner = work / "runner"
        rubyenv = dict(env, GEM_HOME="/opt/homebrew/Cellar/cocoapods/1.17.0/libexec")
        r = subprocess.run(
            ["/opt/homebrew/opt/ruby/bin/ruby", str(sources[2]), str(runner)],
            env=rubyenv,
            capture_output=True,
        )
        (out / "runner-generation.log").write_bytes(r.stdout + r.stderr)
        assert r.returncode == 0
        command(
            [
                "xcodebuild",
                "-project",
                runner / "FederationUI.xcodeproj",
                "-scheme",
                "FederationUI",
                "-sdk",
                "iphonesimulator",
                "-destination",
                "generic/platform=iOS Simulator",
                "-derivedDataPath",
                work / "derived",
                "CODE_SIGNING_ALLOWED=YES",
                "CODE_SIGN_IDENTITY=-",
                "build-for-testing",
            ],
            "runner-build",
            timeout=300,
        )
        xcts = list((work / "derived/Build/Products").glob("*.xctestrun"))
        assert len(xcts) == 1
        assert sha(runner / "FederationUI.swift") == sha(sources[1])
        sim("boot", SIM)
        started = True
        sim("bootstatus", SIM, "-b", timeout=180)
        for c in native["consumers"]:
            name = c["name"]
            identity = c["applicationId"]
            app = pathlib.Path(c["app"])
            archive = pathlib.Path(c["ios"]["archive"])
            assert sha(archive) == c["ios"]["sha256"]
            target = work / name
            target.mkdir()
            command(["tar", "-xzf", archive, "-C", target], name + "-extract")
            bundle = target / (name + ".app")
            info = plistlib.loads((bundle / "Info.plist").read_bytes())
            assert info["CFBundleIdentifier"] == identity and info[
                "CFBundleSupportedPlatforms"
            ] == ["iPhoneSimulator"]
            assert (
                sha(bundle / name) == c["ios"]["executableSHA256"]
                and sha(bundle / "main.jsbundle") == c["ios"]["bundleSHA256"]
            )
            original = {
                str(p.relative_to(bundle)): sha(p)
                for p in bundle.rglob("*")
                if p.is_file()
            }
            machos = {}
            for rel in original:
                p = bundle / rel
                if p.read_bytes()[:4] in [
                    b"\xcf\xfa\xed\xfe",
                    b"\xca\xfe\xba\xbe",
                    b"\xca\xfe\xba\xbf",
                ]:
                    machos[rel] = texts(p)
            command(
                [
                    "codesign",
                    "--force",
                    "--deep",
                    "--sign",
                    "-",
                    "--timestamp=none",
                    bundle,
                ],
                name + "-sim-sign",
            )
            command(
                ["codesign", "--verify", "--deep", "--strict", bundle],
                name + "-signature-verify",
            )
            after = {
                str(p.relative_to(bundle)): sha(p)
                for p in bundle.rglob("*")
                if p.is_file()
            }
            changed = [k for k, v in original.items() if after.get(k) != v]
            added = [k for k in after if k not in original]
            assert all(
                k in machos or "/_CodeSignature/" in "/" + k for k in changed + added
            ), (changed, added)
            for rel, digests in machos.items():
                assert texts(bundle / rel) == digests
            assert (
                sha(bundle / "main.jsbundle") == c["ios"]["bundleSHA256"]
                and sha(bundle / "Info.plist") == original["Info.plist"]
            )
            report["products"][name] = {
                "applicationId": identity,
                "archive": str(archive),
                "archiveSHA256": sha(archive),
                "originalMemberHashes": original,
                "signedMemberHashes": after,
                "signatureChangedFiles": changed,
                "signatureAddedFiles": added,
                "nativeTextHashes": machos,
                "nativeTextUnchanged": True,
                "originalMainJSBundleSHA256": c["ios"]["bundleSHA256"],
                "mainJSUnchanged": True,
            }
            save()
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
            command(
                [NODE, "federation/bundle-remote.mjs", "ios"],
                name + "-remote-build",
                cwd=app,
                timeout=300,
            )
            staticroot = (app / "dist/federation").resolve()
            declaration = json.loads((app / "federation/modules.json").read_text())
            remote = staticroot / "ios" / declaration["remote"]["name"]
            assert (remote / "mf-manifest.json").is_file()
            remoteout = out / (name + "-remote-products")
            shutil.copytree(remote, remoteout)
            report["products"][name]["remoteProducts"] = [
                {
                    "path": str(p.relative_to(remoteout)),
                    "sha256": sha(p),
                    "bytes": p.stat().st_size,
                }
                for p in remoteout.rglob("*")
                if p.is_file()
            ]
            server = ThreadingHTTPServer(("127.0.0.1", 9100), Static)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            sim("install", SIM, bundle, label=name + "-install")
            h = (out / (name + "-native-console.log")).open("wb")
            handles.append(h)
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
                    'process == "' + name + '"',
                ],
                stdout=h,
                stderr=subprocess.STDOUT,
            )
            firstpid = firstrealm = None
            for phase in ["first", "cold"]:
                cursor = len(report["requests"])
                sim("terminate", SIM, identity, check=False)
                launch = (
                    sim("launch", SIM, identity, label=name + "-" + phase + "-launch")
                    .decode()
                    .strip()
                )
                pid = launch.rsplit(":", 1)[-1].strip()
                assert pid.isdecimal() and pid != firstpid
                data = plistlib.loads(xcts[0].read_bytes())

                def inject(v):
                    if isinstance(v, dict):
                        if "TestBundlePath" in v:
                            v.setdefault("EnvironmentVariables", {}).update(
                                FEDERATION_APPLICATION_ID=identity,
                                FEDERATION_STAGE=phase,
                            )
                        for child in v.values():
                            inject(child)
                    elif isinstance(v, list):
                        for child in v:
                            inject(child)

                inject(data)
                runfile = xcts[0].parent / (name + "-" + phase + ".xctestrun")
                runfile.write_bytes(plistlib.dumps(data))
                (out / (name + "-" + phase + "-xctestrun.json")).write_text(
                    json.dumps({"sha256": sha(runfile), "plist": data}, indent=2) + "\n"
                )
                label = name + "-" + phase + "-ui"
                command(
                    [
                        "xcodebuild",
                        "test-without-building",
                        "-xctestrun",
                        runfile,
                        "-destination",
                        "id=" + SIM,
                        "-only-testing:FederationUI/FederationIOSUI/testOriginalRemote",
                        "-parallel-testing-enabled",
                        "NO",
                        "-resultBundlePath",
                        out / (label + ".xcresult"),
                    ],
                    label,
                    timeout=240,
                )
                rows = [
                    json.loads(line.split("FEDERATION_ORIGINAL_IOS_UI ", 1)[1])
                    for line in (out / (label + ".log")).read_text().splitlines()
                    if "FEDERATION_ORIGINAL_IOS_UI " in line
                ]
                assert len(rows) == 1
                row = rows[0]
                assert (
                    row["stage"] == phase
                    and row["applicationId"] == identity
                    and row["sharedCoreConstructorsAndScope"]
                )
                realm = row["observation"]["state"]["realmId"]
                assert realm != firstrealm
                requests = report["requests"][cursor:]
                assert any(
                    r["path"].endswith("mf-manifest.json") for r in requests
                ) and any(".bundle" in r["path"] for r in requests), requests
                sim("io", SIM, "screenshot", out / (name + "-" + phase + ".png"))
                report["stages"].append(
                    {
                        "consumer": name,
                        "applicationId": identity,
                        "stage": phase,
                        "pid": pid,
                        "realmId": realm,
                        "actualOriginalUI": row,
                        "requests": requests,
                        "screenshot": name + "-" + phase + ".png",
                        "screenshotSHA256": sha(out / (name + "-" + phase + ".png")),
                        "xcresult": label + ".xcresult",
                        "xcTestSourceSHA256": sha(sources[1]),
                    }
                )
                save()
                firstpid = pid
                firstrealm = realm
            sim("terminate", SIM, identity, check=False)
            stream.terminate()
            stream.wait(timeout=10)
            stream = None
            server.shutdown()
            server.server_close()
            server = None
            assert {f: sha(app / f) for f in frozen} == frozen
            signed = out / (name + "-sim-signed.app.tgz")
            command(
                ["tar", "-czf", signed, "-C", target, name + ".app"],
                name + "-archive-signed",
            )
            report["products"][name]["signedArchive"] = {
                "path": str(signed),
                "sha256": sha(signed),
            }
            report["products"][name]["originalSourcesUnmodified"] = frozen
            save()
        assert sha(receipt) == report["receipt"]["sha256"]
        assert all(
            sha(p) == r["sha256"] for p, r in zip(sources, report["executedSources"])
        )
        report["status"] = "PASSED_ORIGINAL_IOS_RELEASE_FIRST_COLD_TWO_IDENTITIES"
        save()
    except Exception as e:
        report["status"] = "FAILED"
        report["error"] = repr(e)
        save()
        raise
    finally:
        errors = []
        if owned and identity:
            try:
                sim("terminate", SIM, identity, check=False)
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
            "ownedSimulatorShutdown": started and not errors,
            "temporaryRuntimeWorkspaceRemoved": not work.exists(),
            "sharedCachesRetained": True,
            "externalConsumersRetained": True,
            "noClearUninstallGrantWipeOrAuthorityMutation": True,
        }
        report["completedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        save()


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--native-report", required=True)
    p.add_argument("--output", required=True)
    main(p.parse_args())
