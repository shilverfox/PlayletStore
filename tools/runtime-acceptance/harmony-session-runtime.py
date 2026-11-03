#!/usr/bin/env python3
"""Real RN/HUKS Session first/cold on owned API23 emulator; explicit fixture auth.
Never wipes/uninstalls applications; stops only the emulator started by this driver.
"""
import argparse, hashlib, http.server, json, pathlib, signal, subprocess, threading, time
from harmony_image_observer import (
    pattern_png,
    check_visual,
    validate_record,
    require_image_app_id,
    VISUALS,
)

ROOT = pathlib.Path(__file__).resolve().parents[2]
DE = pathlib.Path("/Applications/DevEco-Studio.app/Contents")
HDC = DE / "sdk/default/openharmony/toolchains/hdc"
EMU = DE / "tools/emulator/Emulator"
OWNED = pathlib.Path.home() / ".cache/foundation-harmony-owned"
TARGET = "127.0.0.1:12084"
PORT = 38089
sha = lambda p: hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()


def has_harmony_emulator(processes):
    # Android's separately owned qemu is not this driver's target. Never stop or
    # reuse any live DevEco instance, even when its HDC connection is not ready.
    return any(str(EMU.parent) + "/" in line for line in processes.splitlines())


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--build", type=pathlib.Path, required=True)
    p.add_argument("--out", type=pathlib.Path, required=True)
    p.add_argument("--image-probe", action="store_true")
    a = p.parse_args()
    build = a.build.resolve()
    out = a.out.resolve()
    out.mkdir(parents=True, exist_ok=False)
    commands = []
    rows = []
    phase = "first"
    lock = threading.Lock()
    image_started = set()
    image_release = {name: threading.Event() for name in ["slow-cancel", "slow-retire"]}
    visual_acks, visual_streak, visual_rows = {}, {}, []
    server = None
    emulator = None
    reverse = False
    app = None
    succeeded = False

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
            if a.image_probe:
                observe_visuals(current)
            errors = [r for r in current if r["kind"] == "error"]
            if errors:
                raise RuntimeError("RN probe " + json.dumps(errors))
            found = next((r for r in current if r["kind"] == kind), None)
            if found:
                return found
            time.sleep(0.2)
        raise RuntimeError("Timeout " + kind)

    def observe_visuals(current):
        for row in current:
            if row["kind"] != "visual-request":
                continue
            value = row["value"]
            name = value["name"]
            assert name in VISUALS and value["patterns"] == VISUALS[name]
            if visual_acks.get(name):
                continue
            index = sum(item["name"] == name for item in visual_rows)
            label = "image-" + name + "-" + str(index)
            remote = "/data/local/tmp/" + label + ".jpeg"
            device(label, "shell", "uitest", "screenCap", "-p", remote)
            shot = out / (label + ".jpeg")
            device(label + "-recv", "file", "recv", remote, shot)
            remote_layout = "/data/local/tmp/" + label + ".json"
            device(
                label + "-layout", "shell", "uitest", "dumpLayout", "-p", remote_layout
            )
            layout = out / (label + ".json")
            device(label + "-layout-recv", "file", "recv", remote_layout, layout)
            # Empty pixels only count while the real RN probe remains foreground.
            tree = json.loads(layout.read_text())
            assert "IMAGE SYSTEM PROBE" in json.dumps(
                tree
            ) or "image-system-probe-root" in json.dumps(
                tree
            ), "Probe viewport not observed"
            result = check_visual(shot, name, value["patterns"])
            visual_rows.append(
                dict(
                    name=name,
                    screenshot=shot.name,
                    sha256=sha(shot),
                    layoutSHA256=sha(layout),
                    **result
                )
            )
            visual_streak[name] = (
                visual_streak.get(name, 0) + 1 if result["passed"] else 0
            )
            # Require two actual frames, including release/retirement with the
            # original binding still mounted. No onLayout or JS success oracle.
            if visual_streak[name] >= 2:
                visual_acks[name] = True
            save("visual-evidence.json", visual_rows)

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
            if a.image_probe:
                hashed = device(
                    label + "-hash-" + str(index), "shell", "sha256sum", path
                ).strip()
                digest = hashed.split()[0]
                assert len(digest) == 64 and all(
                    c in "0123456789abcdef" for c in digest
                )
                results.append(
                    dict(devicePath=path, sha256=digest, opaqueBytesExported=False)
                )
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
        protocol_version = "HTTP/1.1"

        def log_message(self, *args):
            pass

        def do_GET(self):
            if a.image_probe and self.path in [
                "/pattern-a.png",
                "/pattern-b.png",
                "/slow-cancel.png",
                "/slow-retire.png",
            ]:
                if self.headers.get("X-Fixture-Account") not in [
                    "image-fixture-A",
                    "image-fixture-B",
                ]:
                    self.send_error(403)
                    return
                name = self.path[1:-4]
                if name in image_release:
                    with lock:
                        image_started.add(name)
                    if not image_release[name].wait(15):
                        self.send_error(408)
                        return
                data = pattern_png("b" if name == "pattern-b" else "a")
                self.send_response(200)
                self.send_header("Content-Type", "image/png")
            else:
                if self.path == "/control":
                    value = dict(phase=phase)
                elif (
                    a.image_probe
                    and self.path.startswith("/barrier/")
                    and self.path[9:] in VISUALS
                ):
                    value = dict(passed=visual_acks.get(self.path[9:], False))
                elif (
                    a.image_probe
                    and self.path.startswith("/network-state/")
                    and self.path[15:] in image_release
                ):
                    value = dict(started=self.path[15:] in image_started)
                else:
                    self.send_error(404)
                    return
                data = json.dumps(value).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError):
                pass

        def do_POST(self):
            if (
                a.image_probe
                and self.path.startswith("/release/")
                and self.path[9:] in image_release
            ):
                image_release[self.path[9:]].set()
                self.send_response(200)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            if self.path != "/records":
                self.send_error(404)
                return
            count = int(self.headers.get("Content-Length", 0))
            assert 0 < count < 262144
            row = json.loads(self.rfile.read(count))
            if a.image_probe:
                validate_record(row, inputs["configuration"]["run"])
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
        assert a.image_probe == (inputs.get("probeKind") == "controlled-image-system")
        app = inputs["configuration"]["appId"]
        assert app.startswith("org.foundation.sessionprobe")
        if a.image_probe:
            require_image_app_id(app)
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
        assert not has_harmony_emulator(
            ps
        ), "Pre-existing Harmony emulator is preserved"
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
        installed_before = "bundleName" in prior and app in prior
        assert (
            a.image_probe or not installed_before
        ), "App already installed; preserve its data and choose a new owned identity"
        if a.image_probe and installed_before:
            assert not device(
                "prior-pid", "shell", "pidof", app, check=False
            ).strip(), "Existing probe is live; inspect its pending operation before replacing it"
            prior_snapshot = snapshot("before-install")
        else:
            prior_snapshot = None
        result = device(
            "install",
            "install",
            *(["-r"] if a.image_probe else []),
            product["hap"],
            timeout=70
        )
        assert "success" in result.lower()
        device("bundle-installed", "shell", "bm", "dump", "-n", app)
        if prior_snapshot is not None:
            assert prior_snapshot == snapshot(
                "after-install"
            ), "Normal install must preserve all observed protected ledger bytes"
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
        if a.image_probe:
            assert cold["value"]["counts"]["restored"] > 0
            assert all(item["value"]["counts"]["rawPending"] == 0 for item in finals)
            assert set(visual_acks) == set(VISUALS) and all(visual_acks.values())
            first_installation = [
                x for x in opaque[0] if "installation" in x["devicePath"]
            ]
            cold_installation = [
                x for x in opaque[1] if "installation" in x["devicePath"]
            ]
            assert (
                first_installation and first_installation == cold_installation
            ), "Preserved native installation identifier required"
        else:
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
                status=(
                    "PASS_REAL_API23_SESSION2_CONTROLLED_IMAGE_DISPLAY_CANCEL_RETIRE_FIRST_COLD"
                    if a.image_probe
                    else "PASS_REAL_API23_SESSION_FIRST_COLD_IMAGE_DEBUG_FIVE_DOMAIN_CLEANUP"
                ),
                api=23,
                appId=app,
                pids=pids,
                finals=finals,
                opaqueLedgerSnapshots=opaque,
                sameInstallAndHap=True,
                dataCleared=False,
                fixtureAuthentication=True,
                productionAuthNotProvided=True,
                externalBusinessTransportNotExercised=True,
                loopbackImageTransportExercised=a.image_probe,
                privateImageDecoderNotExercised=not a.image_probe,
                controlledImageVisualSystemQualified=a.image_probe,
                source3Qualified=False,
                visualBarriers=list(visual_acks) if a.image_probe else [],
                physicalDevice=False,
            ),
        )
        succeeded = True
    except Exception as e:
        save("failure.json", dict(type=type(e).__name__, error=str(e)))
        raise
    finally:
        if emulator and a.image_probe and not succeeded:
            save(
                "cleanup-deferred.json",
                dict(
                    reason="Image probe failed or has unknown work; preserve process and owned instance for inspection",
                    ownedPid=emulator.pid,
                    appId=app,
                    dataCleared=False,
                    uninstalled=False,
                ),
            )
        if emulator and (not a.image_probe or succeeded):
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
