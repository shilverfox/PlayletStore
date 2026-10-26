#!/usr/bin/env python3
"""Real RN/HUKS Session first/cold on owned API23 emulator; explicit fixture auth.
Never wipes/uninstalls applications; stops only the emulator started by this driver.
"""
import argparse, hashlib, http.server, json, pathlib, signal, subprocess, threading, time

ROOT = pathlib.Path(__file__).resolve().parents[2]
DE = pathlib.Path("/Applications/DevEco-Studio.app/Contents")
HDC = DE / "sdk/default/openharmony/toolchains/hdc"
EMU = DE / "tools/emulator/Emulator"
OWNED = pathlib.Path.home() / ".cache/foundation-harmony-owned"
TARGET = "127.0.0.1:12084"
PORT = 38089
sha = lambda p: hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--build", type=pathlib.Path, required=True)
    p.add_argument("--out", type=pathlib.Path, required=True)
    a = p.parse_args()
    build = a.build.resolve()
    out = a.out.resolve()
    out.mkdir(parents=True, exist_ok=False)
    commands = []
    rows = []
    phase = "first"
    lock = threading.Lock()
    server = None
    emulator = None
    reverse = False
    app = None

    def save(name, x):
        (out / name).write_text(json.dumps(x, indent=2) + "\n")

    def run(name, args, check=True, timeout=45):
        start = time.time()
        try:
            r = subprocess.run(
                list(map(str, args)), capture_output=True, text=True, timeout=timeout
            )
            code, stdout, stderr = r.returncode, r.stdout, r.stderr
        except subprocess.TimeoutExpired as e:
            code = 124
            stdout = e.stdout or b""
            stderr = e.stderr or b""
            stdout = (
                stdout.decode(errors="replace") if isinstance(stdout, bytes) else stdout
            )
            stderr = (
                stderr.decode(errors="replace") if isinstance(stderr, bytes) else stderr
            )
        (out / (name + ".log")).write_text(stdout + "\nSTDERR:\n" + stderr)
        commands.append(
            dict(
                name=name, argv=list(map(str, args)), exitCode=code, startedAtUnix=start
            )
        )
        save("commands.json", commands)
        if check and code:
            raise RuntimeError(name + " exit " + str(code))
        return stdout

    def device(name, *args, **kw):
        return run(name, [HDC, "-t", TARGET, *args], **kw)

    def wait(index, kind, seconds=70):
        deadline = time.time() + seconds
        while time.time() < deadline:
            with lock:
                current = list(rows[index:])
            errors = [r for r in current if r["kind"] == "error"]
            if errors:
                raise RuntimeError("RN probe " + json.dumps(errors))
            found = next((r for r in current if r["kind"] == kind), None)
            if found:
                return found
            time.sleep(0.2)
        raise RuntimeError("Timeout " + kind)

    def capture(label):
        for command, ext in [("dumpLayout", "json"), ("screenCap", "jpeg")]:
            remote = "/data/local/tmp/session-" + label + "." + ext
            device(label + "-" + command, "shell", "uitest", command, "-p", remote)
            device(
                label + "-" + command + "-recv",
                "file",
                "recv",
                remote,
                out / (label + "." + ext),
            )

    def snapshot(label):
        base = "/data/app/el2/100/base/" + app
        listing = device(
            label + "-files",
            "shell",
            "find " + base + " -maxdepth 9 -type f",
            check=False,
        )
        owned = [
            x.strip()
            for x in listing.splitlines()
            if x.startswith(base + "/")
            and ("foundation-session-v2/" in x or "/foundation-boot/ledger.json" in x)
        ]
        # Only opaque ledger/WAL and installation identifier: never export HUKS key material.
        results = []
        for index, path in enumerate(owned):
            if path.endswith(".lock"):
                continue
            target = out / (label + "-opaque-" + str(index) + ".json")
            device(
                label + "-recv-" + str(index), "file", "recv", path, target, check=False
            )
            if target.exists():
                results.append(
                    dict(
                        devicePath=path,
                        file=target.name,
                        bytes=target.stat().st_size,
                        sha256=sha(target),
                    )
                )
        save(label + "-opaque-inputs.json", results)
        return results

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            data = json.dumps(dict(phase=phase)).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_POST(self):
            count = int(self.headers.get("Content-Length", 0))
            assert 0 < count < 262144
            row = json.loads(self.rfile.read(count))
            row["hostReceivedAtUnix"] = time.time()
            with lock:
                rows.append(row)
                save("records.json", rows)
            self.send_response(200)
            self.send_header("Content-Length", "0")
            self.end_headers()

    try:
        product = json.loads((build / "session-probe-product.json").read_text())
        inputs = json.loads((build / "probe-inputs.json").read_text())
        app = inputs["configuration"]["appId"]
        assert app.startswith("org.foundation.sessionprobe")
        assert sha(product["hap"]) == product["sha256"]
        save(
            "execution-inputs.json",
            dict(
                driver=dict(path=str(pathlib.Path(__file__)), sha256=sha(__file__)),
                build=str(build),
                product=product,
                probeSHA256=inputs["probeSHA256"],
                hostCompositionSHA256=inputs["hostCompositionSHA256"],
                configuration=inputs["configuration"],
                fixtureAuthentication=True,
                nativePackageArchiveInstall=True,
                productionAuthNotProvided=True,
            ),
        )
        before = run("targets-before", [HDC, "list", "targets"])
        ps = run("processes-before", ["ps", "-axo", "pid=,comm="])
        assert TARGET not in before
        assert not any(
            "/tools/emulator/" in line or "qemu-system" in line
            for line in ps.splitlines()
        ), "Pre-existing emulator is preserved"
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
        log = (out / "emulator.log").open("w")
        emulator = subprocess.Popen(
            list(map(str, argv)),
            stdout=log,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
        log.close()
        save(
            "emulator-start.json",
            dict(pid=emulator.pid, argv=list(map(str, argv)), wiped=False),
        )
        for n in range(50):
            targets = run("targets-wait-" + str(n), [HDC, "list", "targets"], False)
            if TARGET in targets:
                break
            if emulator.poll() is not None:
                raise RuntimeError("Owned emulator exited")
            time.sleep(2)
        else:
            raise RuntimeError("Owned target unavailable")
        device("device-api", "shell", "param", "get", "const.ohos.apiversion")
        device("device-version", "shell", "param", "get", "const.ohos.fullname")
        device("device-user", "shell", "id")
        prior = device("bundle-before", "shell", "bm", "dump", "-n", app, check=False)
        assert not (
            "bundleName" in prior and app in prior
        ), "App already installed; preserve its data and choose a new owned identity"
        result = device("install", "install", product["hap"], timeout=70)
        assert "success" in result.lower()
        device("bundle-installed", "shell", "bm", "dump", "-n", app)
        device("reverse", "rport", "tcp:" + str(PORT), "tcp:" + str(PORT))
        reverse = True
        finals = []
        pids = []
        opaque = []
        for current in ["first", "cold"]:
            phase = current
            index = len(rows)
            device(
                current + "-start",
                "shell",
                "aa",
                "start",
                "-a",
                "EntryAbility",
                "-b",
                app,
            )
            wait(index, "attached")
            pid = device(current + "-pid", "shell", "pidof", app).strip()
            assert pid, "Attached RN process must have a PID"
            pids.append(pid)
            try:
                complete = wait(index, "complete")
            except Exception:
                device(
                    current + "-hilog-failure",
                    "shell",
                    "hilog",
                    "-x",
                    "-P",
                    pid,
                    check=False,
                )
                capture(current + "-failure")
                raise
            capture(current)
            opaque.append(snapshot(current))
            device(current + "-hilog", "shell", "hilog", "-x", "-P", pid, check=False)
            finals.append(complete)
            device(current + "-stop", "shell", "aa", "force-stop", app)
            time.sleep(1)
        first, cold = finals
        assert pids[0] and pids[1] and pids[0] != pids[1]
        assert (
            first["value"]["final"]["fence"]["installation"]
            == cold["value"]["initial"]["fence"]["installation"]
        )
        assert (
            first["value"]["final"]["fence"]["bootId"]
            != cold["value"]["initial"]["fence"]["bootId"]
        )
        assert (
            first["value"]["final"]["accountId"]
            == cold["value"]["initial"]["accountId"]
            == "runtime-account-A"
        )
        save(
            "verification.json",
            dict(
                status="PASS_REAL_API23_SESSION_FIRST_COLD_IMAGE_DEBUG_FIVE_DOMAIN_CLEANUP",
                api=23,
                appId=app,
                pids=pids,
                finals=finals,
                opaqueLedgerSnapshots=opaque,
                sameInstallAndHap=True,
                dataCleared=False,
                fixtureAuthentication=True,
                productionAuthNotProvided=True,
                externalTransportNotExercised=True,
                privateImageDecoderNotExercised=True,
                physicalDevice=False,
            ),
        )
    except Exception as e:
        save("failure.json", dict(type=type(e).__name__, error=str(e)))
        raise
    finally:
        if emulator:
            if app:
                device("cleanup-stop", "shell", "aa", "force-stop", app, check=False)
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
            targets = run("targets-after", [HDC, "list", "targets"], False)
            save(
                "cleanup.json",
                dict(
                    ownedPid=emulator.pid,
                    launcherExitCode=emulator.poll(),
                    ownedTargetOffline=TARGET not in targets,
                    instancePreserved=(
                        OWNED / "instances/Foundation_H18_API23_R1"
                    ).is_dir(),
                    applicationDataPreserved=app,
                    uninstalled=False,
                    dataCleared=False,
                    otherDevicesStopped=False,
                ),
            )
        if server:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    main()
