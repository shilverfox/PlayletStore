# Main iOS scene acceptance

Run from the repository root on macOS with Node 24, Ruby/CocoaPods and the supported Xcode/RN dependencies installed. Use a **dedicated existing simulator**, not a personal device. Record `xcrun simctl list devices available -j` and choose its UDID as `SCENE_DEVICE`. This suite never uninstalls the main app or erases a device. It preserves existing installation identity and uses the public controlled Files staging namespace for test evidence.

The current runtime matrix is iOS 26.5 and 27.0 with the installed 27.1 SDK. Actual scene disconnect/reconnect, duplicate-owner and stale-callback branches also have production-Swift behavior tests using explicit UIKit/RN ports in `tools/release-boundary/ios-scene.test.mjs`; those tests are not OS-generated disconnection evidence. Runtime evidence separately covers real windows, foreground/background, native recovery, retry, prepared reload and URLs.

## Prepare unique locations

Run these from the repository root; substitute one selected existing dedicated UDID. Use a new evidence directory for every rerun. Do not reuse a personal simulator or another agent's active device.

```sh
export PATH="/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin:$PATH"
node --version
export SCENE_DEVICE="<dedicated simulator UDID>"
export SCENE_EVIDENCE="$PWD/artifacts/foundation-v2/ios-scene/main-host-rerun-$(date +%Y%m%d-%H%M%S)"
export SCENE_WORK="$(mktemp -d -t foundation-main-scene)"
mkdir -p "$SCENE_EVIDENCE"
export SCENE_ORIGINAL_PRODUCTION_APP="$SCENE_WORK/Production.app"
export SCENE_ORIGINAL_INTERNAL_APP="$SCENE_WORK/Internal.app"
export SCENE_ORIGINAL_MAP="$SCENE_EVIDENCE/production.jsbundle.map"
xcrun simctl list devices available -j > "$SCENE_EVIDENCE/devices-before.json"
```

The Node path above is this workstation's installed runtime; on another runner use its Node 24 installation. CocoaPods/Xcode and mobile dependencies must already satisfy the repository setup. If the selected simulator is shut down, boot only that selected device and wait for `xcrun simctl bootstatus "$SCENE_DEVICE" -b` before installation. Do not rebuild root dependencies while the native build is bundling JS.

## Build and preserve original products

Main builds always use `artifacts/ios-derived`. Run Xcode commands sequentially. Do not run a root dependency rebuild concurrently with a JS bundling phase.

```sh
node --test tools/runtime-acceptance/ios-scene-state.test.mjs tools/release-boundary/ios-scene.test.mjs
SOURCEMAP_FILE="$SCENE_ORIGINAL_MAP" node packages/tooling/sign-ios-simulator.mjs --configuration Production --report "$SCENE_EVIDENCE/production-signature.json" > "$SCENE_EVIDENCE/production-build.log" 2>&1
cp -cR artifacts/ios-derived/Build/Products/Production-iphonesimulator/Boilerplate.app "$SCENE_ORIGINAL_PRODUCTION_APP"
tar -czf "$SCENE_EVIDENCE/original-production.app.tgz" -C "$SCENE_WORK" Production.app
```

The helper uses local Simulator identity `-`, a temporary LOCALTEST entitlement and Xcode's real link/sign phases; it uses no distribution certificate or profile. Archive `artifacts/ios-derived/Build/Products/Production-iphonesimulator/Boilerplate.app` before any test substitution, retaining the built plist, executable, JS/map and SHA/inventory. If a source map is required, set `SOURCEMAP_FILE` to a new absolute evidence path before invoking the helper. The Production plist must remain internal `NO`, without camera/debug scheme/font/local-network exceptions.

Use the original signed app with the original Production bundle first:

```sh
node tools/runtime-acceptance/ios-main-scene-run.mjs --device "$SCENE_DEVICE" --app "$SCENE_ORIGINAL_PRODUCTION_APP" --map "$SCENE_ORIGINAL_MAP" --expect original --output "$SCENE_EVIDENCE/original-production"
```

This asserts one real native RN start and an active scene, then captures a screenshot. Inspect the screenshot: the default unconfigured host displays its existing `Host configuration required` RN page. This demonstrates scene/RN startup, not configured business readiness.

## Freeze a test-only RN probe

Use the temporary engineering directory created above; the command below enters `apps/mobile` only for the bundler:

```sh
shasum -a 256 tools/runtime-acceptance/ios-main-scene-probe.js tools/runtime-acceptance/rspack.main-scene.mjs > "$SCENE_EVIDENCE/probe-input-sha256.log"
(cd apps/mobile && node node_modules/@react-native-community/cli/build/bin.js bundle --platform ios --dev false --config ../../tools/runtime-acceptance/rspack.main-scene.mjs --bundle-output "$SCENE_WORK/probe.jsbundle" --sourcemap-output "$SCENE_WORK/probe.jsbundle.map") > "$SCENE_EVIDENCE/probe-build.log" 2>&1
```

Capture the fixture/config SHA before bundling. Archive its actual output SHA/map. `ios-main-scene-probe.js` mounts a real RN UI, calls actual AppInfo and Boot APIs, subscribes to FoundationLifecycle/RN AppState/Linking, and records each realm into `foundation/staging/scene-probe/<realm>.json` using `FoundationFiles.writeTextAtomic`. Release console suppression is expected; missing console messages do not prove missing events. It calls `markHostReady` only after its own native host UI/metadata readiness. It does not acknowledge a business/release or create a Session.

```sh
node tools/runtime-acceptance/ios-main-scene-run.mjs --device "$SCENE_DEVICE" --app "$SCENE_ORIGINAL_PRODUCTION_APP" --bundle "$SCENE_WORK/probe.jsbundle" --map "$SCENE_WORK/probe.jsbundle.map" --output "$SCENE_EVIDENCE/production-probe"
```

The driver records its actual SHA, native sources, input app/bundle/map and native text sections **before installation**. It APFS clones the app, substitutes only the test JS resource, validates the simulator identity and unchanged native `__text`, then installs without uninstalling. The original archived Production product remains untouched. Each execution requires a new output directory. Later driver/fixture changes have their own SHA and reports; do not attribute older runs to newer tooling.

### The two signing layers

Xcode's `Boilerplate.app-Simulated.xcent` is linked into each Mach-O `__TEXT` XML+DER section and establishes LOCALTEST simulator identity. Its **outer** `Boilerplate.app.xcent` is an empty dictionary. These are different layers. Adding simulated identity again as outer signing entitlements can pass `codesign --verify` yet be rejected by macOS spawn policy.

The test driver preserves the existing embedded identity and re-seals cloned resources with the empty outer xcent, matching Xcode. This does not repair missing embedded identity in an unsigned app. An unsigned app must first be built through the helper; re-signing only its outer bundle is insufficient for Boot's Keychain access.

## Build a standalone XCTest UI runner

This runner has no production debug bridge. It drives public UI and the main app's existing native recovery button.

```sh
ruby tools/runtime-acceptance/create-ios-scene-ui-runner.rb "$SCENE_WORK/ui-runner"
xcodebuild -project "$SCENE_WORK/ui-runner/SceneUI.xcodeproj" -scheme SceneUI -configuration Debug -sdk iphonesimulator -destination "id=$SCENE_DEVICE" -derivedDataPath "$SCENE_WORK/ui-derived" ARCHS=arm64 CODE_SIGNING_ALLOWED=YES CODE_SIGN_IDENTITY=- build-for-testing
```

Set `SCENE_XCTESTRUN` to the actual generated `.xctestrun` under the temporary Products directory, for example after verifying exactly one match:

```sh
export SCENE_XCTESTRUN="$(find "$SCENE_WORK/ui-derived/Build/Products" -maxdepth 1 -name 'SceneUI_*.xctestrun' -print)"
test -f "$SCENE_XCTESTRUN"
```

 The following exact interface verifies its compiled fixture SHA before running. Run one UI invocation at a time and wait for the process/report to finish, including failures; a failed test may leave Xcode waiting for result collection. Preserve the failed `.xcresult` and terminate only an owned stuck Xcode process if necessary.

```sh
node tools/runtime-acceptance/run-ios-scene-ui.mjs --device "$SCENE_DEVICE" --xctestrun "$SCENE_XCTESTRUN" --compiled-test-source "$SCENE_WORK/ui-runner/SceneUI.swift" --test testBackgroundForegroundRetainsRN --output "$SCENE_EVIDENCE/lifecycle"
```

Check the actual Files events after UI execution: native `inactive → background → foreground`, RN `inactive → background → active`, strictly increasing native sequence, stable native realm/process and one JS mount. The production FoundationLifecycle implementation continues using existing UIKit process notifications; no duplicate synthetic notifications were added.

## Internal links, reload and recovery

After preserving Production, build the existing internal configuration once and archive it separately:

```sh
SOURCEMAP_FILE="$SCENE_EVIDENCE/internal.jsbundle.map" node packages/tooling/sign-ios-simulator.mjs --configuration Release --report "$SCENE_EVIDENCE/internal-signature.json" > "$SCENE_EVIDENCE/internal-build.log" 2>&1
cp -cR artifacts/ios-derived/Build/Products/Release-iphonesimulator/Boilerplate.app "$SCENE_ORIGINAL_INTERNAL_APP"
tar -czf "$SCENE_EVIDENCE/original-internal.app.tgz" -C "$SCENE_WORK" Internal.app
node tools/runtime-acceptance/ios-main-scene-run.mjs --device "$SCENE_DEVICE" --app "$SCENE_ORIGINAL_INTERNAL_APP" --bundle "$SCENE_WORK/probe.jsbundle" --map "$SCENE_WORK/probe.jsbundle.map" --output "$SCENE_EVIDENCE/internal-ready"
```

Using the UI runner interface above, run `testColdDeveloperURL`. Apple's `XCUIApplication.open(URL)` performs a synchronous actual URL launch. Verify the fresh realm records exactly one cold URL `foundation-debug://scene-probe-cold-sdk?case=main-scene` and no duplicate warm delivery. This assertion applies to the first realm of that actual cold start. RCT preserves its launch options through a prepared JS reload, so a later new realm can receive the original initialURL again; this suite does not promise URL consumption across all reloads or durable inbox deduplication. Run `testPreparedReloadRetainsInstallation` to invoke the existing internal `FoundationDebug.reload`, wait for a new RN realm and retain the same installation identity. Native traces must retain the scene window and must not repeat `host=prepared`.

For a warm request, preserve the current running internal realm and use:

```sh
node tools/runtime-acceptance/ios-scene-url-request.mjs --device "$SCENE_DEVICE" --url 'foundation-debug://scene-probe-warm-once?case=acceptance' --expect confirmation --output "$SCENE_EVIDENCE/warm-request"
```

An OS request returning zero is only acceptance, not delivery. Run `testConfirmPendingOpenURL` with the UI runner: it handles the actual English/Chinese Open dialog if present or existing consent if absent, then verifies the RN UI. Independently assert the exact nonce URL occurs **once** in actual `warm-url` Files evidence and the same realm remains mounted. A prior prompt-only test failed when UIKit reused consent; that failure is retained rather than classified as a native URL failure. On an installed original Production app, use `--expect rejection`; OS scheme rejection and direct native gate tests are distinct layers.

For pre-scene native failure, begin from a real healthy internal probe, then run:

```sh
node tools/runtime-acceptance/ios-scene-native-faults.mjs --device "$SCENE_DEVICE" --output "$SCENE_EVIDENCE/native-fault-recovery"
```

The driver verifies internal identity, invokes the existing `-FoundationBootFault` three times without reinstalling, then launches normally. It never writes Boot/Session/Keychain. Native Boot commits the failed attempts. The next scene shows native Recovery with no new probe realm or RN start. Run `testNativeRecoveryRetry` with the UI runner. Verify actual native recovery/start traces use the same window, one process preparation, a fresh admitted Boot/JS realm and the unchanged installation identity. Do not equate read-only payload inspection outside the app with independent HMAC verification.

Repeat the runtime sequence on both available supported runtimes. Retain original Production, test-JS and internal-fault results as separate scopes. This suite does not establish complete business configuration, Session migration or upgrades between previously published native package versions.

## Finish and clean up

Terminate only the owned main app and owned log/test clients. Archive product `.app.tgz`, JS/map, `.xcresult`, screenshots, logs, original-input SHA and JSON reports. Convert needed build input lists/test-run metadata to JSON. Delete the temporary app clones, UI project/Podfile if any, objects, copied sources/frameworks and temporary DerivedData. Preserve shared `artifacts/ios-derived`, all historical archives, native identities and simulator data. Shut down only simulators owned by this acceptance run; do not erase or uninstall them.

After recording input inventories and before discarding the temporary UI runner, preserve the actual `.xctestrun` and compiled fixture SHA in JSON. Do not retain the Xcode project or copied fixture as artifact evidence; the reusable source is the formal tool directory. For this controlled directory only, finish with:

```sh
xcrun simctl terminate "$SCENE_DEVICE" org.reactjs.native.example.Boilerplate
xcrun simctl shutdown "$SCENE_DEVICE"
rm -rf "$SCENE_WORK"
xcrun simctl list devices available -j > "$SCENE_EVIDENCE/devices-after.json"
```

An already terminated app may produce `found nothing to terminate`; record that result rather than erasing data to obtain a clean exit. Use the source file and runtime scope recorded at each execution start, not a later tool revision, when interpreting historical results.
