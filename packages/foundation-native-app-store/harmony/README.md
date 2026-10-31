# Harmony native AppStore opener

<!-- foundation-current-packages:start -->

`@foundation/native-app-store@0.1.0-next.1` owns the `FoundationAppStore` RN module, its native-only trusted configuration, ETS factory and C++ delegate. Its canonical Lifecycle dependency is `@foundation/native-lifecycle@0.1.0-next.1`.

```sh
npm install @foundation/native-app-store@0.1.0-next.1 @foundation/native-lifecycle@0.1.0-next.1
```

<!-- foundation-current-packages:end -->

RNOH 0.84.4 is an external OHPM build dependency. Use the application's exact verified RNOH HAR and a single canonical Lifecycle HAR. This package contains no Boot, Session, credentials, Files, HTTP, Upgrade policy controller, Config client or debug page.

## Trusted native configuration

The default contains an empty scope and no targets. Before registering or constructing a module, the trusted native host may explicitly call:

```ts
FoundationAppStoreConfiguration.configure({
  scope: {
    appId: "business-app",
    binaryAppId: "org.example.business",
    environment: "production",
    platform: "harmony",
    channel: "internal",
  },
  targets: [
    {
      appId: "business-app",
      binaryAppId: "org.example.business",
      environment: "production",
      platform: "harmony",
      channel: "internal",
      targetId: "approved-internal-release",
      uri: "https://releases.example.test/application",
      distribution: "internal",
    },
  ],
});
new FoundationAppStorePackage(ctx);
```

These are illustrative values, not an approved production target. Production hosts must retain the empty default until a distribution target is approved. Do not load targets or URLs from JS, launch props, user input or remote configuration. A signed Upgrade policy selects a compiled target ID; it does not authorize a new native URL.

The package's optional second native argument can supply the same configuration. Omitting it adopts the already configured snapshot, or freezes the empty default; omission never reconfigures an existing policy to empty. Direct module construction also freezes the default/configuration. The first successful `configure` or `snapshot` freezes the process policy. Repeating the same value is idempotent; a changed value throws `E_CONFIGURATION_FROZEN`. Invalid configuration throws `E_INVALID_CONFIGURATION` before freezing. Equality uses fixed scope/target field order and preserves target-array order. Inputs and returned snapshots are defensive deep copies, so modifying either cannot change stored policy. There is no reset or JS configuration method. Install exactly one library version in a process.

The native configuration validates structure and string limits. Dispatch still independently validates the actual bundle identity, exact full scope, unique target ID, exact URI and supported distribution. The existing private Upgrade/Config catalog validator remains its sole JS validator; this extraction does not copy it or claim a public Upgrade SDK. Build-time catalog validation, including its stricter dot/encoded-path rules, must remain in the trusted host configuration pipeline.

## Preserved bridge and explicit admission enhancement

`FoundationAppStore.openAppStore` retains one async argument with exactly `protocolVersion:1`, `appId`, `binaryAppId`, `environment`, `platform`, `channel`, `targetId`, and `uri`. Success is exactly `{schemaVersion:1,opened:true,platform:'harmony',channel,targetId}`. Errors retain `AppStoreError.code` and message: `E_DISPOSED`, `E_INVALID_ARGUMENT`, `E_UNSUPPORTED`, `E_TARGET_REJECTED`, `E_BACKGROUND`, `E_BUSY`, or `E_UNAVAILABLE`.

Closed and invalid-input checks retain priority. A valid request with no configured targets rejects `E_UNSUPPORTED` before lifecycle or OS access. Harmony still supports only approved internal HTTPS URLs with the existing native grammar; credentials, query strings, fragments, HTTP and public distributions are rejected. This does not implement an AppGallery product-page scheme or prove a store installation.

The library replaces the old global state/Ability-name check with `HostLifecycle.capture(context)` immediately before dispatch. The context must own a current, shown, active stage and a unique attached page. A foreign context with an equal Ability name, an obsolete stage or a detached page cannot open a link. This is an explicit security improvement over the former host implementation, rather than a byte-identical extraction. The canonical Lifecycle implementation is imported from its public HAR; it is not copied into this library.

`openLink(uri,{appLinkingOnly:false})`, process-wide static busy, destruction and late-result handling retain their original behavior. Busy remains held until the OS promise's own `finally`; multiple module instances share it. Destruction suppresses a late result without prematurely clearing busy. A legitimate external open may background the application, so the old foreground lease is not asserted after OS completion. There is no native cancel API and no promise to dismiss or undo an external OS action.

`opened:true` means only that the OS API accepted the request. It proves neither page reachability, marketplace routing, download, installation nor host compatibility. It must never mark an Upgrade policy compatible or admit modules. Boot/Session owner disposal and the existing Upgrade facade's cancellation remain host responsibilities.

## Native registration and builds

Register one `FoundationAppStorePackage` in the ETS provider and one `foundation::appstore::AppStorePackage` in the C++ provider. Include the installed HAR's `src/main/cpp/FoundationAppStorePackage.h` and link the existing RNOH target. Remove the former host factory/method-table registration when integrating; do not register both. The native method table exposes only `openAppStore`, not `configure` or `snapshot`.

For source HAR builds, register `foundation_native_app_store@default` in a normal DevEco project, install exact dependencies through OHPM, then run:

```sh
RNOH_C_API_ARCH=1 node "$DEVECO_CONTENTS/tools/hvigor/bin/hvigorw.js" \
  --mode module -p product=default -p module=foundation_native_app_store@default \
  -p buildMode=release assembleHar --no-daemon
```

Reuse shared SDK/OHPM/hvigor caches. For binary consumption, install the HAR plus its canonical Lifecycle and RNOH dependencies in the consumer's own graph with explicit normal OHPM overrides where required. Development HAR locks and generated `BuildProfile.ets` are not portable authored delivery inputs.

Current actual-source tests live in `src/test/native-app-store-library.test.cjs`. They execute the actual ETS and canonical Lifecycle source against explicit RNOH/OS ports, plus a hash-locked pre-extraction test fixture. These are host source tests, not Harmony-device or marketplace evidence. Build and runtime acceptance must be recorded separately under `artifacts/foundation-v2/native-app-store/harmony`; do not infer OS support from the project-compatible SDK label or from a successful source test.
