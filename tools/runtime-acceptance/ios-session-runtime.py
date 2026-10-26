#!/usr/bin/env python3
"""Real iOS signed simulator Session bridge execution with JS-only test entry."""
import argparse, datetime, hashlib, http.server, json, os, plistlib, shutil, subprocess, tarfile, tempfile, threading, time
from pathlib import Path
from session_auth_runtime import control_for_stage, validate_auth_restoration

ROOT = Path(__file__).resolve().parents[2]
APP = "org.example.sessionruntimeconsumer"
NAME = "NativeSessionRuntime"
SIM = "FoundationSessionRuntime20261025R1"


def sha(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest()


def save(p, x):
    Path(p).write_text(json.dumps(x, ensure_ascii=False, indent=2) + "\n")


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--build-report", required=True, type=Path)
    p.add_argument("--output", required=True, type=Path)
    p.add_argument("--auth-restoration", action="store_true")
    p.add_argument("--owned-device-report", type=Path)
    a = p.parse_args()
    out = a.output.resolve()
    assert any(
        out.is_relative_to(ROOT / base)
        for base in [
            "artifacts/foundation-v2/testing-20261025-mobile",
            "artifacts/foundation-v2/release-readiness-20261026/mobile-auth-restoration",
        ]
    )
    out.mkdir(parents=True, exist_ok=False)
    build = json.loads(a.build_report.read_text())
    assert (
        build["status"] == "PASSED_INSTALLED_IOS_NATIVE_BUILD_NOT_OS"
        and build["applicationId"] == APP
    )
    archive = ROOT / build["product"]["path"]
    assert sha(archive) == build["product"]["sha256"]
    work = Path(tempfile.mkdtemp(prefix="foundation-session-ios-runtime-")).resolve()
    app = Path(build["workspace"]) / NAME
    probe = (
        ROOT
        / "tests/consumers/native-consumer/session-runtime-fixture"
        / ("auth-restoration-probe.js" if a.auth_restoration else "session-probe.js")
    )
    node = shutil.which("node")
    assert subprocess.check_output([node, "--version"], text=True).startswith("v24.")
    report = {
        "status": "RUNNING",
        "applicationId": APP,
        "commands": [],
        "sourceInputs": {
            str(f.relative_to(ROOT)): {"sha256": sha(f), "utf8": f.read_text()}
            for f in [
                Path(__file__),
                Path(__file__).with_name("session_auth_runtime.py"),
                probe,
            ]
        },
        "buildReport": {"path": str(a.build_report), "sha256": sha(a.build_report)},
        "originalArchive": {"path": str(archive), "sha256": sha(archive)},
        "stages": [],
    }
    events = []
    server = None
    device = None
    created = False

    def persist():
        save(out / "runtime-report.json", report)
        save(out / "events.json", events)

    def run(label, args, cwd=app, timeout=120, check=True):
        log = out / (label + ".log")
        assert not log.exists()
        r = subprocess.run(
            list(map(str, args)), cwd=cwd, capture_output=True, timeout=timeout
        )
        log.write_bytes(r.stdout + r.stderr)
        report["commands"].append(
            {
                "label": label,
                "argv": list(map(str, args)),
                "cwd": str(cwd),
                "exitCode": r.returncode,
                "sha256": sha(log),
                "log": str(log.relative_to(ROOT)),
            }
        )
        persist()
        if check and r.returncode:
            raise RuntimeError(label + " " + r.stderr.decode(errors="replace"))
        return r.stdout.decode(errors="replace").strip()

    def inspect(label, path):
        code = (
            "import{inspectSignedIOSApp}from "
            + json.dumps(
                str(ROOT / "packages/tooling/ios-candidate-key-signing-gate.mjs")
            )
            + ";console.log(JSON.stringify(inspectSignedIOSApp(process.argv[1])));"
        )
        return json.loads(run(label, [node, "--input-type=module", "-e", code, path]))

    try:
        run("extract-original-app", ["tar", "-xzf", archive, "-C", work])
        original = work / (NAME + ".app")
        info = plistlib.loads((original / "Info.plist").read_bytes())
        assert info["CFBundleIdentifier"] == APP
        before = inspect("original-signature", original)
        assert before["entitlements"]["application-identifier"] == "LOCALTEST." + APP
        actual = work / "probe" / (NAME + ".app")
        actual.parent.mkdir()
        run("clone-original-product", ["cp", "-cR", original, actual])
        entry = app / "session-ios-probe.js"
        shutil.copy2(probe, entry)
        run(
            "installed-sdk-ios-test-bundle",
            [
                node,
                app / "node_modules/react-native/cli.js",
                "bundle",
                "--platform",
                "ios",
                "--dev",
                "false",
                "--entry-file",
                entry,
                "--bundle-output",
                actual / "main.jsbundle",
                "--sourcemap-output",
                out / "session-runtime.bundle.map",
                "--assets-dest",
                actual,
            ],
            timeout=180,
        )
        ent = work / "outer-empty.plist"
        ent.write_bytes(plistlib.dumps({}))
        run(
            "test-only-resign",
            [
                "codesign",
                "--force",
                "--sign",
                "-",
                "--entitlements",
                ent,
                "--timestamp=none",
                "--generate-entitlement-der",
                actual,
            ],
        )
        after = inspect("actual-signature", actual)
        assert before["entitlements"] == after["entitlements"]
        assert sha(original / "Info.plist") == sha(actual / "Info.plist")

        # CodeSign may update the signature blob; exact __text is the native invariant.
        def text(path):
            raw = Path(path).read_bytes()
            assert int.from_bytes(raw[:4], "little") == 0xFEEDFACF
            n = int.from_bytes(raw[16:20], "little")
            offset = 32
            for _ in range(n):
                cmd = int.from_bytes(raw[offset : offset + 4], "little")
                size = int.from_bytes(raw[offset + 4 : offset + 8], "little")
                if cmd == 0x19:
                    for i in range(
                        int.from_bytes(raw[offset + 64 : offset + 68], "little")
                    ):
                        sec = offset + 72 + 80 * i
                        if raw[sec : sec + 16].rstrip(b"\0") == b"__text":
                            length = int.from_bytes(raw[sec + 40 : sec + 48], "little")
                            start = int.from_bytes(raw[sec + 48 : sec + 52], "little")
                            return hashlib.sha256(
                                raw[start : start + length]
                            ).hexdigest()
                offset += size
            raise AssertionError("native text missing")

        originalText = text(original / NAME)
        assert text(actual / NAME) == originalText
        bundle = out / "session-runtime.bundle"
        shutil.copy2(actual / "main.jsbundle", bundle)
        product = out / "session-runtime-test.app.tgz"
        run(
            "archive-test-app",
            ["tar", "-czf", product, "-C", actual.parent, actual.name],
        )
        report["actualProduct"] = {
            "path": str(product.relative_to(ROOT)),
            "sha256": sha(product),
            "mainJsBundleSHA256": sha(bundle),
            "nativeTextSHA256": originalText,
            "infoUnchanged": True,
            "simulatorIdentity": after["entitlements"],
            "scope": "Original installed native product plus new test JS bundle and local ad-hoc outer signature; no native implementation change",
        }
        persist()
        inventory = json.loads(
            run("simulator-inventory", ["xcrun", "simctl", "list", "--json"])
        )
        save(out / "simulator-inventory.json", inventory)
        if a.owned_device_report:
            previous = json.loads(a.owned_device_report.read_text())
            assert (
                previous["status"] == "PASSED_ACTUAL_IOS_RN_HERMES_FIRST_COLD"
                and previous["applicationId"] == APP
            )
            device = previous["ownedDevice"]["udid"]
            owned = [
                d
                for ds in inventory["devices"].values()
                for d in ds
                if d["udid"] == device
            ]
            assert (
                len(owned) == 1
                and owned[0]["name"] == SIM
                and owned[0]["state"] == "Shutdown"
            )
            oldArchive = ROOT / previous["actualProduct"]["path"]
            assert sha(oldArchive) == previous["actualProduct"]["sha256"]
            created = True
            report["ownedDevice"] = {
                "udid": device,
                "name": SIM,
                "runtime": previous["ownedDevice"]["runtime"],
                "createdThisRun": False,
            }
            report["ownedDeviceReuse"] = {
                "report": str(a.owned_device_report),
                "sha256": sha(a.owned_device_report),
            }
            report["expectedInstallation"] = previous["stages"][-1]["terminal"][
                "value"
            ]["installation"]
        else:
            assert (
                not a.auth_restoration
            ), "Authentication restoration must retain the previous owned installation"
            assert not any(
                d["name"] == SIM
                for devices in inventory["devices"].values()
                for d in devices
            )
            runtime = next(
                x["identifier"]
                for x in inventory["runtimes"]
                if x.get("isAvailable") and x["version"] == "26.5"
            )
            devtype = next(
                x["identifier"]
                for x in inventory["devicetypes"]
                if x["name"] == "iPhone 17 Pro"
            )
            device = run(
                "create-owned-simulator",
                ["xcrun", "simctl", "create", SIM, devtype, runtime],
            )
            created = True
            report["ownedDevice"] = {
                "udid": device,
                "name": SIM,
                "runtime": runtime,
                "createdThisRun": True,
            }
        persist()
        run("boot-owned-simulator", ["xcrun", "simctl", "boot", device])
        run("bootstatus", ["xcrun", "simctl", "bootstatus", device, "-b"], timeout=180)
        prior = subprocess.run(
            ["xcrun", "simctl", "get_app_container", device, APP, "data"],
            capture_output=True,
            text=True,
        )
        if a.auth_restoration:
            assert prior.returncode == 0
            oldContainer = Path(prior.stdout.strip())
            oldAnchor = (
                oldContainer
                / "Library/Application Support/foundation-session-v2/anchor.json"
            )
            assert oldAnchor.is_file() and not oldAnchor.is_symlink()
            oldAnchorHash = sha(oldAnchor)
            installedApp = Path(
                run(
                    "previous-installed-app",
                    ["xcrun", "simctl", "get_app_container", device, APP, "app"],
                )
            )
            oldSignature = inspect("previous-installed-signature", installedApp)
            assert (
                oldSignature["entitlements"] == after["entitlements"]
                and oldSignature["adHoc"] is True
            )
            assert (
                sha(installedApp / "main.jsbundle")
                == previous["actualProduct"]["mainJsBundleSHA256"]
                and text(installedApp / NAME)
                == previous["actualProduct"]["nativeTextSHA256"]
            )
            report["previousInstallation"] = {
                "dataContainer": str(oldContainer),
                "anchorSHA256": oldAnchorHash,
                "embeddedSimulatorIdentityMatches": True,
                "oldNativeTextMatchesArchivedOwnedProduct": True,
            }
        else:
            assert prior.returncode != 0
            report["priorOwnedApplicationAbsent"] = True

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                assert a.auth_restoration and self.path == "/phase"
                data = json.dumps(
                    control_for_stage(
                        report["stages"], report.get("expectedInstallation")
                    )
                ).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(data)

            def do_POST(self):
                row = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                events.append(
                    {
                        "receivedAt": datetime.datetime.now(
                            datetime.timezone.utc
                        ).isoformat(),
                        "row": row,
                    }
                )
                persist()
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b"OK")

            def log_message(self, *args):
                pass

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 38145), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        run(
            "prior-process-stop",
            ["xcrun", "simctl", "terminate", device, APP],
            check=False,
        )
        run(
            "normal-install",
            ["xcrun", "simctl", "install", device, actual],
            timeout=120,
        )
        if a.auth_restoration:
            currentContainer = Path(
                run(
                    "after-install-container-before-start",
                    ["xcrun", "simctl", "get_app_container", device, APP, "data"],
                )
            )
            newAnchor = (
                currentContainer
                / "Library/Application Support/foundation-session-v2/anchor.json"
            )
            assert newAnchor.is_file() and sha(newAnchor) == oldAnchorHash
            report["installBoundary"] = {
                "previousDataContainer": str(oldContainer),
                "newDataContainer": str(currentContainer),
                "anchorBeforeSHA256": oldAnchorHash,
                "anchorAfterBeforeStartSHA256": sha(newAnchor),
                "scope": "Normal same-app simulator install preserved anchor bytes and native identity group. Keychain ciphertext/key material was not directly read or exported.",
            }
            persist()
        for stage in ["first", "cold"]:
            run(
                stage + "-stop",
                ["xcrun", "simctl", "terminate", device, APP],
                check=False,
            )
            start = len(events)
            launch = run(stage + "-launch", ["xcrun", "simctl", "launch", device, APP])
            pid = launch.split(":")[-1].strip()
            assert pid.isdigit()
            deadline = time.time() + 90
            while time.time() < deadline:
                terminal = [
                    e["row"]
                    for e in events[start:]
                    if e["row"]["label"]
                    in (
                        ["authenticated", "restored-and-logged-out", "failed"]
                        if a.auth_restoration
                        else ["completed", "failed"]
                    )
                ]
                if terminal:
                    break
                time.sleep(0.5)
            else:
                raise RuntimeError(stage + " probe timeout")
            image = out / (stage + ".png")
            run(
                stage + "-screenshot",
                ["xcrun", "simctl", "io", device, "screenshot", image],
            )
            container = run(
                stage + "-container",
                ["xcrun", "simctl", "get_app_container", device, APP, "data"],
            )
            run(
                stage + "-console",
                [
                    "xcrun",
                    "simctl",
                    "spawn",
                    device,
                    "log",
                    "show",
                    "--last",
                    "5m",
                    "--style",
                    "compact",
                    "--predicate",
                    "processIdentifier == " + pid,
                ],
                timeout=60,
            )
            row = terminal[-1]
            report["stages"].append(
                {
                    "stage": stage,
                    "pid": pid,
                    "eventStart": start,
                    "eventEnd": len(events),
                    "terminal": row,
                    "dataContainer": container,
                    "screenshot": {
                        "path": str(image.relative_to(ROOT)),
                        "sha256": sha(image),
                    },
                }
            )
            persist()
            assert row["label"] == (
                ("authenticated" if stage == "first" else "restored-and-logged-out")
                if a.auth_restoration
                else "completed"
            ), row
        if a.auth_restoration:
            report["authenticatedRestoration"] = validate_auth_restoration(
                report["stages"]
            )
            report["status"] = "PASSED_ACTUAL_IOS_AUTHENTICATED_PROCESS_RESTORATION"
            report["limits"] = [
                "Same owned installed test application and LOCALTEST Keychain group; no discovered AppleDevelopment or production signing identity used",
                "Synthetic fixture comparison inside actual native Session HTTP withFence; no token returned to JS or external request",
                "Authenticated credential restored across process cold start, followed by normal logout to anonymous",
                "No old production binary migration or backend authentication claimed",
            ]
        else:
            first, cold = [s["terminal"]["value"] for s in report["stages"]]
            assert (
                first["installation"] == cold["installation"]
                and first["realm"] != cold["realm"]
                and first["bootId"] != cold["bootId"]
                and cold["revision"] > first["revision"]
            )
            assert report["stages"][0]["pid"] != report["stages"][1]["pid"]
            report["status"] = "PASSED_ACTUAL_IOS_RN_HERMES_FIRST_COLD"
            report["limits"] = [
                "Fresh owned simulator app, no old main app data or keychain group touched",
                "Synthetic credentials only; no actual business authentication",
                "Debug empty inventory/Image identity durable cleanup; no dynamic modules or network/query/storage-owned IO resource created",
                "No prior-install binary migration claimed",
            ]
    except Exception as e:
        report["status"] = "FAILED"
        report["error"] = repr(e)
        raise
    finally:
        cleanup = {
            "errors": [],
            "oldDevicesUntouched": True,
            "dataCleared": False,
            "sharedCachesRetained": True,
        }
        if server:
            server.shutdown()
            server.server_close()
        if created:
            try:
                run(
                    "cleanup-stop",
                    ["xcrun", "simctl", "terminate", device, APP],
                    check=False,
                )
            except Exception as e:
                cleanup["errors"].append(str(e))
            try:
                run(
                    "cleanup-shutdown",
                    ["xcrun", "simctl", "shutdown", device],
                    check=False,
                )
            except Exception as e:
                cleanup["errors"].append(str(e))
            cleanup["ownedSimulatorDataRetained"] = device
        shutil.rmtree(work)
        cleanup["temporaryProductWorkspaceRemoved"] = not work.exists()
        cleanup["physicalConsumerWorkspaceRetained"] = str(app.parent)
        report["cleanup"] = cleanup
        report["finishedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        persist()


if __name__ == "__main__":
    main()
