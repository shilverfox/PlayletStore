# AppInfo real RN runtime acceptance

These are test tools, outside all npm/native package release allowlists.
`app-info-probe.js` is shared RN UI. Its only platform-specific input is the real
native consumer component name:

```js
import { registerAppInfoProbe } from "/absolute/repository/tools/runtime-acceptance/app-info-probe.js";
registerAppInfoProbe({
  componentName: "AppInfoConsumer",
  runId: "unique-run-id",
});
```

The probe calls the real `NativeModules.FoundationAppInfo.getInfo`, emits
`APPINFO_RUNTIME` JSON with realm/sequence/Hermes state and renders the result.
The missing lookup button deliberately requests an unregistered module name and
verifies the JS consumer guard; it does not remove the installed native bridge.

For Android, first inspect `adb devices -l` and available AVDs. Use the dedicated
`foundation_connectivity_delivery_api34_20261024` AVD on emulator-5580, preserving
its data. Start it only when not already running; never wipe or replace it:

```sh
$HOME/Library/Android/sdk/emulator/emulator -avd foundation_connectivity_delivery_api34_20261024 -port 5580 -no-window -no-audio -no-snapshot-load -no-snapshot-save
```

With its boot completed, prepared mobile Node/RN 0.84.0 dependencies and the final
external Debug APK, run from the repository with Node 24 on PATH:

```sh
python3 tools/runtime-acceptance/android-app-info.py \
  --apk /absolute/final/external-app-info-consumer-debug.apk \
  --serial emulator-5580 --port 8097 \
  --component-name AppInfoConsumer \
  --out-dir /absolute/new-artifacts-run-directory
```

The offline APK identity gate permits only `org.example.appinfoconsumer` before
any device operation. Existing evidence is never overwritten. The runner normal
installs the original APK, verifies the installed APK hash, serves test-only JS
through an unused Metro port and sets only this app's temporary debug preference.
Shared JS dependencies are read through a temporary link; no native build or
installed native source modification occurs.

Checks include original metadata/32hex ID, same-process JS realm reload, process
cold start, controlled missing lookup, corrupt ID and FIFO rejection, and restored
original ID. Fault injection renames the original `installation.id` to a protected
backup and restores it in `finally`; there is no `pm clear` or identity reset.

The runner captures real screenshots, UIAutomator trees, activity/logcat evidence,
served JS and hashes. Metro's multipart progress frames are separated from its JS
body so every native load can be compared byte-for-byte. The runner restores its
app preference, removes only its own reverse mapping, observes the actual stopped
PID state, stops Metro and removes its temporary workspace. It preserves app data
and shared caches. Stop the emulator afterward only if you started it for this
run, using `adb -s emulator-5580 emu kill`; do not delete its AVD/data.

This verifies a frozen native binary through a development JS probe. It is not a
native version upgrade, release signing, backup/restore or crash-during-commit
acceptance. iOS may reuse the same probe with its own component name and evidence
collector.

Harmony's original independent binary-HAR AppInfo consumer is exercised by
`harmony-app-info.py`. It pins the archived HAP/HAR, final npm archive, dedicated
`Foundation_H18_API23_R1` instance and HDC target `127.0.0.1:12084`; no rebuilding,
JS replacement, Boot/Session bypass or data reset is performed. The first-install
driver refuses a pre-existing emulator and refuses replacing an already installed
consumer. Run it only when those conditions hold:

```sh
python3 tools/runtime-acceptance/harmony-app-info.py --out /absolute/new-batch
```

After the recorded first run the application stays installed with its data. Do not
uninstall it to replay this driver. For an existing installation use the recorded
`aa force-stop` / `aa start` and UI capture commands in
`artifacts/foundation-v2/native-app-info-harmony/runtime/original-r1/commands.json`
against the explicitly inspected owned target. The official launcher started by
the driver is shut down in cleanup; unrelated instances are preserved. First and
process-cold-start checks read real native JSON from the UI tree and screenshots.
The release consumer has no JS-only reload control; no such reload, native upgrade
or physical-device verification is claimed. Unsupported `hilog -d` failures remain
in evidence and are not used for assertions.

Fast tool guards can run without a device or native build:

```sh
python3 tools/runtime-acceptance/android-app-info-boundaries.test.py
```

They cover the offline APK identity gate and observed stopped/running/unknown PID
states. A recorded runtime must retain its own execution inputs; later tool-only
guard changes must not be reported as if the full device sequence used that newer
runner revision.

- [Native Lifecycle installed-package runtime acceptance](LIFECYCLE.md) — final native bridge and public SDK, real Android/iOS OS events, scoped disposal, source hashes and cleanup.
- [Security installed-package and old-data acceptance](SECURITY.md) — real secure storage and integrity operations across captured-old/final/captured-old native products, installed SDK and preserved application identity.
- [Permissions installed-package runtime acceptance](PERMISSIONS.md) — Android real RN bridge, native policy, system denial/grant, Settings round-trip and process cold start; explicit physical-flight and other-platform limits.

## Core Federation probe

`build-core-federation.py` compiles test-only real Repack hosts and remotes using
the production [Core sharing policy](../../docs/foundation-v2/federation-core.md).
`core-federation-runtime.py` exercises compatible first/cold starts, an exact
version conflict and a missing host provider through real RN/Hermes and native
ScriptManager transport. It uses the archived native products and owned emulator
identities pinned in the runner. Inspect those prerequisites before execution;
these are repository acceptance tools, not an independent consumer generator.

Use an unused port and new absolute output directories inside this batch:

```sh
python3 tools/runtime-acceptance/build-core-federation.py \
  --port 19087 --out "$PWD/artifacts/foundation-v2/core-federation/new-build"
python3 tools/runtime-acceptance/core-federation-runtime.py \
  --platform android \
  --build "$PWD/artifacts/foundation-v2/core-federation/new-build" \
  --out "$PWD/artifacts/foundation-v2/core-federation/runtime/new-android"
```

For iOS select `--platform ios` and a different new runtime directory. The runner
temporarily substitutes test JS in an app copy and preserves its embedded native
identity; it does not produce a distribution-signed application. No app-data reset,
Boot/Session authority rewrite or native version upgrade is part of this probe.

The negative cases intentionally reach raw MF errors, which can resolve nullish
and enter RN global error handling. They establish rejection before the exposed
remote module body, not graceful recovery, a JavaScript sandbox or a complete
signed-module/health/rollback flow. Container/runtime scaffolding executes first.
Normal product installation must reject incompatible manifests before transport.
Keep failed tool runs and bind each result to its actual build and runner source;
Android and iOS evidence may use different observation revisions.
