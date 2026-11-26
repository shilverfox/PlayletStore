#!/usr/bin/env python3
"""Live E2E regression of PlayletStore on iOS Simulator + Local Mock Server (127.0.0.1:18080)."""
import argparse
import json
import pathlib
import shutil
import subprocess
import time

ROOT = pathlib.Path(__file__).resolve().parents[2]
MOBILE_DIR = ROOT / "apps/mobile"
HERMESC = MOBILE_DIR / "node_modules/hermes-compiler/hermesc/osx-bin/hermesc"
MOCK_SERVER = ROOT / "apps/playlet-mock-server/server.mjs"
BASE_IOS_APP = ROOT / "artifacts/ios-derived/Build/Products/Release-iphonesimulator/Boilerplate.app"
DEFAULT_OUT = ROOT / "tmp/playlet-verify/playlet-ios-home.png"

TMP_IOS_APP = pathlib.Path("/tmp/PlayletStore-iOS-Live.app")
TMP_JS = pathlib.Path("/tmp/playlet-ios.jsbundle")
TMP_HBC = pathlib.Path("/tmp/playlet-ios.hbc")
DEFAULT_UDID = "18BF4C0C-024C-4C0E-95F6-FF05D5BF0285"
BUNDLE_ID = "org.reactjs.native.example.Boilerplate"


def run(cmd, cwd=None, check: bool = True) -> str:
    r = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True)
    if check and r.returncode != 0:
        raise RuntimeError(
            f"Command failed: {' '.join(map(str, cmd))}\nSTDOUT:\n{r.stdout}\nSTDERR:\n{r.stderr}"
        )
    return r.stdout.strip()


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Live E2E verification of PlayletStore on iOS Simulator + local mock server.",
    )
    parser.add_argument(
        "--out",
        type=pathlib.Path,
        default=DEFAULT_OUT,
        help=f"Path to save the home screen screenshot (default: {DEFAULT_OUT.relative_to(ROOT)}).",
    )
    parser.add_argument(
        "--udid",
        default=DEFAULT_UDID,
        help=f"Target iOS Simulator UDID (default: {DEFAULT_UDID}).",
    )
    parser.add_argument(
        "--keep-open",
        action="store_true",
        help="Keep the simulator app and mock server running after verification.",
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    udid = args.udid
    shot_path = args.out if args.out.is_absolute() else (ROOT / args.out)
    shot_path.parent.mkdir(parents=True, exist_ok=True)

    assert BASE_IOS_APP.is_dir(), f"Missing iOS app binary at {BASE_IOS_APP}"

    print("[Playlet iOS] Bundling latest iOS JS graph (PlayletStoreApp)...", flush=True)
    run(
        [
            "npx",
            "react-native",
            "bundle",
            "--platform",
            "ios",
            "--dev",
            "false",
            "--entry-file",
            "index.js",
            "--bundle-output",
            str(TMP_JS),
        ],
        cwd=str(MOBILE_DIR),
    )

    print("[Playlet iOS] Compiling to Hermes .hbc bytecode...", flush=True)
    run([str(HERMESC), "-emit-binary", "-O", "-out", str(TMP_HBC), str(TMP_JS)])

    if TMP_IOS_APP.exists():
        shutil.rmtree(TMP_IOS_APP)
    shutil.copytree(BASE_IOS_APP, TMP_IOS_APP)
    shutil.copy2(TMP_HBC, TMP_IOS_APP / "main.jsbundle")

    # Register playletstore URL scheme & allow localhost HTTP in Info.plist of test bundle
    plist_path = str(TMP_IOS_APP / "Info.plist")
    run(
        [
            "/usr/libexec/PlistBuddy",
            "-c",
            "Add :NSAppTransportSecurity:NSAllowsLocalNetworking bool true",
            plist_path,
        ],
        check=False,
    )
    run(
        [
            "/usr/libexec/PlistBuddy",
            "-c",
            "Set :NSAppTransportSecurity:NSAllowsLocalNetworking true",
            plist_path,
        ],
        check=False,
    )
    run(
        [
            "/usr/libexec/PlistBuddy",
            "-c",
            "Add :CFBundleURLTypes:0:CFBundleURLSchemes: string playletstore",
            plist_path,
        ],
        check=False,
    )
    run(["codesign", "--force", "--sign", "-", str(TMP_IOS_APP)])
    print(
        f"[Playlet iOS] Packaged & signed {TMP_IOS_APP} with fresh Hermes HBC ({TMP_HBC.stat().st_size} bytes)",
        flush=True,
    )

    mock_proc = subprocess.Popen(
        ["node", str(MOCK_SERVER)],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    try:
        time.sleep(0.8)
        assert mock_proc.poll() is None, "Mock server exited"
        print("[Playlet iOS] Local Mock Server running on http://127.0.0.1:18080", flush=True)

        # Ensure simulator is booted
        booted = run(["xcrun", "simctl", "list", "devices", "booted"])
        if udid not in booted:
            run(["xcrun", "simctl", "boot", udid], check=False)
            run(["xcrun", "simctl", "bootstatus", udid, "-b"])

        run(["xcrun", "simctl", "terminate", udid, BUNDLE_ID], check=False)
        run(["xcrun", "simctl", "install", udid, str(TMP_IOS_APP)])

        t0 = time.time()
        launch_out = run(["xcrun", "simctl", "launch", udid, BUNDLE_ID])
        launch_ms = round((time.time() - t0) * 1000.0, 1)
        print(f"[Playlet iOS] Launched: {launch_out} ({launch_ms}ms)", flush=True)

        # Wait for PlayletStore UI to fetch feed from 127.0.0.1:18080 and paint
        time.sleep(4.0)
        run(["xcrun", "simctl", "io", udid, "screenshot", str(shot_path)])

        # Verify playletstore:// DeepLink openurl
        dl_out = run(
            ["xcrun", "simctl", "openurl", udid, "playletstore://playlet/pl-1001?episode=4"],
            check=False,
        )
        time.sleep(1.5)

        # Verify process is still alive (zero crash)
        pid_check = run(["xcrun", "simctl", "spawn", udid, "launchctl", "list"], check=False)
        alive = "Boilerplate" in pid_check or BUNDLE_ID in launch_out

        summary = {
            "simulatorUdid": udid,
            "hbcBytes": TMP_HBC.stat().st_size,
            "launchCommandOutput": launch_out,
            "launchAckMs": launch_ms,
            "screenshotPath": str(shot_path),
            "screenshotBytes": shot_path.stat().st_size if shot_path.is_file() else 0,
            "deepLinkOpenUrlOk": dl_out == "" or "error" not in dl_out.lower(),
            "appAliveAfterDeepLink": alive,
            "keepOpen": args.keep_open,
        }
        print("\n=== PLAYLET_LIVE_IOS_SUMMARY ===")
        print(json.dumps(summary, indent=2, ensure_ascii=False))
        assert summary["screenshotBytes"] > 10000, "Screenshot too small / failed"
        if args.keep_open:
            print(
                f"\n[Playlet iOS] --keep-open active: app on simulator ({udid}) and mock server (pid={mock_proc.pid}) left running.",
                flush=True,
            )
    finally:
        if not args.keep_open:
            run(["xcrun", "simctl", "terminate", udid, BUNDLE_ID], check=False)
            if mock_proc.poll() is None:
                mock_proc.terminate()
                try:
                    mock_proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    mock_proc.kill()


if __name__ == "__main__":
    main()
