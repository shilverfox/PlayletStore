#!/usr/bin/env python3
"""Opt-in Network V3 ART/OkHttp/SAF probe on an explicitly selected online device.

Uses the actual native Module, RN maps/JNI, Android Keystore/locks/files and the
production pure Network reducer. Authenticated Session/JS execution is a compiled
fixture; no full Session integration, physical-device or release claim. Never
clears data/keys, uninstalls or starts/stops an emulator.
"""
import argparse
import hashlib
import http.server
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import threading
import time
import uuid
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[3]
PACKAGE = "org.foundation.network.v3probe.r1"
ACTIVITY = PACKAGE + "/org.foundation.network.v3probe.NetworkProbeActivity"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serial", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--skip-build", action="store_true")
    parser.add_argument(
        "--progress-only",
        action="store_true",
        help="Only actual transport progress/subscription cases; no SAF picker UI",
    )
    args = parser.parse_args()
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    sdk = Path(os.environ.get("ANDROID_HOME", Path.home() / "Library/Android/sdk"))
    adb = [str(sdk / "platform-tools/adb"), "-s", args.serial]
    env = os.environ.copy()
    env["ANDROID_HOME"] = str(sdk)
    env.setdefault(
        "JAVA_HOME", "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home"
    )

    def run(command, timeout=180, binary=False):
        return subprocess.run(
            command,
            cwd=ROOT,
            env=env,
            check=True,
            capture_output=True,
            text=not binary,
            timeout=timeout,
        ).stdout

    def observed():
        p = subprocess.run(
            [*adb, "shell", "run-as", PACKAGE, "cat", "files/network-v3-result.json"],
            capture_output=True,
            text=True,
            timeout=15,
        )
        try:
            return json.loads(p.stdout) if p.returncode == 0 else None
        except json.JSONDecodeError:
            return None

    assert run([*adb, "get-state"]).strip() == "device"
    existing = subprocess.run(
        [*adb, "shell", "pidof", PACKAGE], capture_output=True, text=True, timeout=15
    )
    if existing.returncode == 0:
        previous = observed()
        assert previous is not None and (
            "error" in previous or previous.get("passed") is True
        ), "Existing probe may still be writing"
    source = ROOT / "packages/foundation-native-http"
    inputs = sorted(
        [
            *source.glob("android/src/main/**/*.kt"),
            *source.glob("tests/fixtures/android-runtime/**/*.kt"),
            *source.glob("tests/fixtures/android-runtime/*.gradle"),
            source / "tests/fixtures/android-runtime/src/main/AndroidManifest.xml",
            ROOT
            / "packages/foundation-native-storage/android/src/main/java/org/foundation/storage/ResourceSessionAuthorityV3.kt",
            ROOT
            / "packages/foundation-native-storage/android/src/main/java/org/foundation/storage/FoundationResourceJsonV3.kt",
            ROOT
            / "packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionEmbeddedDomainReducerV3.kt",
        ]
    )
    inputs = sorted(
        set(
            inputs
            + [
                Path(__file__).resolve(),
                ROOT
                / "packages/foundation-native-storage/android/src/main/java/org/foundation/storage/FoundationCommitAndroidFiles.kt",
                ROOT
                / "packages/foundation-native-storage/android/src/main/java/org/foundation/storage/FoundationFileTransactions.kt",
                ROOT
                / "packages/foundation-native-storage/android/src/main/cpp/FoundationFileTransactions.cpp",
                ROOT
                / "packages/foundation-native-storage/android/src/main/cpp/CMakeLists.txt",
                ROOT / "package-lock.json",
                ROOT / "apps/mobile/android/gradle/wrapper/gradle-wrapper.properties",
            ]
        )
    )
    hashes = lambda: {
        str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest()
        for p in inputs
    }
    before = hashes()
    if not args.skip_build:
        with (output / "build.log").open("w") as log:
            subprocess.run(
                [
                    str(ROOT / "tools/with-node24.sh"),
                    str(ROOT / "apps/mobile/android/gradlew"),
                    "-p",
                    str(ROOT / "apps/mobile/android"),
                    "--init-script",
                    str(source / "tests/fixtures/android-runtime/settings.init.gradle"),
                    ":foundation-network-runtime-probe:assembleDebug",
                    "--console=plain",
                ],
                cwd=ROOT,
                env=env,
                stdout=log,
                stderr=subprocess.STDOUT,
                check=True,
                timeout=300,
            )
    assert hashes() == before, "Sources changed during build"
    product = (
        source
        / "tests/fixtures/android-runtime/build/outputs/apk/debug/foundation-network-runtime-probe-debug.apk"
    )
    archive = output / "network-v3-runtime-probe.apk"
    shutil.copyfile(product, archive)
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    (output / "install.log").write_text(run([*adb, "install", "-r", str(archive)]))
    actual = (
        run([*adb, "shell", "pm", "path", PACKAGE]).strip().removeprefix("package:")
    )
    assert run([*adb, "shell", "sha256sum", actual]).split()[0] == digest
    requests = []

    class Handler(http.server.BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *args):
            pass

        def do_GET(self):
            requests.append(
                {
                    "path": self.path,
                    "nativeCredentialMatched": self.headers.get("Authorization")
                    == (
                        "Bearer external-provisioning"
                        if self.path == "/control"
                        else "Bearer isolated-native-fixture"
                    ),
                }
            )
            data = b"local-upload" if self.path == "/download" else b"native-response"
            if self.path == "/progress-small":
                data = b"P" * 64
            elif self.path == "/progress-large":
                data = b"P" * (3 * 1024 * 1024)
            elif self.path == "/progress-slow":
                data = b"P" * (512 * 1024)
            if self.path == "/slow":
                time.sleep(2)
            try:
                self.send_response(200)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                if self.path == "/progress-slow":
                    for offset in range(0, len(data), 32768):
                        self.wfile.write(data[offset : offset + 32768])
                        self.wfile.flush()
                        time.sleep(0.04)
                else:
                    self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError):
                pass

        def do_POST(self):
            body = self.rfile.read(int(self.headers.get("Content-Length", "0")))
            requests.append(
                {
                    "path": self.path,
                    "nativeCredentialMatched": self.headers.get("Authorization")
                    == (
                        "Bearer external-provisioning"
                        if self.path == "/control"
                        else "Bearer isolated-native-fixture"
                    ),
                    "sourceMatched": body == b"local-upload",
                }
            )
            data = b"uploaded"
            self.send_response(201)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    port = server.server_address[1]
    worker = threading.Thread(target=server.serve_forever, daemon=True)
    worker.start()
    run([*adb, "reverse", f"tcp:{port}", f"tcp:{port}"])
    run_id = str(uuid.uuid4())
    try:
        run([*adb, "shell", "am", "force-stop", PACKAGE])
        (output / "launch.log").write_text(
            run(
                [
                    *adb,
                    "shell",
                    "am",
                    "start",
                    "-n",
                    ACTIVITY,
                    "--es",
                    "runId",
                    run_id,
                    "--ei",
                    "port",
                    str(port),
                    "--ez",
                    "progressOnly",
                    str(args.progress_only).lower(),
                ]
            )
        )
        deadline = time.monotonic() + 110
        picker_done = False
        drawer_opened = False
        while time.monotonic() < deadline:
            value = observed()
            if value and value.get("runId") == run_id:
                if value.get("error") or value.get("passed") is True:
                    break
                if value.get("pickerAwaitingUser") and not picker_done:
                    try:
                        run(
                            [
                                *adb,
                                "shell",
                                "uiautomator",
                                "dump",
                                "/sdcard/foundation-network-probe-window.xml",
                            ],
                            timeout=20,
                        )
                        xml = run(
                            [
                                *adb,
                                "shell",
                                "cat",
                                "/sdcard/foundation-network-probe-window.xml",
                            ]
                        )
                        (output / "picker-uiautomator.xml").write_text(xml)
                        nodes = list(ET.fromstring(xml).iter("node"))
                        target = next(
                            (n for n in nodes if n.get("text") == "upload.txt"), None
                        )
                        if target is not None:
                            picker_done = True
                        else:
                            target = next(
                                (
                                    n
                                    for n in nodes
                                    if n.get("text") == "Foundation Network Fixture"
                                ),
                                None,
                            )
                            if target is None and not drawer_opened:
                                target = next(
                                    (
                                        n
                                        for n in nodes
                                        if n.get("content-desc")
                                        in ("Show roots", "显示根目录", "显示目录")
                                    ),
                                    None,
                                )
                                if target is not None:
                                    drawer_opened = True
                        if target is not None:
                            numbers = [
                                int(v)
                                for v in re.findall(r"\d+", target.get("bounds", ""))
                            ]
                            if len(numbers) == 4:
                                run(
                                    [
                                        *adb,
                                        "shell",
                                        "input",
                                        "tap",
                                        str((numbers[0] + numbers[2]) // 2),
                                        str((numbers[1] + numbers[3]) // 2),
                                    ]
                                )
                        if not (output / "picker.png").exists():
                            (output / "picker.png").write_bytes(
                                run([*adb, "exec-out", "screencap", "-p"], binary=True)
                            )
                    except (subprocess.CalledProcessError, ET.ParseError):
                        pass
            time.sleep(0.5)
        else:
            (output / "timeout.json").write_text(
                json.dumps(observed(), ensure_ascii=False, indent=2) + "\n"
            )
            (output / "runtime.log").write_text(
                run([*adb, "logcat", "-d", "-t", "2500"])
            )
            raise AssertionError("Probe timed out; data retained")
        (output / "run.json").write_text(
            json.dumps(value, ensure_ascii=False, indent=2) + "\n"
        )
        (output / "server.json").write_text(json.dumps(requests, indent=2) + "\n")
        (output / "activity.txt").write_text(
            run([*adb, "shell", "dumpsys", "activity", "top"])
        )
        (output / "screen.png").write_bytes(
            run([*adb, "exec-out", "screencap", "-p"], binary=True)
        )
        assert value.get("passed") is True, value
        if not args.progress_only:
            assert (
                len(
                    [
                        v
                        for v in requests
                        if v["path"] == "/upload" and v.get("sourceMatched") is True
                    ]
                )
                == 2
            ), requests
        assert all(v["nativeCredentialMatched"] for v in requests), requests
        report = {
            "passed": True,
            "serial": args.serial,
            "package": PACKAGE,
            "apkSHA256": digest,
            "sourceSHA256": before,
            "fullSessionIntegration": False,
            "actualRuntime": "ART, RN maps/JNI, native Module, AndroidKeyStore, OkHttp, flock, fsync, atomic rename, ACTION_OPEN_DOCUMENT, private upload/download, actual native FD consumer; compiled Session authority and real pure Network reducer",
            "result": value,
            "requests": requests,
        }
        (output / "verification.json").write_text(
            json.dumps(report, ensure_ascii=False, indent=2) + "\n"
        )
        print(json.dumps({"passed": True, "output": str(output), "apkSHA256": digest}))
    finally:
        run([*adb, "reverse", "--remove", f"tcp:{port}"])
        server.shutdown()
        server.server_close()
        worker.join(timeout=5)


if __name__ == "__main__":
    main()
