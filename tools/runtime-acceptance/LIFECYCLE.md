# Native Lifecycle installed-package runtime acceptance

This runner tests the actual `FoundationLifecycle` bridge with the independently
installed public `@foundation/lifecycle` SDK and `@foundation/core`. It never
synthesizes lifecycle events. Android Home/foreground activity operations and iOS
Settings/consumer activation cause real OS transitions. A separate raw native
listener remains active after coordinator disposal, proving that real native
callbacks continue while the disposed SDK receives none.

## Inputs and version scope

The completed batch is recorded in
[`mobile/verification.json`](../../artifacts/foundation-v2/native-lifecycle/mobile/verification.json).
Its exact tarballs, hashes and installed file checks are in
`mobile/external-inputs.json` and `mobile/external-installed-source-proof.json`.

- `@foundation/native-lifecycle@0.1.0-next.0`: complete native bridge.
- `@foundation/lifecycle@0.1.0-next.0`: public compiled JS coordinator.
- `@foundation/core@0.1.0-next.0`: actual scope implementation.
- `@foundation/connectivity@0.1.0-next.1`: original generated consumer capability.
- The actual installed generator used for this mobile build was
  `@foundation/native-consumer@0.1.0-next.1`.

The final package graph later advanced the generator to `.3` for optional Harmony
integration. NativeLifecycle, its SDK/Core and Connectivity package bytes used
here are unchanged in that final graph. The independent
[installed `.1`/`.3` parity report](../../artifacts/foundation-v2/native-lifecycle/independent-generator-r3-parity.json)
compares two Android/iOS identities and finds all 28 generated files equal for
each. This links mobile source equivalence; it does **not** mean these apps were
generated or run by `.3`. `mobile/final-r3-package-linkage.json` keeps that distinction.

Generate the standard `LifecycleConsumer` with identity
`org.example.lifecycleconsumer` using the installed CLI, install the final native
package/SDK/Core tarballs normally, and use standard RN CLI autolinking, Gradle and
CocoaPods. No repository source links, copied host implementations, private
postinstall scripts or edits to generated Swift/PBX/App/index are required. The
normal CocoaPods project/plist integration is retained. Main host Production and
internal builds are separate evidence from this external consumer.

## Original products and test JS

First build and archive the unmodified generated Android Debug APK and unsigned
iOS simulator Release app. Verify the intended application ID before installation.
The standard generated page remains Connectivity; it is not relabeled as a
Lifecycle test page.

`lifecycle-probe.js` is a test-only additional entry copied into the installed
consumer workspace. The runner records its hash and its own hash **at execution
start**, plus installed published package file hashes. This tooling is excluded
from npm capability packages.

Android installs the original Debug APK unchanged and runs a dedicated Metro
configuration that rewrites only the test bundle entry. Raw device bundle HTTP
responses are archived, including multipart progress when present; the separate
`served-javascript-proof.json` identifies the actual JS payload delivered to
Hermes. These are not the original generated page's runtime results.

iOS bundles the test entry using that consumer's normal Metro toolchain and
creates a temporary product-only copy of the original Release app. It asserts
that **only `main.jsbundle` changes**; Mach-O and all other native files retain
their original hashes. The original app archive and JS-only probe app archive are
separate. The copy installs normally without changing signing policy, ATS,
permissions or native source. Both runtimes report actual `HermesInternal`.

## Commands and owned devices

The runner intentionally accepts one test application identity and these explicit
owned devices. It rejects another APK/app identity before any device mutation.
It requires a fresh output directory, preserving prior attempts.

```sh
python3 tools/runtime-acceptance/lifecycle-runtime.py \
  --platform android \
  --consumer /absolute/temporary/LifecycleConsumer \
  --apk /absolute/temporary/LifecycleConsumer/android/app/build/outputs/apk/debug/app-debug.apk \
  --device emulator-5580 \
  --avd foundation_connectivity_delivery_api34_20261024 \
  --metro-port 8097 \
  --output artifacts/your-batch/android-runtime

python3 tools/runtime-acceptance/lifecycle-runtime.py \
  --platform ios \
  --consumer /absolute/temporary/LifecycleConsumer \
  --ios-app /absolute/DerivedData/Build/Products/Release-iphonesimulator/LifecycleConsumer.app \
  --device 173917FB-915D-4908-9823-3574ED1DBF52 \
  --output artifacts/your-batch/ios-runtime
```

The iOS device is `FoundationSceneConsumer_26_5_20261025` (iOS 26.5). The Android
AVD is API 34. Read inventory first; do not substitute an unrelated serial/UDID.
The runner starts these devices only if needed and normally stops what it starts.
No wipe, uninstall, data reset, permission expansion or old-device deletion is
performed. Android uses a unique, otherwise unused Metro port and an ephemeral
loopback collector port; only those reverse mappings are removed. Existing owned
consumer development preferences are protected and restored. Actual process,
command and cleanup results remain in the report.

The collector accepts a unique test session's JSON. Probe controls are `idle`,
`checkpoint`, `dispose` and `stop`; they dispose JS scopes/coordinator or remove
subscriptions. They do not emit native lifecycle events. The separate Harmony
runner can reuse this same probe with its own componentName, loopback routing and
explicit engine/runtime evidence.

## Acceptance and limits

The completed Android and iOS runs each observed:

- A real foreground snapshot with stable processId/realmId.
- Actual `inactive → background → foreground`, with monotonic native sequence.
- One background-policy resource release.
- Explicit scope and coordinator disposal, repeated idempotently, with one
  explicit resource release and one SDK native unsubscribe.
- A second actual OS background/foreground cycle: three raw native events,
  zero deliveries to the disposed coordinator, and one final raw unsubscribe.

Android screenshots, UIAutomator XML and `dumpsys activity top` follow the
[Android runtime capture skill](/Users/lee/.codex/skills/jingming-ainative-android-runtime-capture/SKILL.md).
iOS screenshots and the serialized native records provide the corresponding
evidence. Loopback records are test transport, not a production platform service.

The native-module invalidation fences are exercised separately by actual Kotlin
and Objective-C++ source tests with explicit platform/RN ports. Coordinator
`dispose()` on device does not invalidate the native module; the raw observer
intentionally proves it remains alive. This batch does not claim native reload,
process-death recovery, real low-memory pressure, Android multi-window,
iOS 27 Lifecycle runtime, physical devices, distribution signing or deployment.

The main Android internal build's R1 failed to resolve the present ScanActivity
under incremental Kotlin compilation. R2 used the same source with
`-Pkotlin.incremental=false` and built successfully. Both logs remain. No scanner
source fix was made; this comparison alone does not establish a definitive cache
corruption diagnosis.

After archiving products, logs, maps, hashes and screenshots, remove the complete
owned external workspace (including npm/Pods/build output) and its newly created
default DerivedData. Retain the main fixed `artifacts/ios-derived`, shared Gradle,
CocoaPods/Xcode caches and device data. `mobile/cleanup.json` records actual removal
and final device/port observations.
