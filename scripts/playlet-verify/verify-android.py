#!/usr/bin/env python3
"""Live E2E verification of PlayletStore Android Release APK + Mock Server on API 34 Emulator."""
import argparse
import json
import os
import pathlib
import shutil
import signal
import subprocess
import time

ROOT = pathlib.Path(__file__).resolve().parents[2]
ANDROID_DIR = ROOT / "apps/mobile/android"
MOCK_SERVER = ROOT / "apps/playlet-mock-server/server.mjs"
DEFAULT_OUT = ROOT / "tmp/playlet-verify/playlet-android-home.png"

APP_ID = "com.boilerplate"
ACTIVITY = "com.boilerplate/.MainActivity"
DEFAULT_AVD = "foundation_b15b_ui_probe_api34"
DEFAULT_PORT = "5586"
RELEASE_APK = ANDROID_DIR / "app/build/outputs/apk/release/app-release.apk"
TMP_INIT_GRADLE = pathlib.Path("/tmp/gradle-mirrors.init.gradle")

INIT_GRADLE_CONTENT = """
settingsEvaluated { settings ->
    settings.pluginManagement {
        repositories {
            maven { url = uri("https://maven.aliyun.com/repository/google") }
            maven { url = uri("https://maven.aliyun.com/repository/central") }
            maven { url = uri("https://maven.aliyun.com/repository/gradle-plugin") }
            google()
            mavenCentral()
        }
    }
}
allprojects {
    buildscript {
        repositories {
            maven { url = uri("https://maven.aliyun.com/repository/google") }
            maven { url = uri("https://maven.aliyun.com/repository/central") }
            google()
            mavenCentral()
        }
    }
    repositories {
        maven { url = uri("https://maven.aliyun.com/repository/google") }
        maven { url = uri("https://maven.aliyun.com/repository/central") }
        google()
        mavenCentral()
    }
}
"""


def resolve_sdk() -> pathlib.Path:
    for var in ("ANDROID_HOME", "ANDROID_SDK_ROOT"):
        val = os.environ.get(var)
        if val:
            return pathlib.Path(val).expanduser()
    return pathlib.Path.home() / "Library/Android/sdk"


def get_env(sdk: pathlib.Path) -> dict:
    env = {
        **os.environ,
        "ANDROID_HOME": str(sdk),
        "ANDROID_SDK_ROOT": str(sdk),
    }
    if not env.get("JAVA_HOME"):
        brew_jdk17 = pathlib.Path("/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home")
        if brew_jdk17.is_dir():
            env["JAVA_HOME"] = str(brew_jdk17)
    if shutil.which("node", path=env.get("PATH")) is None:
        fallback_node_bin = pathlib.Path.home() / ".cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin"
        if fallback_node_bin.is_dir():
            env["PATH"] = str(fallback_node_bin) + ":" + env.get("PATH", "")
    return env


def run_adb(adb_bin: pathlib.Path, serial: str, *args, check: bool = True, timeout: int = 60) -> str:
    r = subprocess.run(
        [str(adb_bin), "-s", serial, *map(str, args)],
        capture_output=True,
        text=True,
        timeout=timeout,
    )
    if check and r.returncode != 0:
        raise RuntimeError(f"adb {' '.join(map(str, args))} failed: {r.stdout} {r.stderr}")
    return r.stdout.strip()


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Live E2E verification of PlayletStore Android Release APK + local mock server.",
    )
    parser.add_argument(
        "--visible",
        action="store_true",
        help="Launch emulator with a visible window (omit -no-window) so you can watch/interact.",
    )
    parser.add_argument(
        "--keep-open",
        action="store_true",
        help="Keep the emulator, app, adb reverse tunnel, and mock server running after verification.",
    )
    parser.add_argument(
        "--skip-build",
        action="store_true",
        help="Skip Gradle release build and reuse existing app-release.apk.",
    )
    parser.add_argument(
        "--out",
        type=pathlib.Path,
        default=DEFAULT_OUT,
        help=f"Path to save the home screen screenshot (default: {DEFAULT_OUT.relative_to(ROOT)}).",
    )
    parser.add_argument(
        "--avd",
        default=DEFAULT_AVD,
        help=f"Android Virtual Device name to boot if not already running (default: {DEFAULT_AVD}).",
    )
    parser.add_argument(
        "--port",
        default=DEFAULT_PORT,
        help=f"Emulator console port (default: {DEFAULT_PORT}, serial: emulator-<port>).",
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    sdk = resolve_sdk()
    adb_bin = sdk / "platform-tools/adb"
    emulator_bin = sdk / "emulator/emulator"
    serial = f"emulator-{args.port}"
    shot_path = args.out if args.out.is_absolute() else (ROOT / args.out)
    shot_path.parent.mkdir(parents=True, exist_ok=True)
    env = get_env(sdk)

    if args.skip_build:
        if not RELEASE_APK.is_file():
            raise FileNotFoundError(
                f"--skip-build specified, but APK not found: {RELEASE_APK}. Run without --skip-build first."
            )
        print(
            f"[Playlet Live] Reusing existing APK: {RELEASE_APK} ({RELEASE_APK.stat().st_size} bytes)",
            flush=True,
        )
    else:
        TMP_INIT_GRADLE.write_text(INIT_GRADLE_CONTENT)
        print(
            "[Playlet Live] Building PlayletStore Android Release APK (arm64-v8a + Session Lite + PlayletAuthProvider)...",
            flush=True,
        )
        r = subprocess.run(
            [
                "./gradlew",
                ":app:packageRelease",
                "-x",
                ":app:preProductionBuild",
                "--init-script",
                str(TMP_INIT_GRADLE),
                "-PfoundationInternalHost=true",
                "-PfoundationSessionLite=true",
                "-PreactNativeArchitectures=arm64-v8a",
                "--console=plain",
            ],
            cwd=str(ANDROID_DIR),
            env=env,
            capture_output=True,
            text=True,
        )
        if r.returncode != 0:
            raise RuntimeError(f"Gradle build failed:\n{r.stdout[-3000:]}\n{r.stderr[-3000:]}")
        assert RELEASE_APK.is_file(), f"APK not found: {RELEASE_APK}"
        print(f"[Playlet Live] Built APK: {RELEASE_APK} ({RELEASE_APK.stat().st_size} bytes)", flush=True)

    mock_proc = subprocess.Popen(
        ["node", str(MOCK_SERVER)],
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    emu = None
    started_emu = False
    try:
        time.sleep(0.8)
        assert mock_proc.poll() is None, "Mock server exited prematurely"
        print("[Playlet Live] Local Mock Server running on http://127.0.0.1:18080", flush=True)

        devices_out = subprocess.run([str(adb_bin), "devices"], capture_output=True, text=True).stdout
        if serial not in devices_out:
            mode_label = "visible window" if args.visible else "headless (-no-window)"
            print(f"[Playlet Live] Booting Android emulator {args.avd} ({mode_label}) on {serial}...", flush=True)
            emu_log = open("/tmp/playlet-live-emu.log", "w")
            emu_cmd = [
                str(emulator_bin),
                "-avd",
                args.avd,
                "-port",
                str(args.port),
                "-no-snapshot",
                "-gpu",
                "swiftshader_indirect",
                "-no-audio",
                "-no-boot-anim",
            ]
            if not args.visible:
                emu_cmd.insert(6, "-no-window")
            emu = subprocess.Popen(
                emu_cmd,
                stdout=emu_log,
                stderr=subprocess.STDOUT,
            )
            started_emu = True
            deadline = time.time() + 180
            while time.time() < deadline:
                rb = subprocess.run(
                    [str(adb_bin), "-s", serial, "shell", "getprop", "sys.boot_completed"],
                    capture_output=True,
                    text=True,
                )
                if rb.returncode == 0 and rb.stdout.strip() == "1":
                    break
                if emu.poll() is not None:
                    raise RuntimeError("Emulator exited unexpectedly")
                time.sleep(2)
            else:
                raise RuntimeError("Emulator boot timeout")

        run_adb(adb_bin, serial, "reverse", "tcp:18080", "tcp:18080")
        run_adb(adb_bin, serial, "install", "-r", str(RELEASE_APK), timeout=120)
        run_adb(adb_bin, serial, "shell", "pm", "clear", APP_ID)
        time.sleep(1.0)

        run_adb(adb_bin, serial, "logcat", "-c")
        am_out = run_adb(adb_bin, serial, "shell", "am", "start", "-W", "-n", ACTIVITY)
        print(f"[Playlet Live] Launch output: {am_out.splitlines()[-1] if am_out else ''}", flush=True)

        deadline = time.time() + 25
        log_text = ""
        while time.time() < deadline:
            log_text = run_adb(
                adb_bin,
                serial,
                "logcat",
                "-d",
                "-v",
                "threadtime",
                "-s",
                "FoundationSessionLite:V",
                "ReactNativeJS:V",
                "ActivityTaskManager:I",
                "AndroidRuntime:E",
            )
            if "FoundationSessionLite JS_READY" in log_text:
                break
            time.sleep(0.2)
        else:
            raise RuntimeError(f"Timed out waiting for JS_READY:\n{log_text[-3000:]}")

        # Allow live feed fetch from Mock Server and UI paint
        time.sleep(3.0)

        # Dump UI hierarchy and capture real screenshot
        run_adb(adb_bin, serial, "shell", "uiautomator", "dump", "/sdcard/playlet-ui.xml", check=False)
        ui_xml = run_adb(adb_bin, serial, "shell", "cat", "/sdcard/playlet-ui.xml", check=False)
        run_adb(adb_bin, serial, "shell", "screencap", "-p", "/sdcard/playlet-home.png")
        run_adb(adb_bin, serial, "pull", "/sdcard/playlet-home.png", str(shot_path))

        # Test DeepLink intent resolution (warm launch)
        dl_out = run_adb(
            adb_bin,
            serial,
            "shell",
            "am",
            "start",
            "-W",
            "-a",
            "android.intent.action.VIEW",
            "-d",
            "playletstore://playlet/pl-1001?episode=4",
        )
        time.sleep(1.0)
        crashes = run_adb(adb_bin, serial, "logcat", "-d", "-s", "AndroidRuntime:E")

        has_playlet_text = any(
            tok in ui_xml for tok in ["PlayletStore", "剧场", "暗夜追凶", "逆光总裁", "VIP", "我的"]
        )
        summary = {
            "apkBytes": RELEASE_APK.stat().st_size,
            "jsReady": "FoundationSessionLite JS_READY" in log_text,
            "playletUiRendered": has_playlet_text,
            "screenshotPath": str(shot_path),
            "screenshotBytes": shot_path.stat().st_size if shot_path.is_file() else 0,
            "deepLinkResolved": "com.boilerplate/.MainActivity" in dl_out,
            "androidRuntimeCrashes": "FATAL EXCEPTION" in crashes,
            "keepOpen": args.keep_open,
        }
        print("\n=== PLAYLET_LIVE_ANDROID_SUMMARY ===")
        print(json.dumps(summary, indent=2, ensure_ascii=False))
        assert summary["jsReady"], "JS_READY not observed"
        assert summary["deepLinkResolved"], f"DeepLink did not resolve: {dl_out}"
        assert not summary["androidRuntimeCrashes"], f"Crash observed:\n{crashes}"
        if args.keep_open:
            print(
                f"\n[Playlet Live] --keep-open active: emulator ({serial}) and mock server (pid={mock_proc.pid}) left running.",
                flush=True,
            )
    finally:
        if not args.keep_open:
            try:
                run_adb(adb_bin, serial, "shell", "am", "force-stop", APP_ID, check=False)
                run_adb(adb_bin, serial, "reverse", "--remove", "tcp:18080", check=False)
            except Exception:
                pass
            if started_emu and emu and emu.poll() is None:
                subprocess.run([str(adb_bin), "-s", serial, "emu", "kill"], capture_output=True)
                emu.send_signal(signal.SIGTERM)
                try:
                    emu.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    emu.kill()
            if mock_proc.poll() is None:
                mock_proc.terminate()
                try:
                    mock_proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    mock_proc.kill()


if __name__ == "__main__":
    main()
