# Harmony native AppInfo HAR

`@foundation/native-app-info@0.1.0-next.0` extracts the existing Harmony AppInfo provider. Build dependency: RNOH0.84.4 / API24. The library owns `FoundationAppInfo`, its protocol/types, ETS factory and C++ delegate. It does not import host classes, HostLifecycle, Boot, Session, Files or HTTP libraries. Existing HostServices retains its lifecycle implementation and only re-exports AppInfo for source compatibility.

## Integration

Declare this source/binary HAR in OHPM, using the application's locked RNOH version/override. Add `FoundationAppInfoPackage` from `Index.ets` to the ETS provider, and `foundation::appinfo::AppInfoPackage` from installed `src/main/cpp/FoundationAppInfoPackage.h` to the C++ provider. Include that installed header directory and link the existing RNOH target. Remove the old host AppInfo factory/method table. There is no AppInfo-specific shared library.

The class inherits the normal `UITurboModuleContext` constructor; the library obtains the existing application's private filesDir from that RNOH context. No host class, arbitrary JS storage-root override, namespace migration or alternate identity service is introduced.

## Preserved protocol and identity

The one RN method is `FoundationAppInfo.getInfo({protocolVersion:1})`. Input must contain exactly that one property. Output retains schemaVersion, appId, hostVersion, buildId, platform, systemVersion, apiVersion, language, timeZone, screen and installationId. App metadata comes from bundleManager, OS/API fields from deviceInfo, locale/timezone from i18n and screen width/height from display pixels divided by densityPixels.

Installation identity remains `filesDir/foundation-app-info/installation.id`, exactly 32 lowercase hex characters, guarded by sibling identity.lock. Existing valid IDs are reused without rewriting; corrupt IDs fail rather than regenerate. The lock retains the 3-second monotonic Startup budget, 20ms maximum retry interval, specific OHOS contention codes, no-follow opens and original descriptor/error cleanup behavior. Creation retains the original one-write-exactly-32 requirement, file fsync, rename, parent fsync and partial-file cleanup. The implementation class and private identity method are moved byte-for-byte; this packaging change does not strengthen their commit semantics.

## Platform differences

Harmony uses ordinary application filesDir; this extraction does not claim Android noBackupFilesDir or iOS ApplicationSupport backup exclusion. Android/iOS and Harmony share the public 32-hex identity shape, but their lock APIs, write loops and commit primitives differ. Harmony keeps its existing rename-based path and UUID-derived temporary filename; it does not claim iOS O_EXCL/link-no-replace behavior or a new multi-process transaction protocol.

Harmony platform is `harmony`, systemVersion is osFullName and apiVersion is the SDK API string. iOS uses its OS-version string for apiVersion, while Android uses its SDK integer string. Screen dimensions are logical density-adjusted dimensions. There is no new attempt to rewrite these values to look identical across platforms.

Existing Harmony errors remain Error messages such as E_UNSUPPORTED / E_APP_INFO; unlike the mobile bridge's explicit code rejection, no new code-property error wrapper is introduced. Underlying SDK and cleanup errors retain their previous propagation/precedence. This ID is an application installation identifier, not a hardware or cross-app identity, and backup/uninstall behavior has not been redefined.

## Builds and evidence

For a source-HAR workspace, add foundation_native_app_info@default to the required products, use the existing DevEco SDK/JBR/bundled Node and shared OHPM cache, then:

```sh
ohpm install
RNOH_C_API_ARCH=1 node "$DEVECO_CONTENTS/tools/hvigor/bin/hvigorw.js" \
  --mode module -p product=default -p module=foundation_native_app_info@default \
  -p buildMode=release assembleHar --no-daemon
```

Acceptance includes a real HAR, default/production host HAPs, a new-identity binary-HAR consumer HAP, actual ArkTS/host-filesystem/lock regressions and preserved HostLifecycle tests. Explicit OS ports and host kernel-lock tests are not Harmony-device validation. Evidence is under artifacts/foundation-v2/native-app-info-harmony. No device, signing, deployment or formal publication is performed.
