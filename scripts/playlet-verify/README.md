# PlayletStore Tri-Platform Live Verification Tooling

Standardized end-to-end live verification scripts for **Android**, **iOS**, and **HarmonyOS** against the local PlayletStore mock server (`apps/playlet-mock-server/server.mjs` on `http://127.0.0.1:18080`).

All scripts resolve the repository root dynamically and save captured screenshots under `tmp/playlet-verify/` by default (override with `--out <path>`).

## Quick Start

### 1. Android (`verify-android.py`)

Builds the `arm64-v8a` release APK (with Session Lite + `PlayletAuthProvider`), starts the local mock server, boots the API 34 emulator, configures `adb reverse tcp:18080`, verifies `JS_READY`, captures a screenshot, and validates `playletstore://` deep link resolution.

```bash
# Full headless verification (CI / automated regression)
python3 scripts/playlet-verify/verify-android.py

# Interactive demo mode (visible emulator window + keep emulator & mock server open)
python3 scripts/playlet-verify/verify-android.py --visible --keep-open

# Fast interactive relaunch reusing the already-built release APK
python3 scripts/playlet-verify/verify-android.py --skip-build --visible --keep-open

# Custom screenshot output path
python3 scripts/playlet-verify/verify-android.py --out tmp/playlet-verify/custom-android.png
```

**Flags**:
- `--visible` — Omit `-no-window` so the emulator window is visible for watching/interaction.
- `--keep-open` — Do not force-stop the app, tear down `adb reverse`, kill the emulator, or stop the mock server on exit.
- `--skip-build` — Reuse existing `apps/mobile/android/app/build/outputs/apk/release/app-release.apk`.
- `--out <path>` — Screenshot output path (default: `tmp/playlet-verify/playlet-android-home.png`).
- `--avd <name>` / `--port <port>` — Override AVD name (`foundation_b15b_ui_probe_api34`) or console port (`5586`).

---

### 2. iOS (`verify-ios.py`)

Bundles the latest iOS JS graph, compiles Hermes `.hbc` bytecode, packages & ad-hoc signs the simulator `.app` with `playletstore://` URL scheme and localhost ATS enabled, boots the iOS Simulator, captures a screenshot, and verifies deep link handling.

```bash
# Standard iOS Simulator verification
python3 scripts/playlet-verify/verify-ios.py

# Custom screenshot path or keep simulator app & mock server open
python3 scripts/playlet-verify/verify-ios.py --out tmp/playlet-verify/custom-ios.png --keep-open
```

**Flags**:
- `--out <path>` — Screenshot output path (default: `tmp/playlet-verify/playlet-ios-home.png`).
- `--udid <udid>` — Override target simulator UDID.
- `--keep-open` — Leave the simulator app and mock server running on exit.

---

### 3. HarmonyOS (`verify-harmony.py`)

Bundles `PlayletStoreApp` with `react-native bundle-harmony` (RNOH 0.84.4), repacks the RNOH HAP with `ZIP_STORED` rawfile bundle, **automatically enforces the `ZIP_STORED` guard via `node apps/harmony/tooling/verify-rnoh-hap.cjs <hap-path>`**, starts the OpenHarmony API 23 emulator, configures `hdc rport tcp:18080`, launches `EntryAbility`, dumps layout, and captures a screenshot.

```bash
# Standard HarmonyOS Emulator verification
python3 scripts/playlet-verify/verify-harmony.py

# Custom screenshot path or keep emulator & mock server open
python3 scripts/playlet-verify/verify-harmony.py --out tmp/playlet-verify/custom-harmony.jpeg --keep-open
```

**Flags**:
- `--out <path>` — Screenshot output path (default: `tmp/playlet-verify/playlet-harmony-home.jpeg`).
- `--target <host:port>` / `--avd <name>` — Override HDC target (`127.0.0.1:12084`) or emulator instance (`Foundation_H18_API23_R1`).
- `--keep-open` — Leave the HarmonyOS emulator, app, `rport` tunnel, and mock server running on exit.
