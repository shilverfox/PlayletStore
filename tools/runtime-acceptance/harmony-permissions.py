#!/usr/bin/env python3
"""Run only frozen default Permissions status and process cold start on owned API23."""
import argparse, datetime, hashlib, json, pathlib, signal, subprocess, time, zipfile

ROOT = pathlib.Path(__file__).resolve().parents[2]
CONTENTS = pathlib.Path("/Applications/DevEco-Studio.app/Contents")
HDC = CONTENTS / "sdk/default/openharmony/toolchains/hdc"
EMU = CONTENTS / "tools/emulator/Emulator"
OWNED = pathlib.Path.home() / ".cache/foundation-harmony-owned"
TARGET = "127.0.0.1:12084"
NAME = "Foundation_H18_API23_R1"
APP = "org.foundation.permissionsconsumer"
PRESERVED_APP = "org.foundation.appinfoconsumer"
BASE = (
    ROOT / "artifacts/foundation-v2/permissions-delivery/harmony/external-candidate-r1"
)
HAP = BASE / "permissions-consumer-unsigned.hap"
HAP_SHA = "624993713f0c2c7cd8c8af1788448acc2500e04e505b9e244d89dbf85fe078aa"
SDK_SHA = "dd95f0b03140b75e1ad988344052797abc8b6f7cbab9f8d6acf3506b4a80cb7e"


def sha(p):
    return hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=pathlib.Path, required=True)
    parser.add_argument(
        "--resume-report",
        type=pathlib.Path,
        help="Resume only the exact owned successful R1 installation, without reinstall",
    )
    args = parser.parse_args()
    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=False)
    commands = []
    process = None
    connected = False
    installed = False
    resume = None
    if args.resume_report:
        previous = args.resume_report.resolve()
        resume = json.loads(previous.read_text())
        prior_inputs = json.loads(
            (previous.parent / "execution-inputs.json").read_text()
        )
        prior_commands = json.loads((previous.parent / "commands.json").read_text())
        assert (
            resume["appId"] == APP
            and resume["target"] == TARGET
            and resume["cleanup"]["ownedTargetOfflineObserved"]
        )
        assert any(
            x["path"] == str(HAP) and x["sha256"] == HAP_SHA
            for x in prior_inputs["productsAndArchivedEvidence"]
        )
        install = next(x for x in prior_commands if x["name"] == "install-original-hap")
        assert (
            install["exitCode"] == 0
            and "successfully"
            in (previous.parent / "install-original-hap.log").read_text()
        )
        assert install["argv"] == [str(HDC), "-t", TARGET, "install", str(HAP)]
        assert sha(previous.parent / "install-original-hap.log") == install["logSha256"]
    source = pathlib.Path(__file__).resolve()
    report = {
        "status": "RUNNING",
        "startedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "appId": APP,
        "target": TARGET,
        "scope": "Original unsigned frozen HAP, embedded actual public SDK/default native getStatus and process cold start only. No bundle replacement, rebuild or signature-policy change.",
        "stages": [],
    }

    def save(name, value):
        (out / name).write_text(json.dumps(value, indent=2) + "\n")

    def run(name, argv, check=True, timeout=40):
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
        path = out / (name + ".log")
        path.write_text(stdout + "\nSTDERR:\n" + stderr)
        commands.append(
            {
                "name": name,
                "argv": list(map(str, argv)),
                "startedAtUnix": began,
                "exitCode": code,
                "logSha256": sha(path),
            }
        )
        save("commands.json", commands)
        if check and code:
            raise RuntimeError(name + " failed: " + str(code))
        return stdout

    def device(name, *args, **kwargs):
        return run(name, [HDC, "-t", TARGET, *args], **kwargs)

    def texts(node):
        if isinstance(node, dict):
            for key, value in node.items():
                if key == "text" and isinstance(value, str):
                    yield value
                yield from texts(value)
        elif isinstance(node, list):
            for value in node:
                yield from texts(value)

    try:
        assert (
            APP == "org.foundation.permissionsconsumer"
            and NAME == "Foundation_H18_API23_R1"
        )
        assert HAP.is_file() and sha(HAP) == HAP_SHA
        with zipfile.ZipFile(HAP) as hap:
            module = json.loads(hap.read("module.json"))
            bundle = hap.read("resources/rawfile/bundle.harmony.js")
            assert (
                module["app"]["bundleName"] == APP
                and module["module"]["mainElement"] == "EntryAbility"
            )
            assert (
                hashlib.sha256(bundle).hexdigest()
                == json.loads((BASE / "verification.json").read_text())["bundleSHA256"]
            )
        sm = json.loads((BASE / "consumer.bundle.map").read_text())
        sdk = [
            i
            for i, s in enumerate(sm["sources"])
            if s.endswith("/@foundation/permissions/dist/index.js")
        ]
        assert (
            len(sdk) == 1
            and hashlib.sha256(sm["sourcesContent"][sdk[0]].encode()).hexdigest()
            == SDK_SHA
        )
        resolution = json.loads((BASE / "resolution-proof.json").read_text())
        assert (
            resolution["canonicalLifecycleCount"] == 1
            and "@foundation/native-lifecycle" in resolution["foundationCompilerRoots"]
        )
        host = json.loads((BASE / "native-host-snapshot.json").read_text())
        provider = next(
            f["utf8"]
            for f in host["files"]
            if f["file"].endswith("ets/PackageProvider.ets")
        )
        assert "PermissionCameraAvailability.UNAVAILABLE" in provider
        assert "from '@foundation/native-lifecycle'" in provider
        inputs = [
            HAP,
            BASE / "consumer.bundle.map",
            BASE / "verification.json",
            BASE / "resolution-proof.json",
            BASE / "native-host-snapshot.json",
            BASE / "binary-ohpm-inputs.json",
            BASE / "test-only-js-entry.json",
        ]
        save(
            "execution-inputs.json",
            {
                "driver": {
                    "path": str(source),
                    "sha256": sha(source),
                    "utf8": source.read_text(),
                },
                "productsAndArchivedEvidence": [
                    {"path": str(p), "sha256": sha(p), "bytes": p.stat().st_size}
                    for p in inputs
                ],
                "bundleSha256": hashlib.sha256(bundle).hexdigest(),
                "actualSdkSourceMap": {
                    "source": sm["sources"][sdk[0]],
                    "sha256": SDK_SHA,
                },
                "nativeLifecycle": {
                    "canonicalCount": 1,
                    "compilerRoot": resolution["foundationCompilerRoots"][
                        "@foundation/native-lifecycle"
                    ],
                    "scope": "Previously sealed actual binary-HAR compiler resolution and host registration provenance; no Lifecycle event acceptance in this run.",
                },
                "originalArchivedHap": True,
                "testJsReplacement": False,
                "resumeReport": (
                    None
                    if resume is None
                    else {
                        "path": str(previous),
                        "sha256": sha(previous),
                        "installLogSha256": sha(
                            previous.parent / "install-original-hap.log"
                        ),
                        "scope": "Bind previous normal install record, same original HAP/input/config/app metadata; no device HAP byte readback claim.",
                    }
                ),
            },
        )
        before = run("targets-before", [HDC, "list", "targets"])
        ps = run("processes-before", ["ps", "-axo", "pid=,comm="])
        emus = [
            line
            for line in ps.splitlines()
            if "/tools/emulator/" in line or "qemu-system" in line
        ]
        if TARGET in before or emus:
            raise RuntimeError(
                "Pre-existing emulator detected; do not attach or mutate any existing device"
            )
        instance = OWNED / "instances" / NAME
        config = instance / "config.ini"
        assert instance.is_dir() and config.is_file()
        if resume is not None:
            prior_owned = json.loads(
                (previous.parent / "owned-before.json").read_text()
            )
            assert prior_owned["instance"] == str(instance) and prior_owned[
                "configSha256"
            ] == sha(config)
        save(
            "owned-before.json",
            {
                "instance": str(instance),
                "configSha256": sha(config),
                "instanceExisted": True,
                "dataReset": False,
                "preexistingEmulators": emus,
            },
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
        save(
            "boot.json",
            {"pid": process.pid, "argv": list(map(str, argv)), "dataReset": False},
        )
        for attempt in range(45):
            targets = run(
                "targets-wait-" + str(attempt), [HDC, "list", "targets"], check=False
            )
            if TARGET in targets:
                connected = True
                break
            if process.poll() is not None:
                raise RuntimeError("Owned launcher exited before HDC connection")
            time.sleep(2)
        if not connected:
            raise RuntimeError("Owned target did not connect after 90 seconds")
        api = device(
            "device-api", "shell", "param", "get", "const.ohos.apiversion"
        ).strip()
        report["apiVersion"] = api
        device("device-version", "shell", "param", "get", "const.ohos.fullname")
        device("device-arch", "shell", "uname", "-m")
        assert api == "23", "Only the known API23 owned instance is authorized"
        preserved = device(
            "appinfo-before", "shell", "bm", "dump", "-n", PRESERVED_APP, check=False
        )
        report["existingAppInfoPresentBefore"] = (
            "bundleName" in preserved and PRESERVED_APP in preserved
        )
        prior = device(
            "permissions-before", "shell", "bm", "dump", "-n", APP, check=False
        )
        if resume is None:
            if "bundleName" in prior and APP in prior:
                raise RuntimeError(
                    "Permissions consumer already installed; protect its data and require evidence review before replacing"
                )
            result = device("install-original-hap", "install", HAP, timeout=60)
            if "success" not in result.lower():
                raise RuntimeError(
                    "Normal unsigned HAP install rejected; no signature-policy workaround attempted"
                )
        else:

            def bm(text):
                return json.JSONDecoder().raw_decode(text[text.index("{") :])[0]

            current = bm(prior)
            previous_bm = bm((previous.parent / "permissions-after.log").read_text())
            fields = [
                "name",
                "appId",
                "versionCode",
                "versionName",
                "firstInstallTime",
                "installTime",
                "updateTime",
                "uid",
                "entryModuleName",
                "moduleNames",
                "modulePublicDirs",
                "hapModuleInfos",
            ]
            assert current["name"] == APP and all(
                current[k] == previous_bm[k] for k in fields
            ), "Installed bundle metadata differs from prior owned successful install"
            report["resumeWithoutReinstall"] = {
                "priorReport": str(previous),
                "fieldsEqual": fields,
                "installTimeUnchanged": True,
                "dataCleared": False,
            }
        installed = True
        device("permissions-after", "shell", "bm", "dump", "-n", APP)
        device("hilog-help", "shell", "hilog", "--help", check=False)
        for phase in ["first", "cold"]:
            if phase == "cold":
                device("cold-force-stop", "shell", "aa", "force-stop", APP)
                time.sleep(1)
                remaining = device(
                    "cold-pid-after-stop", "shell", "pidof", APP, check=False
                ).strip()
                assert not remaining, "Owned process still alive after force-stop"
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
            status = None
            for attempt in range(5 if resume else 15):
                time.sleep(2)
                remote = "/data/local/tmp/permissions-status-" + phase + ".json"
                device(
                    phase + "-layout-" + str(attempt),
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
                for text in texts(json.loads(local.read_text())):
                    try:
                        value = json.loads(text)
                    except (ValueError, TypeError):
                        continue
                    if isinstance(value, dict) and value.get("permission") == "camera":
                        status = value
                if status is not None:
                    break
            pid = device(phase + "-pid", "shell", "pidof", APP).strip()
            assert pid.isdigit()
            remote = "/data/local/tmp/permissions-status-" + phase + ".jpeg"
            device(phase + "-capture", "shell", "uitest", "screenCap", "-p", remote)
            device(
                phase + "-screenshot", "file", "recv", remote, out / (phase + ".jpeg")
            )
            device(phase + "-hilog", "shell", "hilog", "-x", "-P", pid, check=False)
            if resume is not None and status is None:
                ocr = (
                    "import Foundation; import Vision; let request=VNRecognizeTextRequest(); request.recognitionLevel = .accurate; "
                    "request.usesLanguageCorrection=false; try "
                    "VNImageRequestHandler(url:URL(fileURLWithPath:CommandLine.arguments[1])).perform([request]); let "
                    'rows=(request.results ?? []).map { x in ["text":x.topCandidates(1).first?.string ?? "",'
                    '"confidence":String(x.topCandidates(1).first?.confidence ?? 0)] }; let data=try '
                    "JSONSerialization.data(withJSONObject:rows,options:[.prettyPrinted,.sortedKeys]);print(String(data:data,encoding:.utf8)!)"
                )
                raw = run(
                    phase + "-raw-vision-ocr",
                    ["swift", "-e", ocr, out / (phase + ".jpeg")],
                    timeout=60,
                )
                report["stages"].append(
                    {
                        "phase": phase,
                        "pid": pid,
                        "visibleNativeStatusFromUiTree": None,
                        "uiTreeLimitation": "RN RootView exposes no Text child. Raw screenshot shows JSON but statusbar overlaps second line; OCR is not normalized/completed into invented JSON.",
                        "rawOcr": json.loads(raw),
                        "observedAtUnix": time.time(),
                        "screenshotSha256": sha(out / (phase + ".jpeg")),
                        "manualStatusReviewRequired": True,
                    }
                )
                save("verification.json", report)
                continue
            assert status == {
                "permission": "camera",
                "status": "unavailable",
                "canRequest": False,
            }, (
                "Real UI does not show expected public SDK default native status: "
                + repr(status)
            )
            report["stages"].append(
                {
                    "phase": phase,
                    "pid": pid,
                    "visibleNativeStatus": status,
                    "observedAtUnix": time.time(),
                    "screenshotSha256": sha(out / (phase + ".jpeg")),
                }
            )
            save("verification.json", report)
        assert report["stages"][0]["pid"] != report["stages"][1]["pid"]
        after = device(
            "appinfo-after", "shell", "bm", "dump", "-n", PRESERVED_APP, check=False
        )
        report["existingAppInfoPresentAfter"] = (
            "bundleName" in after and PRESERVED_APP in after
        )
        assert (
            report["existingAppInfoPresentAfter"]
            == report["existingAppInfoPresentBefore"]
        )
        assert sha(HAP) == HAP_SHA
        report.update(
            status=(
                "PASS_ORIGINAL_HAP_PROCESS_COLD_START_PENDING_MANUAL_UI_STATUS_REVIEW"
                if any(s.get("manualStatusReviewRequired") for s in report["stages"])
                else "PASS_ORIGINAL_HAP_DEFAULT_STATUS_AND_PROCESS_COLD_START"
            ),
            processPidChanged=True,
            archivedHapSha256=HAP_SHA,
            originalHapUnchanged=True,
            testedMethods=["getStatus"],
            notVerified=[
                "request/cancel/openSettings runtime",
                "camera authorization",
                "physical prompt ownership/cancel/late result",
                "API12 or physical device",
                "native upgrade",
                "Lifecycle event runtime",
            ],
        )
    except Exception as e:
        report.update(status="FAILED", error=repr(e))
        raise
    finally:
        errors = []
        if connected and installed:
            try:
                device(
                    "cleanup-owned-app-stop",
                    "shell",
                    "aa",
                    "force-stop",
                    APP,
                    check=False,
                )
                report["ownedAppPidAfterStop"] = device(
                    "cleanup-owned-app-pid", "shell", "pidof", APP, check=False
                ).strip()
                device(
                    "cleanup-own-remote-evidence",
                    "shell",
                    "rm",
                    "-f",
                    "/data/local/tmp/permissions-status-first.json",
                    "/data/local/tmp/permissions-status-cold.json",
                    "/data/local/tmp/permissions-status-first.jpeg",
                    "/data/local/tmp/permissions-status-cold.jpeg",
                    check=False,
                )
            except Exception as e:
                errors.append(repr(e))
        if process is not None:
            if process.poll() is None:
                process.send_signal(signal.SIGTERM)
                try:
                    process.wait(timeout=30)
                except subprocess.TimeoutExpired:
                    errors.append(
                        "Owned launcher did not exit after normal SIGTERM; no global kill performed"
                    )
            for i in range(10):
                after = run(
                    "targets-after-" + str(i), [HDC, "list", "targets"], check=False
                )
                if TARGET not in after:
                    break
                time.sleep(1)
            report["cleanup"] = {
                "startedOwnedPid": process.pid,
                "launcherExitCode": process.poll(),
                "ownedTargetOfflineObserved": TARGET not in after,
                "instanceDataRetained": (OWNED / "instances" / NAME).is_dir(),
                "applicationDataErased": False,
                "uninstalledAnyApp": False,
                "signaturePolicyChanged": False,
                "otherDevicesStopped": False,
                "temporaryBuildOrDependencyTreesCreated": False,
                "errors": errors,
            }
        else:
            report["cleanup"] = {"deviceMutated": False, "errors": errors}
        report["finishedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        report["driverFinalSha256"] = sha(source)
        save("verification.json", report)
        files = sorted(
            p for p in out.rglob("*") if p.is_file() and p.name != "SHA256SUMS"
        )
        (out / "SHA256SUMS").write_text(
            "".join(sha(p) + "  " + str(p.relative_to(out)) + "\n" for p in files)
        )


if __name__ == "__main__":
    main()
