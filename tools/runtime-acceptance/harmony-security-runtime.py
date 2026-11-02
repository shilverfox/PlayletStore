#!/usr/bin/env python3
"""Run captured-old -> final binary HAR -> old HUKS same-install compatibility.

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
                ROOT / "tools/runtime-acceptance/harmony-security-build.py",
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
        builder = ROOT / "tools/runtime-acceptance/harmony-security-build.py"
        inputs = [
            driver,
            builder,
            probe,
            args.prepare_evidence / "execution-inputs.json",
            work / "prepared.json",
            work / "inputs/native-security.har",
            work / "inputs/legacy-security.har",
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
                (
                    "const c=require('node:crypto');const{privateKey,publicKey}=c.generateKeyPairSync('ec',"
                    "{namedCurve:'prime256v1'});const payload='Harmony Security runtime verification';"
                    "console.log(JSON.stringify({payload,publicKey:publicKey.export({type:'spki',format:'der'}).toString('base64'),"
                    "signature:c.sign('sha256',Buffer.from(payload),privateKey).toString('base64'),"
                    "sha256:c.createHash('sha256').update('abc').digest('hex'),size:3,"
                    "handle:'staging/security-runtime/fixture.txt',symlinkHandle:'staging/security-runtime/link.txt',"
                    "directoryHandle:'staging/security-runtime/dir'}));"
                ),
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
            phase="legacy-write",
            namespace="security-" + str(time.time_ns()),
            scope=scope("state"),
            otherScope=scope("other"),
            missingScope=scope("missing"),
            fixture=fixture,
        )
        legacy_hap = build("legacy-write", config)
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
        if "bundleName" in before and APP in before:
            raise RuntimeError(
                "Dedicated application already exists, preserve and coordinate instead of resetting"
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
        install = device("install-legacy-write", "install", legacy_hap, timeout=60)
        assert "success" in install.lower()
        device(
            "start-legacy-write",
            "shell",
            "aa",
            "start",
            "-a",
            "EntryAbility",
            "-b",
            APP,
        )
        legacy_result = complete("legacy-write")
        legacy_pid = device("pid-legacy-write", "shell", "pidof", APP).strip()
        capture("legacy-write")
        device("bundle-after-legacy-write", "shell", "bm", "dump", "-n", APP)
        device("stop-legacy-write", "shell", "aa", "force-stop", APP)
        # Shell creates only public test fixture objects, never HUKS/secure records.
        # These are real file/symlink/directory objects, not missing-file substitutes.
        base = (
            "/data/app/el2/100/base/"
            + APP
            + "/files/foundation/staging/security-runtime"
        )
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
        device("create-real-public-fixture", "shell", fixture_command)
        device(
            "secure-envelope-before-upgrade",
            "shell",
            "ls -l /data/app/el2/100/base/" + APP + "/files/foundation-secure",
            check=False,
        )
        config.update(phase="final-read", legacyTag=legacy_result["value"]["legacyTag"])
        final_hap = build("final-read", config)
        install = device("install-final-read", "install", final_hap, timeout=60)
        assert "success" in install.lower()
        device("bundle-after-final-install", "shell", "bm", "dump", "-n", APP)
        device(
            "start-final-read", "shell", "aa", "start", "-a", "EntryAbility", "-b", APP
        )
        final_result = complete("final-read")
        final_pid = device("pid-final-read", "shell", "pidof", APP).strip()
        capture("final-read")
        device("hilog-final-read", "shell", "hilog", "-x", "-P", final_pid, check=False)
        device("stop-final-read", "shell", "aa", "force-stop", APP)
        config.update(phase="legacy-verify", newTag=final_result["value"]["newTag"])
        backward_hap = build("legacy-verify", config)
        install = device("install-legacy-verify", "install", backward_hap, timeout=60)
        assert "success" in install.lower()
        device(
            "start-legacy-verify",
            "shell",
            "aa",
            "start",
            "-a",
            "EntryAbility",
            "-b",
            APP,
        )
        backward_result = complete("legacy-verify")
        backward_pid = device("pid-legacy-verify", "shell", "pidof", APP).strip()
        capture("legacy-verify")
        device("bundle-after-legacy-verify", "shell", "bm", "dump", "-n", APP)
        save(
            "verification.json",
            dict(
                status="PASS_REAL_RN_HUKS_OLD_FINAL_OLD_SAME_INSTALL",
                appId=APP,
                device=TARGET,
                api=23,
                legacyPid=legacy_pid,
                finalPid=final_pid,
                backwardPid=backward_pid,
                realCredentialReadWriteDelete=True,
                oldCiphertextReadableByNewHar=True,
                oldSealVerifiableByNewHar=True,
                newCiphertextReadableByOldSource=True,
                newSealVerifiableByOldSource=True,
                allEightNativeMethods=True,
                installedPublicSecuritySdk=True,
                realP256AndDigest=True,
                realFileSymlinkDirectoryInspection=True,
                generatedNativeHostUnmodified=True,
                legacyWrite=legacy_result,
                finalRead=final_result,
                legacyVerify=backward_result,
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
