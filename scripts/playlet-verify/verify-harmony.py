#!/usr/bin/env python3
"""Live E2E regression of PlayletStore on OpenHarmony 6.1 API 23 Emulator + Local Mock Server (127.0.0.1:18080)."""
import argparse
import json
import pathlib
import shutil
import signal
import subprocess
import time
import zipfile

ROOT = pathlib.Path(__file__).resolve().parents[2]
MOBILE_PLAYLET_SRC = ROOT / "apps/mobile/src/playlet-store"
HARMONY_DIR = ROOT / "apps/harmony"
VERIFY_HAP_SCRIPT = HARMONY_DIR / "tooling/verify-rnoh-hap.cjs"
MOCK_SERVER = ROOT / "apps/playlet-mock-server/server.mjs"
BASE_HAP = ROOT / "artifacts/foundation-v2/revalidation-20261031T2345/harmony-controlled-image-system-r1/build/session-probe.hap"
DEFAULT_OUT = ROOT / "tmp/playlet-verify/playlet-harmony-home.jpeg"

TMP_SRC_COPY = HARMONY_DIR / "playlet-store-tmp"
TMP_ENTRY = HARMONY_DIR / "index.harmony-playlet-tmp.js"
TMP_BUNDLE = pathlib.Path("/tmp/playlet-harmony.bundle.js")
TMP_HAP = pathlib.Path("/tmp/playlet-harmony-live.hap")

DE = pathlib.Path("/Applications/DevEco-Studio.app/Contents")
HDC = DE / "sdk/default/openharmony/toolchains/hdc"
EMU = DE / "tools/emulator/Emulator"
OWNED = pathlib.Path.home() / ".cache/foundation-harmony-owned"
DEFAULT_TARGET = "127.0.0.1:12084"
DEFAULT_AVD = "Foundation_H18_API23_R1"
APP_ID = "org.foundation.sessionprobeimage20261102"

ENTRY_JS = """
import 'react-native-url-polyfill/auto';
import React, { useEffect } from 'react';
import { AppRegistry, TurboModuleRegistry } from 'react-native';
import PlayletStoreApp from './playlet-store-tmp/PlayletStoreApp';

function HarmonyPlayletRoot() {
  useEffect(() => {
    void (async () => {
      try {
        const boot = TurboModuleRegistry.get('FoundationBoot');
        if (boot && typeof boot.getState === 'function') {
          const st = await boot.getState();
          if (st && st.bootId && typeof boot.markHostReady === 'function') {
            await boot.markHostReady(st.bootId);
          }
        }
      } catch {}
    })();
  }, []);
  return React.createElement(PlayletStoreApp, { baseUrl: 'http://127.0.0.1:18080' });
}

AppRegistry.registerComponent('HarmonySessionProbe', () => HarmonyPlayletRoot);
"""


def run_hdc(target: str, *args, timeout: int = 45, check: bool = True) -> str:
    r = subprocess.run(
        [str(HDC), "-t", target, *map(str, args)],
        capture_output=True,
        text=True,
        timeout=timeout,
    )
    if check and r.returncode != 0:
        raise RuntimeError(f"hdc {' '.join(map(str, args))} failed: {r.stdout} {r.stderr}")
    return r.stdout.strip()


def verify_hap_zip_stored(hap_path: pathlib.Path) -> dict:
    print(f"[Playlet HarmonyOS] Verifying RNOH HAP ZIP_STORED guard via {VERIFY_HAP_SCRIPT.relative_to(ROOT)}...", flush=True)
    r = subprocess.run(
        ["node", str(VERIFY_HAP_SCRIPT), str(hap_path)],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
    )
    if r.returncode != 0:
        raise RuntimeError(
            f"verify-rnoh-hap.cjs failed for {hap_path}:\nSTDOUT:\n{r.stdout}\nSTDERR:\n{r.stderr}"
        )
    report = json.loads(r.stdout)
    assert report.get("ok") is True, f"Unexpected verify-rnoh-hap report: {report}"
    print("[Playlet HarmonyOS] RNOH HAP ZIP_STORED guard passed.", flush=True)
    return report


def build_harmony_playlet_hap() -> dict:
    try:
        if TMP_SRC_COPY.exists():
            shutil.rmtree(TMP_SRC_COPY)
        shutil.copytree(MOBILE_PLAYLET_SRC, TMP_SRC_COPY)
        TMP_ENTRY.write_text(ENTRY_JS)
        print(
            "[Playlet HarmonyOS] Bundling PlayletStoreApp with react-native bundle-harmony (RNOH 0.84.4)...",
            flush=True,
        )
        r = subprocess.run(
            [
                "npx",
                "react-native",
                "bundle-harmony",
                "--dev",
                "false",
                "--entry-file",
                TMP_ENTRY.name,
                "--bundle-output",
                str(TMP_BUNDLE),
            ],
            cwd=str(HARMONY_DIR),
            capture_output=True,
            text=True,
        )
        if r.returncode != 0:
            raise RuntimeError(f"bundle-harmony failed:\n{r.stdout}\n{r.stderr}")
        print(
            f"[Playlet HarmonyOS] Built RNOH Harmony bundle: {TMP_BUNDLE} ({TMP_BUNDLE.stat().st_size} bytes)",
            flush=True,
        )

        with zipfile.ZipFile(BASE_HAP, "r") as zin, zipfile.ZipFile(TMP_HAP, "w") as zout:
            for info in zin.infolist():
                if info.filename == "resources/rawfile/bundle.harmony.js":
                    continue
                data = zin.read(info.filename)
                ni = zipfile.ZipInfo(filename=info.filename, date_time=info.date_time)
                ni.compress_type = info.compress_type
                ni.external_attr = info.external_attr
                zout.writestr(ni, data)
            bi = zipfile.ZipInfo(
                filename="resources/rawfile/bundle.harmony.js",
                date_time=(2026, 11, 25, 14, 52, 0),
            )
            bi.compress_type = zipfile.ZIP_STORED
            zout.writestr(bi, TMP_BUNDLE.read_bytes())
        print(f"[Playlet HarmonyOS] Packaged RNOH HAP: {TMP_HAP} ({TMP_HAP.stat().st_size} bytes)", flush=True)
        return verify_hap_zip_stored(TMP_HAP)
    finally:
        if TMP_ENTRY.exists():
            TMP_ENTRY.unlink()
        if TMP_SRC_COPY.exists():
            shutil.rmtree(TMP_SRC_COPY, ignore_errors=True)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Live E2E verification of PlayletStore on OpenHarmony Emulator + local mock server.",
    )
    parser.add_argument(
        "--out",
        type=pathlib.Path,
        default=DEFAULT_OUT,
        help=f"Path to save the home screen screenshot (default: {DEFAULT_OUT.relative_to(ROOT)}).",
    )
    parser.add_argument(
        "--target",
        default=DEFAULT_TARGET,
        help=f"HDC target address (default: {DEFAULT_TARGET}).",
    )
    parser.add_argument(
        "--avd",
        default=DEFAULT_AVD,
        help=f"HarmonyOS emulator instance name (default: {DEFAULT_AVD}).",
    )
    parser.add_argument(
        "--keep-open",
        action="store_true",
        help="Keep the HarmonyOS emulator, app, rport tunnel, and mock server running after verification.",
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    target = args.target
    hdc_port = target.rsplit(":", 1)[-1]
    shot_path = args.out if args.out.is_absolute() else (ROOT / args.out)
    shot_path.parent.mkdir(parents=True, exist_ok=True)

    hap_guard_report = build_harmony_playlet_hap()

    mock_proc = subprocess.Popen(
        ["node", str(MOCK_SERVER)],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    emulator = None
    started_by_us = False
    try:
        time.sleep(0.8)
        assert mock_proc.poll() is None, "Mock server exited"
        print("[Playlet HarmonyOS] Local Mock Server running on http://127.0.0.1:18080", flush=True)

        subprocess.run([str(HDC), "kill", "-r"], capture_output=True, text=True, timeout=10)
        time.sleep(1.0)
        targets = subprocess.run([str(HDC), "list", "targets"], capture_output=True, text=True).stdout
        if target not in targets:
            print(f"[Playlet HarmonyOS] Starting emulator {args.avd} on {target}...", flush=True)
            emu_log = open("/tmp/playlet-harmony-emu.log", "w")
            emulator = subprocess.Popen(
                [
                    str(EMU),
                    "-start",
                    args.avd,
                    "-instancePath",
                    str(OWNED / "instances"),
                    "-imageRoot",
                    str(OWNED / "images"),
                    "-hdcPort",
                    hdc_port,
                    "-bootmode",
                    "coldboot",
                ],
                stdout=emu_log,
                stderr=subprocess.STDOUT,
                start_new_session=True,
            )
            started_by_us = True
            t_out = ""
            for _ in range(60):
                t_out = subprocess.run([str(HDC), "list", "targets"], capture_output=True, text=True).stdout
                if target in t_out:
                    break
                if emulator.poll() is not None:
                    raise RuntimeError("HarmonyOS emulator exited unexpectedly")
                time.sleep(2)
            else:
                raise RuntimeError(f"HarmonyOS emulator boot timeout (targets={t_out!r})")

        for _ in range(30):
            res = subprocess.run(
                [str(HDC), "-t", target, "shell", "param", "get", "bootevent.boot.completed"],
                capture_output=True,
                text=True,
            )
            if res.returncode == 0 and "true" in res.stdout.lower():
                break
            time.sleep(1)

        run_hdc(target, "shell", "aa", "force-stop", APP_ID, check=False)
        run_hdc(target, "shell", "bm", "uninstall", "-n", APP_ID, check=False)
        time.sleep(0.5)
        inst = run_hdc(target, "install", str(TMP_HAP), timeout=90)
        assert "success" in inst.lower(), f"Install failed: {inst}"
        run_hdc(target, "rport", "tcp:18080", "tcp:18080")

        t0 = time.time()
        aa_out = run_hdc(target, "shell", "aa", "start", "-a", "EntryAbility", "-b", APP_ID)
        launch_ms = round((time.time() - t0) * 1000.0, 1)
        print(f"[Playlet HarmonyOS] Launched EntryAbility ({launch_ms}ms): {aa_out}", flush=True)

        time.sleep(4.5)
        pid = run_hdc(target, "shell", "pidof", APP_ID, check=False).strip()
        run_hdc(target, "shell", "uitest", "screenCap", "-p", "/data/local/tmp/playlet-harmony.jpeg")
        run_hdc(target, "file", "recv", "/data/local/tmp/playlet-harmony.jpeg", str(shot_path))
        run_hdc(target, "shell", "uitest", "dumpLayout", "-p", "/data/local/tmp/playlet-harmony.json", check=False)
        run_hdc(
            target,
            "file",
            "recv",
            "/data/local/tmp/playlet-harmony.json",
            "/tmp/playlet-harmony-layout.json",
            check=False,
        )

        layout_path = pathlib.Path("/tmp/playlet-harmony-layout.json")
        layout_text = layout_path.read_text(errors="ignore") if layout_path.exists() else ""
        has_playlet = any(
            tok in layout_text for tok in ["PlayletStore", "剧场", "暗夜追凶", "逆光总裁", "VIP", "我的"]
        )

        summary = {
            "platform": f"OpenHarmony 6.1.0.115 API 23 Emulator ({args.avd})",
            "hapBytes": TMP_HAP.stat().st_size,
            "hapZipStoredVerified": hap_guard_report.get("ok", False),
            "pid": pid,
            "aaStartMs": launch_ms,
            "playletUiRendered": has_playlet,
            "screenshotPath": str(shot_path),
            "screenshotBytes": shot_path.stat().st_size if shot_path.is_file() else 0,
            "keepOpen": args.keep_open,
        }
        print("\n=== PLAYLET_LIVE_HARMONY_SUMMARY ===")
        print(json.dumps(summary, indent=2, ensure_ascii=False))
        assert pid, "HarmonyOS process not running"
        assert summary["screenshotBytes"] > 10000, "Screenshot failed"
        if args.keep_open:
            print(
                f"\n[Playlet HarmonyOS] --keep-open active: emulator ({target}) and mock server (pid={mock_proc.pid}) left running.",
                flush=True,
            )
    finally:
        if not args.keep_open:
            try:
                run_hdc(target, "shell", "aa", "force-stop", APP_ID, check=False)
                run_hdc(target, "fport", "rm", "tcp:18080 tcp:18080", check=False)
            except Exception:
                pass
            if started_by_us and emulator and emulator.poll() is None:
                emulator.send_signal(signal.SIGTERM)
                try:
                    emulator.wait(timeout=20)
                except subprocess.TimeoutExpired:
                    emulator.kill()
            if mock_proc.poll() is None:
                mock_proc.terminate()
                try:
                    mock_proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    mock_proc.kill()


if __name__ == "__main__":
    main()
