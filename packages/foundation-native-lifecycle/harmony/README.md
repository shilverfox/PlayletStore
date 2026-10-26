# Harmony native lifecycle

`@foundation/native-lifecycle@0.1.0-next.0` owns the existing Harmony native lifecycle and owner admission implementation in one HAR. It requires RNOH 0.84.4 and is built with the existing API24 toolchain. It imports only RNOH and OHOS SDK APIs; it does not depend on the application, Boot, Session, Permissions or AppInfo libraries.

## One native identity

`Index.ets` exports `HostLease`, `HostLifecycle`, `FoundationLifecycle`, `LifecycleProtocol`, `LifecycleInformation` and `FoundationLifecyclePackage`. `HostLifecycle` and `FoundationLifecycle` reside in the same source module. Import the public HAR exports from native host code; do not copy their implementation or install two versions into a single application. The existing application `FoundationHostServices.ets` only re-exports these same declarations and AppInfo for source compatibility.

The application owns actual Ability/window/page callbacks. Its trusted native lifecycle adapter calls `registerStage`, `stageEvent`, `unregisterStage`, `ability`, `attachPage` and `detachPage`. Existing callbacks and their order remain unchanged. Registering a stage does not imply visibility or ACTIVE. An admissible lease binds the exact owner object, context, stage, attached page and generation. A generation change revokes old leases synchronously before observer delivery. Observer and event listener exceptions cannot restore admission or prevent other callbacks. Never accept these native objects or state assertions from JS.

`HostLifecycle.observe`, `capture` and `assert` support native owners such as release realms. `processId`, `state`, `listeners`, `foreground`, legacy `visibility` and `emit` retain their existing behavior. The process UUID belongs to this class; module realm UUIDs and event sequence numbers belong to each `FoundationLifecycle` instance. Foreground ability-name membership and exact context owner identity remain separate checks. The legacy `visibility` helper retains its original name-set behavior and is not a substitute for exact stage/page admission.

## Native registration

Install this HAR and the matching RNOH HAR using OHPM. If resolving local binary HARs, the top-level application should override `@rnoh/react-native-openharmony` to that exact verified RNOH artifact. Register one ETS `new FoundationLifecyclePackage(ctx)` in `getRNOHPackages` and one C++ `foundation::lifecycle::LifecyclePackage` in `PackageProvider::getPackages`. Do not retain a second `FoundationLifecycle` branch in a host package factory/delegate.

For C++, add the installed library `src/main/cpp` to target include directories and include `FoundationLifecyclePackage.h`. It contains only the Lifecycle delegate and its three bridge method descriptors, with no host implementation dependency.

```cmake
target_include_directories(rnoh_app PRIVATE
  "${OH_MODULES_DIR}/@foundation/native-lifecycle/src/main/cpp")
```

## RN contract and disposal

`FoundationLifecycle.getSnapshot({protocolVersion:1})` accepts exactly that one property and returns `schemaVersion`, `processId`, `realmId`, `sequence`, `appState`, `event` and `timestamp`. The event is `snapshot` for reads. `addListener('FoundationLifecycle')` and `removeListeners(count)` retain RNOH event-emitter bookkeeping. Valid native events advance the per-instance sequence even when there are no JS subscribers. Invalid listener counts do not subtract subscriptions. Destruction closes the module, resets subscriptions and removes its exact listener from the shared set; valid later snapshots reject `E_DISPOSED`.

Harmony preserves plain Error messages `E_UNSUPPORTED`, `E_BACKGROUND` and `E_DISPOSED`; it does not introduce a mobile code-property wrapper. Native lifecycle state is derived from Ability/stage visibility and activity. `lowMemory` is an emitted event, not a replacement app state. This extraction does not claim that Harmony's callback transitions are identical to Android or iOS.

## Build and evidence

From the repository's existing Harmony application directory, with the installed DevEco SDK/JBR/Node/OHPM on PATH and the existing shared caches:

```sh
cd apps/harmony/harmony
ohpm install
node /Applications/DevEco-Studio.app/Contents/tools/hvigor/bin/hvigorw.js \
  --mode module -p product=default -p module=foundation_native_lifecycle@default \
  -p buildMode=release assembleHar --no-daemon
```

Use DevEco's bundled Node for hvigor; the application production script separately selects Node24 for Metro. The authored HAR source/config/header are distributable inputs. `BuildProfile.ets`, `oh-package-lock.json5`, `.hvigor`, `oh_modules` and build directories are generated and do not belong to the source delivery whitelist. OHPM-generated HAR metadata may include SDK/source-root fields beyond the authored manifest.

Actual source tests retain exact stage/context/page/generation admission, synchronous revocation, multiple abilities, event sequence and cleanup; SDK/window/UUID ports used in host execution are explicit and are not Harmony-device evidence. Current build/test evidence is recorded under `artifacts/foundation-v2/native-lifecycle/harmony`. A binary-HAR consumer and device runtime require separate verification; they are not implied by a successful HAR build.
