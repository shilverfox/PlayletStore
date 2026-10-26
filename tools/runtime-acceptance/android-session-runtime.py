#!/usr/bin/env python3
"""Actual Android RN Session testhost execution; never clears application data."""
import argparse, datetime, hashlib, http.server, json, os, shutil, socket, subprocess, threading, time
from pathlib import Path
from session_auth_runtime import control_for_stage, validate_auth_restoration

ROOT = Path(__file__).resolve().parents[2]
APP = "org.example.sessionruntimeconsumer"
NAME = "NativeSessionRuntime"
AVD = "FoundationSessionRuntime20261025R1"
SERIAL = "emulator-5586"


def sha(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest()


def save(p, x):
    Path(p).write_text(json.dumps(x, indent=2, ensure_ascii=False) + "\n")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--build-report", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--owned-avd-report", type=Path)
    parser.add_argument("--probe", type=Path)
    parser.add_argument("--auth-restoration", action="store_true")
    a = parser.parse_args()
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
        build["status"] == "PASSED_ANDROID_INSTALLED_BUILD_NOT_OS"
        and build["appId"] == APP
    )
    work = Path(build["workspace"])
    app = work / NAME
    apk = ROOT / build["products"]["android"]["path"]
    assert sha(apk) == build["products"]["android"]["sha256"]
    sdk = Path(os.environ.get("ANDROID_HOME", Path.home() / "Library/Android/sdk"))
    adb = sdk / "platform-tools/adb"
    emulator = sdk / "emulator/emulator"
    manager = sdk / "cmdline-tools/latest/bin/avdmanager"
    node = shutil.which("node")
    assert subprocess.check_output([node, "--version"], text=True).startswith("v24.")
    report = {
        "status": "RUNNING",
        "applicationId": APP,
        "avd": AVD,
        "serial": SERIAL,
        "commands": [],
        "sourceInputs": {
            str(f.relative_to(ROOT)): {"sha256": sha(f), "utf8": f.read_text()}
            for f in [
                Path(__file__),
                Path(__file__).with_name("session_auth_runtime.py"),
                ROOT
                / "tests/consumers/native-consumer/session-runtime-fixture/session-probe.js",
                ROOT
                / "tests/consumers/native-consumer/session-runtime-fixture/auth-restoration-probe.js",
            ]
        },
        "buildReport": {"path": str(a.build_report), "sha256": sha(a.build_report)},
        "apk": {"path": str(apk), "sha256": sha(apk)},
        "stages": [],
    }
    events = []
    metro = None
    owned = False
    emu = None
    server = None

    def persist():
        save(out / "runtime-report.json", report)
        save(out / "events.json", events)

    def run(label, args, mutate=False, timeout=60, check=True):
        r = subprocess.run(list(map(str, args)), capture_output=True, timeout=timeout)
        log = out / (label + ".log")
        assert not log.exists()
        log.write_bytes(r.stdout + r.stderr)
        report["commands"].append(
            {
                "label": label,
                "argv": list(map(str, args)),
                "exitCode": r.returncode,
                "mutation": mutate,
                "log": str(log.relative_to(ROOT)),
                "sha256": sha(log),
            }
        )
        persist()
        if check and r.returncode:
            raise RuntimeError(label + " " + r.stderr.decode(errors="replace"))
        return r.stdout.decode(errors="replace").strip()

    def device(label, args, **kwargs):
        return run(label, [adb, "-s", SERIAL, *args], **kwargs)

    try:
        analyzer = sdk / "cmdline-tools/latest/bin/apkanalyzer"
        assert (
            run("apk-manifest-identity", [analyzer, "manifest", "application-id", apk])
            == APP
        )
        before = run("existing-devices", [adb, "devices", "-l"])
        assert SERIAL not in before
        inventory = run("existing-avds", [emulator, "-list-avds"])
        if a.owned_avd_report:
            prior = json.loads(a.owned_avd_report.read_text())
            assert (
                prior["avd"] == AVD
                and prior["serial"] == SERIAL
                and prior["applicationId"] == APP
                and prior["apk"]["sha256"]
                in [
                    sha(apk),
                    build.get("nativeFixtureDiagnosticUpgrade", {}).get(
                        "previousApkSHA256"
                    ),
                ]
            )
            assert prior["status"] in [
                "FAILED",
                "PASSED_ACTUAL_ANDROID_RN_HERMES_FIRST_COLD",
            ]
            creationReport = a.owned_avd_report
            seen = set()
            while not (creationReport.parent / "avd-create.log").is_file():
                assert str(creationReport) not in seen
                seen.add(str(creationReport))
                creationReport = Path(
                    json.loads(creationReport.read_text())["ownedAvdReuse"]["report"]
                )
            creation = creationReport.parent
            assert (
                AVD not in (creation / "existing-avds.log").read_text().splitlines()
                and AVD in inventory.splitlines()
            )
            report["ownedAvdReuse"] = {
                "report": str(a.owned_avd_report),
                "sha256": sha(a.owned_avd_report),
                "scope": "Same owned instance proved through creation report chain; installed package/data is checked separately and never cleared",
            }
            owned = True
        else:
            assert AVD not in inventory.splitlines()
            images = sorted(
                (sdk / "system-images").glob("android-34/default/arm64-v8a")
            )
            assert len(images) == 1
            r = subprocess.run(
                [
                    str(manager),
                    "create",
                    "avd",
                    "--name",
                    AVD,
                    "--package",
                    "system-images;android-34;default;arm64-v8a",
                    "--device",
                    "pixel_7",
                ],
                input="no\n",
                text=True,
                capture_output=True,
                timeout=60,
            )
            (out / "avd-create.log").write_text(r.stdout + r.stderr)
            assert r.returncode == 0
            owned = True
        config = Path.home() / ".android/avd" / (AVD + ".avd/config.ini")
        report["ownedAvdConfiguration"] = {
            "path": str(config),
            "sha256": sha(config),
            "utf8": config.read_text(),
        }
        persist()
        emulog = (out / "emulator.log").open("w")
        emu = subprocess.Popen(
            [
                emulator,
                "-avd",
                AVD,
                "-port",
                "5586",
                "-no-snapshot",
                "-no-window",
                "-gpu",
                "swiftshader_indirect",
                "-no-audio",
                "-no-boot-anim",
            ],
            stdout=emulog,
            stderr=subprocess.STDOUT,
        )
        deadline = time.time() + 180
        while time.time() < deadline:
            r = subprocess.run(
                [adb, "-s", SERIAL, "shell", "getprop", "sys.boot_completed"],
                capture_output=True,
                text=True,
            )
            if r.returncode == 0 and r.stdout.strip() == "1":
                break
            if emu.poll() is not None:
                raise RuntimeError("emulator exited")
            time.sleep(2)
        else:
            raise RuntimeError("boot timeout")
        installed = APP in device(
            "prior-owned-package", ["shell", "pm", "list", "packages", APP]
        )
        assert not installed or a.owned_avd_report
        if a.auth_restoration:
            assert a.owned_avd_report
            for attempt in range(30):
                if installed:
                    break
                time.sleep(1)
                installed = APP in device(
                    "prior-owned-package-retry-" + str(attempt),
                    ["shell", "pm", "list", "packages", APP],
                )
            if not installed:
                # PMS can retain a signed installed user record but have pkg=null after
                # reboot. Verify that real record and the archived signer before a normal
                # install-r restores the same owned code. Never clear/reset/uninstall.
                import re, base64

                retained = device(
                    "retained-package-details", ["shell", "dumpsys", "package", APP]
                )
                allRows = device(
                    "retained-package-user0-list",
                    ["shell", "pm", "list", "packages", "-u", "-U", "--user", "0", APP],
                )
                assert (
                    ("package:" + APP + " uid:") in allRows
                    and "installed=true" in retained
                    and "Package [" + APP + "]" in retained
                )

                def packageFacts(text):
                    uid = re.search(r"^\s+(?:userId|appId)=(\d+)", text, re.M).group(1)
                    ce = re.search(r"User 0: ceDataInode=(\d+)", text).group(1)
                    first = (
                        re.search(r"firstInstallTime=([^\n]+)", text).group(1).strip()
                    )
                    return {"uid": uid, "ceDataInode": ce, "firstInstallTime": first}

                beforeFacts = packageFacts(retained)
                oldApk = Path(prior["apk"]["path"])
                assert oldApk.is_file() and sha(oldApk) == prior["apk"]["sha256"]
                assert (
                    run(
                        "retained-apk-identity",
                        [analyzer, "manifest", "application-id", oldApk],
                    )
                    == APP
                )
                signerTool = sdk / "build-tools/36.0.0/apksigner"
                oldSigner = run(
                    "retained-apk-public-signer",
                    [signerTool, "verify", "--print-certs-pem", oldApk],
                )
                certs = re.findall(
                    r"-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----",
                    oldSigner,
                )
                assert len(certs) == 1
                cert = base64.b64decode(certs[0])
                signatureHash = 1
                for byte in cert:
                    signatureHash = (
                        31 * signatureHash + (byte if byte < 128 else byte - 256)
                    ) & 0xFFFFFFFF
                retainedHashes = (
                    re.search(r"signatures:\[([0-9a-f, ]+)\]", retained)
                    .group(1)
                    .replace(" ", "")
                    .split(",")
                )
                assert format(signatureHash, "x") in retainedHashes
                newSigner = run(
                    "new-test-apk-public-signer",
                    [signerTool, "verify", "--print-certs-pem", apk],
                )
                newCerts = re.findall(
                    r"-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----",
                    newSigner,
                )
                assert len(newCerts) == 1 and base64.b64decode(newCerts[0]) == cert
                code = (
                    re.search(r"codePath=([^\n]+)", retained).group(1).strip()
                    + "/base.apk"
                )
                observed = device(
                    "retained-code-path-sha256",
                    ["shell", "sha256sum", code],
                    check=False,
                )
                if re.match(r"^[0-9a-f]{64} ", observed):
                    assert observed.split()[0] == sha(oldApk)
                device(
                    "restore-known-owned-code",
                    ["install", "-r", oldApk],
                    mutate=True,
                    timeout=120,
                )
                afterFacts = packageFacts(
                    device(
                        "restored-package-details", ["shell", "dumpsys", "package", APP]
                    )
                )
                assert beforeFacts == afterFacts
                report["retainedCodeRestoration"] = {
                    "factsBefore": beforeFacts,
                    "factsAfter": afterFacts,
                    "archivedApkSHA256": sha(oldApk),
                    "certificateSHA256": hashlib.sha256(cert).hexdigest(),
                    "androidSignatureHash": format(signatureHash, "x"),
                    "matchesRetainedPMSigner": True,
                    "scope": "Normal same-app install-r restored code registration from real retained signed PMS record; no data/key reset",
                }
                persist()
                installed = True
            report["expectedInstallation"] = prior["stages"][-1]["terminal"]["value"][
                "installation"
            ]
        if installed:
            packagePath = device(
                "installed-apk-path", ["shell", "pm", "path", APP]
            ).removeprefix("package:")
            installedSha = device(
                "installed-apk-sha256", ["shell", "sha256sum", packagePath]
            ).split()[0]
            assert installedSha in [
                sha(apk),
                build.get("nativeFixtureDiagnosticUpgrade", {}).get(
                    "previousApkSHA256"
                ),
            ]
        report["retainedPriorInstallation"] = installed
        persist()
        for port in [8081, 38145]:
            with socket.socket() as s:
                s.bind(("127.0.0.1", port))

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
                data = self.rfile.read(int(self.headers["Content-Length"]))
                value = json.loads(data)
                events.append(
                    {
                        "receivedAt": datetime.datetime.now(
                            datetime.timezone.utc
                        ).isoformat(),
                        "row": value,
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
        metroArgs = [
            node,
            app / "node_modules/react-native/cli.js",
            "start",
            "--port",
            "8081",
        ]
        if a.probe:
            probe = a.probe.resolve()
            assert (
                probe
                == ROOT
                / "tests/consumers/native-consumer/session-runtime-fixture"
                / (
                    "auth-restoration-probe.js"
                    if a.auth_restoration
                    else "session-probe.js"
                )
            )
            shutil.copy2(probe, app / "session-diagnostic.js")
            cfg = app / "session-diagnostic.metro.cjs"
            cfg.write_text(
                "const {getDefaultConfig,mergeConfig}=require('@react-native/metro-config');module.exports=mergeConfig(getDefaultConfig(__dirname),{server:{rewriteRequestUrl:url=>url.replace('/index.bundle','/session-diagnostic.bundle')}});\n"
            )
            metroArgs += ["--config", cfg]
            report["testJsOverride"] = {
                "originalIndexSHA256": sha(app / "index.js"),
                "actualEntry": "session-diagnostic.js",
                "probeSHA256": sha(probe),
                "probeUTF8": probe.read_text(),
                "metroConfigUTF8": cfg.read_text(),
                "scope": "JS-only Metro entry rewrite; native APK and active iOS builder original index unchanged",
            }
            persist()
        stream = (out / "metro.log").open("w")
        metro = subprocess.Popen(
            metroArgs, cwd=app, stdout=stream, stderr=subprocess.STDOUT
        )
        deadline = time.time() + 60
        while time.time() < deadline:
            try:
                with socket.create_connection(("127.0.0.1", 8081), timeout=1):
                    break
            except OSError:
                time.sleep(1)
        device("reverse-metro", ["reverse", "tcp:8081", "tcp:8081"], mutate=True)
        device("reverse-events", ["reverse", "tcp:38145", "tcp:38145"], mutate=True)
        if installed and installedSha != sha(apk):
            device(
                "upgrade-prior-process-stop",
                ["shell", "am", "force-stop", APP],
                mutate=True,
            )
            oldLedger = device(
                "upgrade-before-ledger-sha256",
                [
                    "shell",
                    "run-as",
                    APP,
                    "sha256sum",
                    "no_backup/foundation-session-v2/state.enc",
                ],
            ).split()[0]
            beforePackage = device(
                "upgrade-before-package", ["shell", "dumpsys", "package", APP]
            )
        if not installed or installedSha != sha(apk):
            device("normal-install", ["install", "-r", apk], mutate=True, timeout=120)
        if installed and installedSha != sha(apk):
            newLedger = device(
                "upgrade-after-beforelaunch-ledger-sha256",
                [
                    "shell",
                    "run-as",
                    APP,
                    "sha256sum",
                    "no_backup/foundation-session-v2/state.enc",
                ],
            ).split()[0]
            afterPackage = device(
                "upgrade-after-package", ["shell", "dumpsys", "package", APP]
            )
            assert oldLedger == newLedger
            import re

            uid = lambda text: re.search(
                r"^\s+(?:userId|appId)=(\d+)", text, re.M
            ).group(1)
            firstTime = (
                lambda text: re.search(r"firstInstallTime=([^\n]+)", text)
                .group(1)
                .strip()
            )
            assert uid(beforePackage) == uid(afterPackage) and firstTime(
                beforePackage
            ) == firstTime(afterPackage)
            report["installBoundary"] = {
                "sealedLedgerBeforeSHA256": oldLedger,
                "sealedLedgerAfterBeforeLaunchSHA256": newLedger,
                "uid": uid(afterPackage),
                "firstInstallTime": firstTime(afterPackage),
                "scope": "Normal install-r of CLIhost adapter fix; same published Session implementation, no data/key clearing; not old implementation upgrade acceptance",
            }
            persist()
        device(
            "owned-sandbox-path-metadata",
            [
                "shell",
                "run-as",
                APP,
                "sh",
                "-c",
                "'pwd; ls -ld files no_backup files/foundation; readlink -f files; readlink -f no_backup; find files/foundation no_backup/foundation-secure -maxdepth 3 -type f'",
            ],
            check=False,
        )
        for stage in ["first", "cold"]:
            device(stage + "-stop", ["shell", "am", "force-stop", APP], mutate=True)
            start = len(events)
            device(
                stage + "-start",
                ["shell", "am", "start", "-n", APP + "/.MainActivity"],
                mutate=True,
            )
            deadline = time.time() + 150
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
                time.sleep(1)
            else:
                raise RuntimeError(stage + " probe timeout")
            pid = device(stage + "-pid", ["shell", "pidof", APP])
            assert pid
            screenshot = out / (stage + ".png")
            r = subprocess.run(
                [adb, "-s", SERIAL, "exec-out", "screencap", "-p"], capture_output=True
            )
            assert r.returncode == 0
            screenshot.write_bytes(r.stdout)
            device(
                stage + "-ui-dump",
                ["shell", "uiautomator", "dump", "/sdcard/session-runtime.xml"],
                mutate=True,
            )
            device(stage + "-ui-tree", ["shell", "cat", "/sdcard/session-runtime.xml"])
            device(stage + "-activity", ["shell", "dumpsys", "activity", "top"])
            device(stage + "-native-log", ["logcat", "-d", "--pid=" + pid], timeout=30)
            row = terminal[-1]
            report["stages"].append(
                {
                    "stage": stage,
                    "pid": pid,
                    "eventStart": start,
                    "eventEnd": len(events),
                    "terminal": row,
                    "screenshot": {
                        "path": str(screenshot.relative_to(ROOT)),
                        "sha256": sha(screenshot),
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
            report["status"] = "PASSED_ACTUAL_ANDROID_AUTHENTICATED_PROCESS_RESTORATION"
            report["limits"] = [
                "Same owned installed test application/data, not old production package migration",
                "Synthetic credential only; native withFence compares fixture and returns boolean, never a bearer",
                "No real external network or backend authentication; unchanged native HTTPS/auth policy",
                "Final normal logout leaves anonymous; no data/key clear",
            ]
        else:
            first, last = [s["terminal"]["value"] for s in report["stages"]]
            assert (
                first["installation"] == last["installation"]
                and first["realm"] != last["realm"]
                and first["bootId"] != last["bootId"]
            )
            assert report["stages"][0]["pid"] != report["stages"][1]["pid"]
            assert last["revision"] > first["revision"]
            report["status"] = "PASSED_ACTUAL_ANDROID_RN_HERMES_FIRST_COLD"
            report["limits"] = [
                "Fresh owned test app; candidate enrollment disabled by generated trusted native policy",
                "Synthetic credential only, not business authentication",
                "Real Debug empty-registry and Image identity persistence; no dynamic-module files/network/query/storage-owned resources created",
                "No old pre-extraction app upgrade/data migration is claimed",
            ]
    except Exception as e:
        report["status"] = "FAILED"
        report["error"] = repr(e)
        raise
    finally:
        cleanup = {
            "errors": [],
            "dataCleared": False,
            "oldApplicationsModified": False,
            "sharedCachesRetained": True,
        }
        for label, args in [
            ("cleanup-stop", ["shell", "am", "force-stop", APP]),
            ("cleanup-reverse-metro", ["reverse", "--remove", "tcp:8081"]),
            ("cleanup-reverse-events", ["reverse", "--remove", "tcp:38145"]),
        ]:
            if owned:
                try:
                    device(label, args, mutate=True, check=False)
                except Exception as e:
                    cleanup["errors"].append(str(e))
        if metro:
            metro.terminate()
            try:
                metro.wait(timeout=20)
            except subprocess.TimeoutExpired:
                metro.kill()
                metro.wait()
            cleanup["metroExitCode"] = metro.returncode
        if server:
            server.shutdown()
            server.server_close()
        if owned:
            try:
                device("owned-avd-shutdown", ["emu", "kill"], mutate=True, check=False)
            except Exception as e:
                cleanup["errors"].append(str(e))
        if emu:
            try:
                emu.wait(timeout=30)
            except subprocess.TimeoutExpired:
                cleanup["errors"].append("owned emulator did not stop in30s")
            cleanup["emulatorExitCode"] = emu.poll()
        cleanup["workspaceRetainedForIos"] = str(work)
        report["cleanup"] = cleanup
        report["finishedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        persist()


if __name__ == "__main__":
    main()
