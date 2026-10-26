#!/usr/bin/env python3
"""Owned-emulator real RN/HUKS Boot first/cold and same-install old source -> fixed HAR."""
import argparse, hashlib, http.server, json, pathlib, signal, subprocess, threading, time, zipfile

ROOT = pathlib.Path(__file__).resolve().parents[2]
DE = pathlib.Path("/Applications/DevEco-Studio.app/Contents")
HDC = DE / "sdk/default/openharmony/toolchains/hdc"
EMU = DE / "tools/emulator/Emulator"
OWNED = pathlib.Path.home() / ".cache/foundation-harmony-owned"
TARGET = "127.0.0.1:12084"
NAME = "Foundation_H18_API23_R1"
PORT = 38085
sha = lambda p: hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--products", type=pathlib.Path, required=True)
    p.add_argument("--out", type=pathlib.Path, required=True)
    a = p.parse_args()
    out = a.out.resolve()
    out.mkdir(parents=True, exist_ok=False)
    commands = []
    rows = []
    controls = {}
    lock = threading.Lock()
    server = None
    emulator = None
    reverse = False
    apps = []
    counter = 0

    def save(name, x):
        q = out / name
        q.parent.mkdir(parents=True, exist_ok=True)
        q.write_text(json.dumps(x, indent=2) + "\n")

    def run(name, args, check=True, timeout=45):
        began = time.time()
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
                name=name, argv=list(map(str, args)), exitCode=code, startedAtUnix=began
            )
        )
        save("commands.json", commands)
        if check and code:
            raise RuntimeError(name + " exit " + str(code))
        return stdout

    def device(name, *args, **kw):
        return run(name, [HDC, "-t", TARGET, *args], **kw)

    def records():
        with lock:
            return list(rows)

    def wait(identity, index, kind, predicate=lambda r: True, seconds=45):
        until = time.time() + seconds
        while time.time() < until:
            rs = [r for r in records()[index:] if r["identity"] == identity]
            errors = [r for r in rs if r["kind"] == "probe-error"]
            if errors:
                raise RuntimeError("Probe " + identity + " " + json.dumps(errors))
            found = next((r for r in rs if r["kind"] == kind and predicate(r)), None)
            if found:
                return found
            time.sleep(0.2)
        raise RuntimeError("Timeout " + identity + " " + kind)

    def action(identity, name, **extra):
        nonlocal counter
        counter += 1
        cmd = dict(id=str(counter), action=name, **extra)
        index = len(records())
        controls[identity] = cmd
        save("controls.json", controls)
        return wait(
            identity, index, "complete", lambda r: r["value"]["id"] == str(counter)
        )

    def capture(label, app):
        device(label + "-pid", "shell", "pidof", app, check=False)
        for command, ext in [("dumpLayout", "json"), ("screenCap", "jpeg")]:
            remote = "/data/local/tmp/boot-" + label + "." + ext
            device(label + "-" + command, "shell", "uitest", command, "-p", remote)
            device(
                label + "-" + command + "-recv",
                "file",
                "recv",
                remote,
                out / (label + "." + ext),
            )

    def start(label, identity):
        controls[identity] = {}
        index = len(records())
        app = "org.foundation.bootconsumer" + identity
        device(
            label + "-start", "shell", "aa", "start", "-a", "EntryAbility", "-b", app
        )
        ready = wait(identity, index, "ready")
        pid = device(label + "-pid", "shell", "pidof", app).strip()
        assert pid
        return ready, pid

    def stop(label, identity):
        app = "org.foundation.bootconsumer" + identity
        device(label + "-force-stop", "shell", "aa", "force-stop", app)
        time.sleep(1)
        assert not device(
            label + "-pid-stopped", "shell", "pidof", app, check=False
        ).strip()

    def ledger(label, app, path=None):
        if path is None:
            root = "/data/app/el2/100/base/" + app
            text = device(
                label + "-find-ledger",
                "shell",
                "find " + root + " -maxdepth 8 -type f -name ledger.json",
            )
            paths = [
                l.strip()
                for l in text.splitlines()
                if l.startswith(root + "/")
                and l.endswith("/foundation-boot/ledger.json")
            ]
            assert len(paths) == 1, paths
            path = paths[0]
        local = out / (label + "-ledger.json")
        device(label + "-ledger-recv", "file", "recv", path, local)
        d = json.loads(local.read_text())
        assert set(d) == {"payload", "tag"}
        payload = json.loads(d["payload"])
        assert payload["schemaVersion"] == 1
        row = dict(
            path=path,
            sha256=sha(local),
            bytes=local.stat().st_size,
            payload=payload,
            tagBytes=len(d["tag"]),
        )
        save(label + "-ledger-report.json", row)
        return row

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            identity = self.path.split("identity=")[-1]
            data = json.dumps(controls.get(identity, {})).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_POST(self):
            n = int(self.headers.get("Content-Length", 0))
            assert 0 < n < 262144
            row = json.loads(self.rfile.read(n))
            row["hostReceivedAtUnix"] = time.time()
            with lock:
                rows.append(row)
                save("records.json", rows)
            self.send_response(200)
            self.send_header("Content-Length", "0")
            self.end_headers()

    try:
        products = json.loads(a.products.read_text())
        assert len(products) == 4
        for product in products:
            assert sha(product["hap"]) == product["sha256"]
        source = [
            pathlib.Path(__file__).resolve(),
            ROOT / "tools/runtime-acceptance/harmony-boot-probe.js",
            a.products.resolve(),
        ]
        save(
            "execution-inputs.json",
            dict(
                files=[
                    dict(path=str(p), sha256=sha(p), bytes=p.stat().st_size)
                    for p in source
                ],
                products=products,
                testOnlyProbe=True,
                nativeBootNpmSourceInstall=False,
                noSessionClaim=True,
            ),
        )
        before = run("targets-before", [HDC, "list", "targets"])
        ps = run("processes-before", ["ps", "-axo", "pid=,comm="])
        assert TARGET not in before
        assert not any(
            "/tools/emulator/" in l or "qemu-system" in l for l in ps.splitlines()
        ), "Pre-existing emulator preserved"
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
        save(
            "boot.json",
            dict(pid=emulator.pid, argv=list(map(str, argv)), dataReset=False),
        )
        for n in range(45):
            targets = run(
                "targets-wait-" + str(n), [HDC, "list", "targets"], check=False
            )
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
        device("hdc-reverse", "rport", "tcp:" + str(PORT), "tcp:" + str(PORT))
        reverse = True
        results = []
        for identity in ["alpha", "beta"]:
            app = "org.foundation.bootconsumer" + identity
            prior = device(
                identity + "-bundle-before",
                "shell",
                "bm",
                "dump",
                "-n",
                app,
                check=False,
            )
            assert not (
                "bundleName" in prior and app in prior
            ), "App already exists: preserve and coordinate"
            old = next(p for p in products if p["label"] == identity + "-old")
            new = next(p for p in products if p["label"] == identity + "-new")
            apps.append(app)
            result = device(
                identity + "-install-old", "install", old["hap"], timeout=70
            )
            assert "success" in result.lower()
            device(identity + "-bundle-old", "shell", "bm", "dump", "-n", app)
            first, pid1 = start(identity + "-first", identity)
            firstDone = action(identity, "old-first")
            capture(identity + "-first", app)
            firstLedger = ledger(identity + "-first", app)
            stop(identity + "-first", identity)
            cold, pid2 = start(identity + "-old-cold", identity)
            assert (
                pid1 != pid2
                and cold["value"]["state"]["bootId"]
                != first["value"]["state"]["bootId"]
            )
            pending = action(identity, "old-journal")
            capture(identity + "-old-pending", app)
            oldLedger = ledger(identity + "-old-pending", app, firstLedger["path"])
            journal = oldLedger["payload"][
                "healthCommit" if identity == "alpha" else "policyCancellation"
            ]
            assert journal and journal["status"] == "pending"
            assert (
                oldLedger["payload"]["releaseFailures"]
                == firstLedger["payload"]["releaseFailures"]
            )
            stop(identity + "-old-pending", identity)
            preinstall = ledger(identity + "-before-upgrade", app, firstLedger["path"])
            result = device(
                identity + "-install-new", "install", new["hap"], timeout=70
            )
            assert "success" in result.lower()
            device(identity + "-bundle-upgraded", "shell", "bm", "dump", "-n", app)
            installed = ledger(
                identity + "-after-upgrade-before-start", app, firstLedger["path"]
            )
            assert (
                installed["sha256"] == preinstall["sha256"]
            ), "Normal install modified ledger before native startup"
            upgraded, pid3 = start(identity + "-upgraded", identity)
            assert pid3 != pid2
            afterBegin = ledger(identity + "-new-before-ack", app, firstLedger["path"])
            assert (
                afterBegin["payload"]["releaseFailures"]
                == oldLedger["payload"]["releaseFailures"]
            )
            assert (
                afterBegin["payload"]["healthCommit"]
                == oldLedger["payload"]["healthCommit"]
            )
            assert (
                afterBegin["payload"]["policyCancellation"]
                == oldLedger["payload"]["policyCancellation"]
            )
            assert afterBegin["payload"]["binaryId"] != oldLedger["payload"]["binaryId"]
            verified = action(identity, "new-verify", oldBootId=journal["bootId"])
            exercised = action(identity, "new-exercise")
            capture(identity + "-new-exercised", app)
            newLedger = ledger(identity + "-new-exercised", app, firstLedger["path"])
            stop(identity + "-new-exercised", identity)
            coldNew, pid4 = start(identity + "-new-cold", identity)
            assert pid4 != pid3
            final = action(
                identity,
                "new-cold",
                previousBootId=upgraded["value"]["state"]["bootId"],
            )
            capture(identity + "-new-cold", app)
            finalLedger = ledger(identity + "-new-cold", app, firstLedger["path"])
            device(identity + "-hilog", "shell", "hilog", "-x", "-P", pid4, check=False)
            stop(identity + "-done", identity)
            methodNames = {
                r["value"]["name"]
                for r in records()
                if r["identity"] == identity
                and r["implementation"] == "new"
                and r["kind"] == "call"
            }
            expected = set(first["value"]["methods"])
            assert methodNames == expected, (methodNames, expected)
            result = dict(
                identity=identity,
                appId=app,
                pids=[pid1, pid2, pid3, pid4],
                first=first,
                coldOld=cold,
                upgraded=upgraded,
                coldNew=coldNew,
                verified=verified,
                exercised=exercised,
                final=final,
                oldPendingJournal=journal,
                rawLedgerBytesUnchangedAcrossInstall=installed["sha256"]
                == preinstall["sha256"],
                releaseFailuresPreservedAcrossVersionChange=True,
                journalPreservedAcrossVersionChange=True,
                hostFailuresResetOnVersionChange="expected original rotate semantics",
                all11NewNativeMethodsActuallyCalled=sorted(methodNames),
                ledgerPath=firstLedger["path"],
                noDataClear=True,
            )
            results.append(result)
            save("results.json", results)
        save(
            "verification.json",
            dict(
                status="PASS_TWO_REAL_RN_BOOT_IDENTITIES_FIRST_COLD_AND_SAME_INSTALL_OLD_TO_FIXED_HAR",
                device=TARGET,
                api=23,
                results=results,
                binaryOnlyNativeBootProof=True,
                nativeBootNpmArchiveInstall=False,
                capturedOldBootAndPolicyUnchanged=True,
                oldErrorAdapterDifference="Uses canonical NativeSecurity default factory instead of host HTTP Error identity; persistence/domain and policy core unchanged.",
                sessionProvided=False,
                physicalDevice=False,
                formalSigning=False,
                noKeysExported=True,
                ledgerIsAuthenticatedEnvelopeNotClaimedEncrypted=True,
            ),
        )
    except Exception as e:
        save("failure.json", dict(type=type(e).__name__, error=str(e)))
        raise
    finally:
        if emulator:
            for app in apps:
                device(
                    "cleanup-stop-" + app.split(".")[-1],
                    "shell",
                    "aa",
                    "force-stop",
                    app,
                    check=False,
                )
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
            targets = run("targets-after", [HDC, "list", "targets"], check=False)
            save(
                "cleanup.json",
                dict(
                    ownedPid=emulator.pid,
                    launcherExitCode=emulator.poll(),
                    ownedTargetOffline=TARGET not in targets,
                    instancePreserved=(OWNED / "instances" / NAME).is_dir(),
                    appsDataPreserved=apps,
                    uninstalled=False,
                    dataCleared=False,
                    otherDevicesStopped=False,
                ),
            )
        if server:
            server.shutdown()
            server.server_close()
        save(
            "driver-final.json",
            dict(path=str(pathlib.Path(__file__).resolve()), sha256=sha(__file__)),
        )


if __name__ == "__main__":
    main()
