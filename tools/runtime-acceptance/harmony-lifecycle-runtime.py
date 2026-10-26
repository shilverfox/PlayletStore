#!/usr/bin/env python3
"""Real OS/RN Lifecycle runtime for the frozen .3 generated Harmony thin host.
Only the owned simulator is started/stopped. Application and instance data persist.
"""
import argparse, hashlib, http.server, json, pathlib, re, signal, subprocess, threading, time, zipfile

ROOT = pathlib.Path(__file__).resolve().parents[2]
DE = pathlib.Path("/Applications/DevEco-Studio.app/Contents")
HDC = DE / "sdk/default/openharmony/toolchains/hdc"
EMU = DE / "tools/emulator/Emulator"
OWNED = pathlib.Path.home() / ".cache/foundation-harmony-owned"
TARGET = "127.0.0.1:12084"
NAME = "Foundation_H18_API23_R1"
APP = "org.foundation.lifecycleconsumer"
PORT = 38064
sha = lambda p: hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--hap", type=pathlib.Path, required=True)
    parser.add_argument("--build-evidence", type=pathlib.Path, required=True)
    parser.add_argument("--out", type=pathlib.Path, required=True)
    parser.add_argument("--reuse-prior-run", type=pathlib.Path)
    a = parser.parse_args()
    out = a.out.resolve()
    out.mkdir(parents=True, exist_ok=False)
    commands = []
    rows = []
    control = {"action": "idle"}
    lock = threading.Lock()
    emulator = None
    server = None
    started = False
    reverse = False

    def save(name, value):
        (out / name).write_text(json.dumps(value, indent=2) + "\n")

    def run(name, argv, check=True, timeout=35):
        began = time.time()
        try:
            p = subprocess.run(
                list(map(str, argv)), capture_output=True, text=True, timeout=timeout
            )
            code, stdout, stderr = p.returncode, p.stdout, p.stderr
        except subprocess.TimeoutExpired as e:
            code = 124
            stdout = e.stdout or b""
            stderr = e.stderr or b""
            if isinstance(stdout, bytes):
                stdout = stdout.decode(errors="replace")
            if isinstance(stderr, bytes):
                stderr = stderr.decode(errors="replace")
        (out / (name + ".log")).write_text(stdout + "\nSTDERR:\n" + stderr)
        commands.append(
            dict(
                name=name, argv=list(map(str, argv)), exitCode=code, startedAtUnix=began
            )
        )
        save("commands.json", commands)
        if code and check:
            raise RuntimeError(name + " exit " + str(code))
        return stdout

    def device(name, *args, **kwargs):
        return run(name, [HDC, "-t", TARGET, *args], **kwargs)

    def records():
        with lock:
            return list(rows)

    def wait(pred, label, seconds=35):
        deadline = time.time() + seconds
        while time.time() < deadline:
            current = records()
            bad = [r for r in current if r.get("kind") == "probe-error"]
            if bad:
                raise RuntimeError("JS probe error: " + json.dumps(bad))
            result = pred(current)
            if result:
                return result
            time.sleep(0.2)
        raise RuntimeError("Timed out waiting " + label)

    def capture(phase):
        device(phase + "-pid", "shell", "pidof", APP, check=False)
        for kind, extension, command in [
            ("layout", "json", "dumpLayout"),
            ("screen", "jpeg", "screenCap"),
        ]:
            remote = "/data/local/tmp/lifecycle-" + phase + "." + extension
            device(phase + "-" + kind, "shell", "uitest", command, "-p", remote)
            device(
                phase + "-" + kind + "-recv",
                "file",
                "recv",
                remote,
                out / (phase + "." + extension),
            )

    def setaction(action):
        control["action"] = action
        save("control.json", dict(action=action, at=time.time()))

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            if self.path != "/control":
                self.send_error(404)
                return
            data = json.dumps(control).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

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
            except ValueError:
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
        before = run("targets-before", [HDC, "list", "targets"])
        ps = run("processes-before", ["ps", "-axo", "pid=,comm="])
        owned = [
            x for x in ps.splitlines() if "/tools/emulator/" in x or "qemu-system" in x
        ]
        if TARGET in before or owned:
            raise RuntimeError("Pre-existing emulator, preserve and coordinate")
        build = json.loads((a.build_evidence / "probe-product.json").read_text())
        assert sha(a.hap) == build["hap"]["sha256"]
        assert build["generatedNativeUnchanged"]
        with zipfile.ZipFile(a.hap) as z:
            module = json.loads(z.read("module.json"))
            bundle = z.read("resources/rawfile/bundle.harmony.js")
            assert module["app"]["bundleName"] == APP
        inputs = [
            a.hap.resolve(),
            pathlib.Path(__file__).resolve(),
            ROOT / "tools/runtime-acceptance/lifecycle-probe.js",
            a.build_evidence / "execution-inputs.json",
            a.build_evidence / "generated-native-start.json",
            a.build_evidence / "generated-native-end.json",
        ]
        save(
            "execution-inputs.json",
            dict(
                inputs=[
                    dict(file=str(p), bytes=p.stat().st_size, sha256=sha(p))
                    for p in inputs
                ],
                bundle=dict(
                    member="resources/rawfile/bundle.harmony.js",
                    bytes=len(bundle),
                    sha256=hashlib.sha256(bundle).hexdigest(),
                ),
                module=module,
                testOnlyJsProbe=True,
                nativeHostModified=False,
                buildEvidence=str(a.build_evidence.resolve()),
                noNativeEventSynthesized=True,
            ),
        )
        server = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        argv = [
            EMU,
            "-start",
            NAME,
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
        started = True
        save(
            "boot.json",
            dict(pid=emulator.pid, argv=list(map(str, argv)), dataReset=False),
        )
        for attempt in range(45):
            targets = run(
                "targets-wait-" + str(attempt), [HDC, "list", "targets"], check=False
            )
            if TARGET in targets:
                break
            if emulator.poll() is not None:
                raise RuntimeError("Emulator exited")
            time.sleep(2)
        else:
            raise RuntimeError("Owned target offline")
        device("device-api", "shell", "param", "get", "const.ohos.apiversion")
        device("device-version", "shell", "param", "get", "const.ohos.fullname")
        old = device("bundle-before", "shell", "bm", "dump", "-n", APP, check=False)
        exists = "bundleName" in old and APP in old
        if exists and not a.reuse_prior_run:
            raise RuntimeError("App already installed, preserve data and coordinate")
        if a.reuse_prior_run:
            prior = json.loads(
                (a.reuse_prior_run / "execution-inputs.json").read_text()
            )
            assert prior["inputs"][0]["sha256"] == sha(a.hap)
            assert (
                "success"
                in (a.reuse_prior_run / "install-probe.log").read_text().lower()
            )
            save(
                "reuse-installed.json",
                dict(
                    priorRun=str(a.reuse_prior_run.resolve()),
                    priorInstalledHapSHA256=sha(a.hap),
                    bundlePresent=exists,
                    reinstalled=False,
                    dataCleared=False,
                ),
            )
            assert exists
        # Keep the pre-existing AppInfo consumer and its data untouched.
        device(
            "existing-appinfo-observation",
            "shell",
            "bm",
            "dump",
            "-n",
            "org.foundation.appinfoconsumer",
            check=False,
        )
        if not exists:
            result = device("install-probe", "install", a.hap, timeout=60)
            if "success" not in result.lower():
                raise RuntimeError("Normal install did not succeed")
        result = device("hdc-reverse", "rport", "tcp:" + str(PORT), "tcp:" + str(PORT))
        reverse = True
        device("first-start", "shell", "aa", "start", "-a", "EntryAbility", "-b", APP)
        firstReady = wait(
            lambda rs: next((r for r in rs if r["kind"] == "ready"), None),
            "first ready",
            45,
        )
        firstPid = device("first-pid", "shell", "pidof", APP).strip()
        capture("first-ready")
        device("abilities-before-home", "shell", "aa", "dump", "-a", check=False)
        baseline = len(records())
        device("background-one", "shell", "uitest", "uiInput", "keyEvent", "Home")
        time.sleep(3)
        device("abilities-home-one", "shell", "aa", "dump", "-a", check=False)
        capture("home-one")
        device("resume-one", "shell", "aa", "start", "-a", "EntryAbility", "-b", APP)
        wait(
            lambda rs: any(
                r["kind"] == "background-resource-release" for r in rs[baseline:]
            ),
            "OS background scope release after resume",
        )
        device("abilities-resumed", "shell", "aa", "dump", "-a", check=False)
        wait(
            lambda rs: any(
                r["kind"] == "sdk-observation"
                and r["value"].get("state", {}).get("appState") == "foreground"
                for r in rs[baseline:]
            ),
            "OS resumed SDK foreground",
        )
        setaction("checkpoint")
        checkpoint = wait(
            lambda rs: next((r for r in rs if r["kind"] == "checkpoint"), None),
            "checkpoint",
        )
        assert checkpoint["counts"]["backgroundReleases"] == 1
        assert checkpoint["value"]["sdkCurrent"]["appState"] == "foreground"
        capture("resumed")
        setaction("dispose")
        disposed = wait(
            lambda rs: next((r for r in rs if r["kind"] == "disposed"), None),
            "disposed",
        )
        assert disposed["counts"]["coordinatorRemoves"] == 1
        assert disposed["counts"]["backgroundReleases"] == 1
        assert disposed["counts"]["explicitReleases"] == 1
        index = len(records())
        device(
            "background-after-dispose", "shell", "uitest", "uiInput", "keyEvent", "Home"
        )
        time.sleep(3)
        device("abilities-home-two", "shell", "aa", "dump", "-a", check=False)
        capture("home-two")
        device(
            "resume-after-dispose",
            "shell",
            "aa",
            "start",
            "-a",
            "EntryAbility",
            "-b",
            APP,
        )
        wait(
            lambda rs: any(
                r["kind"] == "raw-native"
                and r["phase"] == "disposed"
                and r["value"].get("appState") == "background"
                for r in rs[index:]
            ),
            "raw background after dispose/resume",
        )
        wait(
            lambda rs: any(
                r["kind"] == "raw-native"
                and r["phase"] == "disposed"
                and r["value"].get("appState") == "foreground"
                for r in rs[index:]
            ),
            "raw foreground after dispose",
        )
        capture("after-dispose")
        setaction("stop")
        stopped = wait(
            lambda rs: next((r for r in rs if r["kind"] == "stopped"), None),
            "raw listener stopped",
        )
        assert stopped["counts"]["sdkAfterDispose"] == 0
        assert stopped["counts"]["rawAfterDispose"] >= 2
        assert stopped["counts"]["rawRemoves"] == 1
        firstRows = records()
        nativeRows = [r["value"] for r in firstRows if r["kind"] == "raw-native"]
        assert nativeRows
        processIds = {v["processId"] for v in nativeRows}
        realmIds = {v["realmId"] for v in nativeRows}
        assert len(processIds) == len(realmIds) == 1
        seq = [v["sequence"] for v in nativeRows]
        assert all(a < b for a, b in zip(seq, seq[1:]))
        assert firstReady["value"]["snapshot"]["processId"] in processIds
        assert firstReady["value"]["snapshot"]["realmId"] in realmIds
        setaction("idle")
        coldIndex = len(records())
        device("cold-force-stop", "shell", "aa", "force-stop", APP)
        time.sleep(1)
        device("cold-stopped-pid", "shell", "pidof", APP, check=False)
        device("cold-start", "shell", "aa", "start", "-a", "EntryAbility", "-b", APP)
        coldReady = wait(
            lambda rs: next((r for r in rs[coldIndex:] if r["kind"] == "ready"), None),
            "cold ready",
            45,
        )
        coldPid = device("cold-pid", "shell", "pidof", APP).strip()
        assert firstPid != coldPid
        assert (
            firstReady["value"]["snapshot"]["processId"]
            != coldReady["value"]["snapshot"]["processId"]
        )
        assert (
            firstReady["value"]["snapshot"]["realmId"]
            != coldReady["value"]["snapshot"]["realmId"]
        )
        capture("cold-ready")
        device("runtime-hilog", "shell", "hilog", "-x", "-P", coldPid, check=False)
        save(
            "verification.json",
            dict(
                status="PASS_REAL_OS_RN_LIFECYCLE_FINAL_INSTALLED_SDK",
                appId=APP,
                device=TARGET,
                api=23,
                firstPid=firstPid,
                coldPid=coldPid,
                firstReady=firstReady,
                coldReady=coldReady,
                checkpoint=checkpoint,
                disposed=disposed,
                stopped=stopped,
                firstNativeSequence=seq,
                sharedProcessId=list(processIds),
                sharedRealmId=list(realmIds),
                strictlyIncreasingNativeSequence=True,
                realOsBackgroundForeground=True,
                resourceBackgroundReleaseOnce=True,
                explicitDisposeOnce=True,
                noCoordinatorDeliveryAfterDispose=True,
                rawNativeEventsContinueAfterCoordinatorDispose=True,
                nativeHostUnmodified=True,
                sourceSingletonProof="generated native hashes plus unique compiled HAR module path; no separate lifecycle class/state implementation",
                jsRealmOnlyReloadVerified=False,
                physicalDeviceVerified=False,
                nativeUpgradeVerified=False,
            ),
        )
        save(
            "execution-inputs-final.json",
            [dict(file=str(p), sha256=sha(p)) for p in inputs],
        )
        assert all(
            x["sha256"] == sha(x["file"])
            for x in json.loads((out / "execution-inputs.json").read_text())["inputs"]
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
                    instancePreserved=(OWNED / "instances" / NAME).is_dir(),
                    applicationDataDeleted=False,
                    otherDevicesStopped=False,
                    appInfoConsumerUninstalled=False,
                ),
            )
        if server:
            server.shutdown()
            server.server_close()
        files = [p for p in out.rglob("*") if p.is_file() and p.name != "SHA256SUMS"]
        (out / "SHA256SUMS").write_text(
            "".join(
                sha(p) + "  " + str(p.relative_to(out)) + "\n" for p in sorted(files)
            )
        )


if __name__ == "__main__":
    main()
