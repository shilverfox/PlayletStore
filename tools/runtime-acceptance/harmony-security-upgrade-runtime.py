#!/usr/bin/env python3
"""Run actual published .0 -> .1 -> .0 known-defect -> .1 Security upgrade.

Dedicated owned API23 instance only. Test JS is shared; native shells remain
installed-CLI generated. No uninstall, data reset, production signing or bypass.
"""
import argparse
import hashlib
import http.server
import json
import pathlib
import signal
import subprocess
import threading
import time
import zipfile

ROOT = pathlib.Path(__file__).resolve().parents[2]
DE = pathlib.Path("/Applications/DevEco-Studio.app/Contents")
HDC = DE / "sdk/default/openharmony/toolchains/hdc"
EMU = DE / "tools/emulator/Emulator"
OWNED = pathlib.Path.home() / ".cache/foundation-harmony-owned"
NODE = pathlib.Path(
    "/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
)
TARGET = "127.0.0.1:12084"
APP = "org.foundation.securityconsumer"
PORT = 38074


def sha(path):
    return hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--work", type=pathlib.Path, required=True)
    parser.add_argument("--prepare-evidence", type=pathlib.Path, required=True)
    parser.add_argument("--out", type=pathlib.Path, required=True)
    args = parser.parse_args()
    work, out = args.work.resolve(), args.out.resolve()
    out.mkdir(parents=True, exist_ok=False)
    commands, rows, products = [], [], {}
    lock = threading.Lock()
    emulator = server = None
    reverse = False
    started = False

    def save(name, value):
        (out / name).write_text(json.dumps(value, indent=2) + "\n")

    def run(name, argv, check=True, timeout=40):
        began = time.time()
        row = dict(name=name, argv=list(map(str, argv)), startedAtUnix=began)
        commands.append(row)
        save("commands.json", commands)
        try:
            result = subprocess.run(
                row["argv"], capture_output=True, text=True, timeout=timeout
            )
            code, stdout, stderr = result.returncode, result.stdout, result.stderr
        except subprocess.TimeoutExpired as error:
            code, stdout, stderr = 124, error.stdout or "", error.stderr or ""
            if isinstance(stdout, bytes):
                stdout = stdout.decode(errors="replace")
            if isinstance(stderr, bytes):
                stderr = stderr.decode(errors="replace")
        (out / (name + ".log")).write_text(stdout + "\nSTDERR:\n" + stderr)
        row.update(exitCode=code, seconds=time.time() - began)
        save("commands.json", commands)
        if code and check:
            raise RuntimeError(name + " exit " + str(code))
        return stdout

    def device(name, *argv, **kwargs):
        return run(name, [HDC, "-t", TARGET, *argv], **kwargs)

    def phase_records(phase):
        with lock:
            return [row for row in rows if row["phase"] == phase]

    def complete(phase, seconds=75):
        end = time.time() + seconds
        while time.time() < end:
            current = phase_records(phase)
            errors = [row for row in current if row["kind"] == "probe-error"]
            if errors:
                raise RuntimeError("Actual RN Security probe: " + json.dumps(errors))
            result = next((row for row in current if row["kind"] == "complete"), None)
            if result:
                return result
            time.sleep(0.2)
        raise RuntimeError("No complete record for " + phase)

    def capture(phase):
        for command, ext in [("screenCap", "jpeg"), ("dumpLayout", "json")]:
            remote = "/data/local/tmp/security-" + phase + "." + ext
            device(phase + "-" + command, "shell", "uitest", command, "-p", remote)
            device(
                phase + "-" + command + "-recv",
                "file",
                "recv",
                remote,
                out / (phase + "." + ext),
            )

    def build(phase, config):
        save(phase + "-config.json", config)
        phase_out = out / ("build-" + phase)
        run(
            "build-" + phase,
            [
                "python3",
                ROOT / "tools/runtime-acceptance/harmony-security-upgrade-build.py",
                "phase",
                "--work",
                work,
                "--out",
                phase_out,
                "--phase",
                phase,
                "--config",
                out / (phase + "-config.json"),
            ],
            timeout=360,
        )
        product = json.loads((phase_out / "product.json").read_text())
        hap = pathlib.Path(product["hap"]["file"])
        assert sha(hap) == product["hap"]["sha256"]
        assert product["generatedNativeUnmodified"]
        with zipfile.ZipFile(hap) as archive:
            module = json.loads(archive.read("module.json"))
            bundle = archive.read("resources/rawfile/bundle.harmony.js")
            assert module["app"]["bundleName"] == APP
            assert hashlib.sha256(bundle).hexdigest() == product["bundle"]["sha256"]
        products[phase] = product
        save("products.json", products)
        return hap

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            if self.path != "/records":
                self.send_error(404)
                return
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length < 131072:
                self.send_error(413)
                return
            try:
                row = json.loads(self.rfile.read(length))
                assert row["session"] == session
            except (ValueError, KeyError, AssertionError):
                self.send_error(400)
                return
            row["hostReceivedAtUnix"] = time.time()
            with lock:
                rows.append(row)
                save("records.json", rows)
            self.send_response(200)
            self.send_header("Content-Length", "0")
            self.end_headers()

    try:
        probe = ROOT / "tools/runtime-acceptance/security-probe.js"
        driver = pathlib.Path(__file__).resolve()
        builder = ROOT / "tools/runtime-acceptance/harmony-security-upgrade-build.py"
        inputs = [
            driver,
            builder,
            probe,
            ROOT / "tools/runtime-acceptance/harmony-security-upgrade-probe.js",
            args.prepare_evidence / "execution-inputs.json",
            work / "prepared.json",
            work / "inputs/native-security.har",
            pathlib.Path(json.loads((work / "prepared.json").read_text())["oldWork"])
            / "inputs/native-security.har",
            work / "inputs/native-files.har",
            work / "inputs/react_native_openharmony.har",
        ]
        save(
            "execution-inputs.json",
            dict(
                inputs=[
                    dict(file=str(p.resolve()), bytes=p.stat().st_size, sha256=sha(p))
                    for p in inputs
                ],
                intendedAppId=APP,
                realHuks=True,
                sharedProbe=True,
                osFaultInjection=False,
                productionImplementationModified=False,
            ),
        )
        targets = run("targets-before", [HDC, "list", "targets"])
        processes = run("processes-before", ["ps", "-axo", "pid=,comm="])
        if TARGET in targets or any(
            "/tools/emulator/" in line or "qemu-system" in line
            for line in processes.splitlines()
        ):
            raise RuntimeError(
                "Pre-existing emulator preserved; coordinate before using owned instance"
            )
        fixture_json = run(
            "public-p256-fixture",
            [
                NODE,
                "-e",
                "const c=require('node:crypto');const{privateKey,publicKey}=c.generateKeyPairSync('ec',{namedCurve:'prime256v1'});"
                "const payload='Harmony Security runtime'+String.fromCharCode(0)+'verification 中文 🔐';console.log(JSON.stringify({payload,payloadSha256:c.createHash('sha256').update(payload).digest('hex'),publicKey:publicKey.export({type:'spki',format:'der'}).toString('base64'),signature:c.sign('sha256',Buffer.from(payload),privateKey).toString('base64'),sha256:c.createHash('sha256').update('abc').digest('hex'),size:3,handle:'staging/security-runtime/fixture.txt',symlinkHandle:'staging/security-runtime/link.txt',directoryHandle:'staging/security-runtime/dir'}));",
            ],
        )
        fixture = json.loads(fixture_json)
        session = "harmony-security-" + str(time.time_ns())
        scope = lambda suffix: hashlib.sha256((session + suffix).encode()).hexdigest()
        config = dict(
            componentName="SecurityConsumer",
            platform="harmony",
            endpoint="http://127.0.0.1:" + str(PORT),
            session=session,
            phase="baseline0",
            namespace="security-" + str(time.time_ns()),
            scope=scope("state"),
            otherScope=scope("other"),
            missingScope=scope("missing"),
            fixture=fixture,
        )
        legacy_hap = build("baseline0", config)
        server = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        argv = [
            EMU,
            "-start",
            "Foundation_H18_API23_R1",
            "-instancePath",
            OWNED / "instances",
            "-imageRoot",
            OWNED / "images",
            "-hdcPort",
            "12084",
            "-bootmode",
            "coldboot",
        ]
        with (out / "emulator.log").open("w") as log:
            emulator = subprocess.Popen(
                list(map(str, argv)),
                stdout=log,
                stderr=subprocess.STDOUT,
                start_new_session=True,
            )
        started = True
        save(
            "boot.json",
            dict(pid=emulator.pid, argv=list(map(str, argv)), dataReset=False),
        )
        for attempt in range(45):
            if TARGET in run(
                "targets-wait-" + str(attempt), [HDC, "list", "targets"], check=False
            ):
                break
            if emulator.poll() is not None:
                raise RuntimeError("Owned emulator exited")
            time.sleep(2)
        else:
            raise RuntimeError("Owned target did not become online")
        device("device-api", "shell", "param", "get", "const.ohos.apiversion")
        device("device-version", "shell", "param", "get", "const.ohos.fullname")
        before = device("bundle-before", "shell", "bm", "dump", "-n", APP, check=False)
        if not ("bundleName" in before and APP in before):
            raise RuntimeError(
                "Recorded prior test application missing; do not recreate or reset upgrade data"
            )
        for app_name in [
            "org.foundation.appinfoconsumer",
            "org.foundation.lifecycleconsumer",
        ]:
            device(
                "preserved-" + app_name.rsplit(".", 1)[-1],
                "shell",
                "bm",
                "dump",
                "-n",
                app_name,
                check=False,
            )
        device("reverse", "rport", "tcp:" + str(PORT), "tcp:" + str(PORT))
        reverse = True

        def install_start(phase, hap):
            device(
                "stop-before-" + phase, "shell", "aa", "force-stop", APP, check=False
            )
            result = device("install-" + phase, "install", hap, timeout=60)
            assert "success" in result.lower()
            device("bundle-" + phase, "shell", "bm", "dump", "-n", APP)
            device(
                "start-" + phase,
                "shell",
                "aa",
                "start",
                "-a",
                "EntryAbility",
                "-b",
                APP,
            )
            result = complete(phase)
            pid = device("pid-" + phase, "shell", "pidof", APP).strip()
            capture(phase)
            device("stop-" + phase, "shell", "aa", "force-stop", APP)
            return result, pid

        baseline, baseline_pid = install_start("baseline0", legacy_hap)
        assert (
            baseline["value"]["oldVersionKnownFailure"]
            and not baseline["value"]["matchesFullExpected"]
        )
        config["legacyTag"] = baseline["value"]["legacyTag"]
        # Locate this application's actual module-private filesDir; no assumption
        # that a UIAbilityContext uses the application-level files directory.
        own_root = "/data/app/el2/100/base/" + APP
        listing = device(
            "discover-own-secure-root",
            "shell",
            "find " + own_root + " -maxdepth 6 -type d -name foundation-secure",
        )
        roots = [
            line.strip()
            for line in listing.splitlines()
            if line.strip().startswith(own_root + "/")
            and line.strip().endswith("/foundation-secure")
        ]
        assert len(roots) == 1, roots
        app_files = roots[0].rsplit("/", 1)[0]
        identity = hashlib.sha256(
            ("foundation-huks-v1/" + config["namespace"] + "/compat").encode()
        ).hexdigest()
        envelope = roots[0] + "/" + identity + ".json"

        def cipher_hash(label):
            text = device("ciphertext-" + label, "shell", "sha256sum " + envelope)
            value = text.split()[0]
            assert len(value) == 64 and all(
                c in "0123456789abcdef" for c in value
            ), text
            return value

        before_upgrade = cipher_hash("before-upgrade")
        config["phase"] = "upgrade-read"
        upgrade_hap = build("upgrade-read", config)
        upgraded, upgrade_pid = install_start("upgrade-read", upgrade_hap)
        assert (
            upgraded["value"]["matchesFullExpected"] and upgraded["value"]["readOnly"]
        )
        after_upgrade = cipher_hash("after-upgrade-readonly")
        assert before_upgrade == after_upgrade
        save(
            "ciphertext-readonly-upgrade.json",
            dict(
                path=envelope,
                beforeSHA256=before_upgrade,
                afterSHA256=after_upgrade,
                bytesUnchanged=True,
                recordRewritten=False,
            ),
        )
        base = app_files + "/foundation/staging/security-runtime"
        fixture_command = (
            "mkdir -p "
            + base
            + "/dir && printf abc > "
            + base
            + "/fixture.txt && ln -s fixture.txt "
            + base
            + "/link.txt && ls -ld "
            + base
            + "/dir "
            + base
            + "/link.txt && sha256sum "
            + base
            + "/fixture.txt"
        )
        output = device("create-real-public-fixture", "shell", fixture_command)
        assert fixture["sha256"] in output and "link.txt" in output, output
        config["phase"] = "final-read"
        final_hap = build("final-read", config)
        final_result, final_pid = install_start("final-read", final_hap)
        config["newTag"] = final_result["value"]["newTag"]
        before_downgrade = cipher_hash("before-downgrade")
        config["phase"] = "downgrade0"
        old_hap = build("downgrade0", config)
        downgraded, downgrade_pid = install_start("downgrade0", old_hap)
        assert (
            downgraded["value"]["oldVersionKnownFailure"]
            and not downgraded["value"]["matchesFullExpected"]
            and downgraded["value"]["readOnly"]
        )
        after_downgrade = cipher_hash("after-downgrade-readonly")
        assert before_downgrade == after_downgrade
        save(
            "ciphertext-readonly-downgrade.json",
            dict(
                path=envelope,
                beforeSHA256=before_downgrade,
                afterSHA256=after_downgrade,
                bytesUnchanged=True,
                recordRewritten=False,
            ),
        )
        config["phase"] = "legacy-verify"
        restore_hap = build("legacy-verify", config)
        restored, restored_pid = install_start("legacy-verify", restore_hap)
        save(
            "verification.json",
            dict(
                status="PASS_REAL_PUBLISHED_0_TO_1_UPGRADE_KNOWN_0_DEFECT_AND_1_RESTORE",
                appId=APP,
                device=TARGET,
                api=23,
                nativeVersionSequence=[
                    "0.1.0-next.0",
                    "0.1.0-next.1",
                    "0.1.0-next.1",
                    "0.1.0-next.0",
                    "0.1.0-next.1",
                ],
                pids=[
                    baseline_pid,
                    upgrade_pid,
                    final_pid,
                    downgrade_pid,
                    restored_pid,
                ],
                baseline0=baseline,
                upgraded1=upgraded,
                finalStrict1=final_result,
                downgraded0=downgraded,
                restored1=restored,
                knownOldNulDefectObserved=True,
                oldVersionNulRoundtripPassed=False,
                actualPublishedNpm0Used=True,
                actualInstalledNpm1Used=True,
                oldCiphertextReadableBy1WithoutRewrite=True,
                newCiphertextStillReadableBy1AfterDowngrade=True,
                newSealVerifiedBy0=True,
                allEightNativeMethods=True,
                installedPublicSecuritySdk=True,
                realP256AndDigest=True,
                realFileSymlinkDirectoryInspection=True,
                generatedNativeHostUnmodified=True,
                dataCleared=False,
                uninstallUsed=False,
                claimReleaseRealmSupported=False,
                newNamespaceDenylistAdded=False,
                nativeBootDomainTest="actual source tests; generic JS does not access Boot/authority aliases",
                huksFaultInjectionVerified=False,
                hardwareBackedClaims=False,
                physicalDeviceVerified=False,
            ),
        )
        assert all(
            sha(row["file"]) == row["sha256"]
            for row in json.loads((out / "execution-inputs.json").read_text())["inputs"]
        )
        save(
            "execution-inputs-final.json",
            [dict(file=str(path.resolve()), sha256=sha(path)) for path in inputs],
        )
    except Exception as error:
        save("failure.json", dict(type=type(error).__name__, error=str(error)))
        raise
    finally:
        if started:
            device("cleanup-stop-app", "shell", "aa", "force-stop", APP, check=False)
            if reverse:
                device(
                    "cleanup-reverse",
                    "fport",
                    "rm",
                    "tcp:" + str(PORT) + " tcp:" + str(PORT),
                    check=False,
                )
            if emulator.poll() is None:
                emulator.send_signal(signal.SIGTERM)
                try:
                    emulator.wait(timeout=30)
                except subprocess.TimeoutExpired:
                    pass
            after = run("targets-after", [HDC, "list", "targets"], check=False)
            save(
                "cleanup.json",
                dict(
                    ownedLauncherPid=emulator.pid,
                    launcherExitCode=emulator.poll(),
                    ownedTargetOffline=TARGET not in after,
                    instancePreserved=(
                        OWNED / "instances/Foundation_H18_API23_R1"
                    ).is_dir(),
                    applicationDataDeleted=False,
                    otherApplicationsUninstalled=False,
                    otherDevicesStopped=False,
                ),
            )
        if server:
            server.shutdown()
            server.server_close()
        paths = [
            path
            for path in out.rglob("*")
            if path.is_file() and path.name != "SHA256SUMS"
        ]
        (out / "SHA256SUMS").write_text(
            "".join(
                sha(path) + "  " + str(path.relative_to(out)) + "\n"
                for path in sorted(paths)
            )
        )


if __name__ == "__main__":
    main()
