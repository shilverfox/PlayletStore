#!/usr/bin/env python3
"""Run the archived binary-HAR AppInfo consumer on the dedicated owned emulator.

No package/source/build changes, no data reset, no signature-policy changes.
Usage: python3 tools/runtime-acceptance/harmony-app-info.py --out /absolute/new/batch
"""
import argparse, hashlib, json, os, pathlib, re, signal, subprocess, tarfile, time, zipfile

ROOT = pathlib.Path(__file__).resolve().parents[2]
CONTENTS = pathlib.Path("/Applications/DevEco-Studio.app/Contents")
HDC = CONTENTS / "sdk/default/openharmony/toolchains/hdc"
EMU = CONTENTS / "tools/emulator/Emulator"
OWNED = pathlib.Path.home() / ".cache/foundation-harmony-owned"
TARGET = "127.0.0.1:12084"
APP = "org.foundation.appinfoconsumer"
NAME = "Foundation_H18_API23_R1"
BASE = ROOT / "artifacts/foundation-v2/native-app-info-harmony"
HAP = BASE / "independent-app-info-consumer-unsigned.hap"
HAR = BASE / "foundation-native-app-info-0.1.0-next.0.har"
ARCHIVE = (
    ROOT
    / "artifacts/foundation-v2/ios-scene/packages-final/foundation-native-app-info-0.1.0-next.0.tgz"
)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=pathlib.Path, required=True)
    args = parser.parse_args()
    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=False)
    commands = []
    process = None
    started = False

    def save(name, value):
        (out / name).write_text(json.dumps(value, indent=2) + "\n")

    def run(name, argv, check=True, timeout=40):
        began = time.time()
        try:
            p = subprocess.run(
                [str(x) for x in argv], capture_output=True, text=True, timeout=timeout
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
                name=name, argv=list(map(str, argv)), startedAtUnix=began, exitCode=code
            )
        )
        save("commands.json", commands)
        if check and code:
            raise RuntimeError(name + " failed: " + str(code))
        return stdout

    def device(name, *argv, **kwargs):
        return run(name, [HDC, "-t", TARGET, *argv], **kwargs)

    try:
        before = run("targets-before", [HDC, "list", "targets"])
        processes = run("processes-before", ["ps", "-axo", "pid=,comm="])
        exact = [
            l
            for l in processes.splitlines()
            if "/tools/emulator/" in l or "qemu-system" in l
        ]
        # Do not stop or attach to any pre-existing emulator at this port.
        if TARGET in before or any("/tools/emulator/Emulator" in l for l in exact):
            raise RuntimeError(
                "Pre-existing emulator detected; coordinate before running"
            )
        with tarfile.open(ARCHIVE) as tar, tarfile.open(HAR) as har:
            public = {
                n: tar.extractfile(n).read()
                for n in tar.getnames()
                if n.startswith("package/harmony/") and tar.getmember(n).isfile()
            }
            # HAR uses a package/ prefix in Harmony's standard archive.
            members = {
                n: har.extractfile(n).read()
                for n in har.getnames()
                if har.getmember(n).isfile()
            }
            comparisons = []
            for n, data in public.items():
                rel = n[len("package/") :]
                suffix = rel[len("harmony/") :]
                matches = [
                    v
                    for k, v in members.items()
                    if k == suffix or k == "package/" + suffix
                ]
                if suffix.endswith((".ets", ".h")):
                    if len(matches) != 1 or matches[0] != data:
                        raise RuntimeError("Frozen source/HAR mismatch: " + n)
                    comparisons.append(dict(file=n, sha256=sha(data), equal=True))
        with zipfile.ZipFile(HAP) as hap:
            module = json.loads(hap.read("module.json"))
            bundle = hap.read("resources/rawfile/bundle.harmony.js")
            if module["app"]["bundleName"] != APP:
                raise RuntimeError("Unexpected consumer identity")
            if b"FoundationAppInfo" not in bundle or b"getInfo" not in bundle:
                raise RuntimeError("Missing bridge invocation")
            save(
                "input-products.json",
                dict(
                    driver=dict(
                        file=str(pathlib.Path(__file__).resolve()),
                        sha256=sha(pathlib.Path(__file__).read_bytes()),
                    ),
                    products=[
                        dict(
                            file=str(p),
                            bytes=p.stat().st_size,
                            sha256=sha(p.read_bytes()),
                        )
                        for p in [HAP, HAR, ARCHIVE]
                    ],
                    bundle=dict(
                        member="resources/rawfile/bundle.harmony.js",
                        bytes=len(bundle),
                        sha256=sha(bundle),
                    ),
                    module=module,
                    sourceHarComparisons=comparisons,
                    testCopy=False,
                    modifiedProducts=False,
                    preexistingEmulators=exact,
                ),
            )
        config = OWNED / "instances" / NAME / "config.json"
        save(
            "owned-before.json",
            dict(
                config=str(config),
                configSha256=sha(config.read_bytes()) if config.exists() else None,
                instanceExisted=(OWNED / "instances" / NAME).is_dir(),
                dataReset=False,
            ),
        )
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
        with (out / "emulator.log").open("w") as log:
            process = subprocess.Popen(
                list(map(str, argv)),
                stdout=log,
                stderr=subprocess.STDOUT,
                start_new_session=True,
            )
        started = True
        save(
            "boot.json",
            dict(
                pid=process.pid,
                argv=list(map(str, argv)),
                startedAtUnix=time.time(),
                dataReset=False,
            ),
        )
        for attempt in range(45):
            targets = run(
                "targets-wait-" + str(attempt), [HDC, "list", "targets"], check=False
            )
            if TARGET in targets:
                break
            if process.poll() is not None:
                raise RuntimeError("Emulator exited before HDC connected")
            time.sleep(2)
        else:
            raise RuntimeError("No owned HDC target after 90s")
        device("device-api", "shell", "param", "get", "const.ohos.apiversion")
        device("device-version", "shell", "param", "get", "const.ohos.fullname")
        device("device-arch", "shell", "uname", "-m")
        prior = device("bundle-before", "shell", "bm", "dump", "-n", APP, check=False)
        if "bundleName" in prior and APP in prior:
            raise RuntimeError(
                "Application already installed; avoid replacing pre-existing data without review"
            )
        installed = device("install", "install", HAP, timeout=60)
        if "success" not in installed.lower():
            raise RuntimeError("Normal HAP install not successful")
        device("bundle-after", "shell", "bm", "dump", "-n", APP)
        states = []
        for phase in ["first", "cold"]:
            if phase == "cold":
                device("force-stop", "shell", "aa", "force-stop", APP)
                time.sleep(1)
                device("pid-after-force-stop", "shell", "pidof", APP, check=False)
            device(
                phase + "-start",
                "shell",
                "aa",
                "start",
                "-a",
                "EntryAbility",
                "-b",
                APP,
            )
            info = None
            for attempt in range(12):
                time.sleep(2)
                remote = "/data/local/tmp/app-info-" + phase + ".json"
                device(
                    phase + "-dump-" + str(attempt),
                    "shell",
                    "uitest",
                    "dumpLayout",
                    "-p",
                    remote,
                )
                local = out / (phase + "-layout-" + str(attempt) + ".json")
                device(
                    phase + "-receive-" + str(attempt), "file", "recv", remote, local
                )
                layout = json.loads(local.read_text())

                def texts(value):
                    if isinstance(value, dict):
                        for k, v in value.items():
                            if k == "text" and isinstance(v, str):
                                yield v
                            yield from texts(v)
                    elif isinstance(value, list):
                        for v in value:
                            yield from texts(v)

                for value in texts(layout):
                    try:
                        candidate = json.loads(value)
                    except (ValueError, TypeError):
                        continue
                    if (
                        isinstance(candidate, dict)
                        and candidate.get("platform") == "harmony"
                        and candidate.get("installationId")
                    ):
                        info = candidate
                if info:
                    break
            pid = device(phase + "-pid", "shell", "pidof", APP).strip()
            device(
                phase + "-screencap",
                "shell",
                "uitest",
                "screenCap",
                "-p",
                "/data/local/tmp/app-info-" + phase + ".jpeg",
            )
            device(
                phase + "-screen-receive",
                "file",
                "recv",
                "/data/local/tmp/app-info-" + phase + ".jpeg",
                out / (phase + ".jpeg"),
            )
            device(
                phase + "-hilog", "shell", "hilog", "-x", "-d", "-P", pid, check=False
            )
            if not info:
                raise RuntimeError("No native AppInfo JSON visible after " + phase)
            if info["appId"] != APP or not re.fullmatch(
                "[0-9a-f]{32}", info["installationId"]
            ):
                raise RuntimeError("Invalid native AppInfo shape")
            states.append(
                dict(phase=phase, pid=pid, info=info, observedAtUnix=time.time())
            )
            save("states.json", states)
        if states[0]["pid"] == states[1]["pid"]:
            raise RuntimeError("Cold-start PID did not change")
        if states[0]["info"]["installationId"] != states[1]["info"]["installationId"]:
            raise RuntimeError("Installation ID changed")
        save(
            "verification.json",
            dict(
                status="PASS_NATIVE_RN_APP_INFO_FIRST_AND_PROCESS_COLD_START",
                device=TARGET,
                api="23 emulator",
                appId=APP,
                originalArchivedHap=True,
                testCopy=False,
                states=states,
                installationIdStable=True,
                processPidChanged=True,
                nativeVersionUpgradeVerified=False,
                physicalDeviceVerified=False,
                jsRealmOnlyReload="NOT_PERFORMED: release thin consumer has no reload control; process cold-start is separately verified",
                credentialsOrBootBypassed=False,
                libraryOrPackagesModified=False,
            ),
        )
    except Exception as e:
        save("failure.json", dict(error=str(e), type=type(e).__name__))
        raise
    finally:
        if started:
            device("cleanup-app-stop", "shell", "aa", "force-stop", APP, check=False)
            # Signal only the launcher we started. The official launcher performs shutdown.
            if process.poll() is None:
                process.send_signal(signal.SIGTERM)
                try:
                    process.wait(timeout=30)
                except subprocess.TimeoutExpired:
                    pass
            after = run("targets-after", [HDC, "list", "targets"], check=False)
            save(
                "cleanup.json",
                dict(
                    startedOwnedPid=process.pid,
                    launcherExitCode=process.poll(),
                    hdcTargetsAfter=after,
                    ownedTargetOffline=TARGET not in after,
                    instanceStillExists=(OWNED / "instances" / NAME).is_dir(),
                    applicationDataDeleted=False,
                    uninstalled=False,
                    otherDevicesStopped=False,
                    temporaryBuildOrDependenciesCreated=False,
                ),
            )
        save(
            "driver-final.json",
            dict(
                file=str(pathlib.Path(__file__).resolve()),
                sha256=sha(pathlib.Path(__file__).read_bytes()),
            ),
        )
        files = [p for p in out.rglob("*") if p.is_file() and p.name != "SHA256SUMS"]
        (out / "SHA256SUMS").write_text(
            "".join(
                sha(p.read_bytes()) + "  " + str(p.relative_to(out)) + "\n"
                for p in sorted(files)
            )
        )


if __name__ == "__main__":
    main()
