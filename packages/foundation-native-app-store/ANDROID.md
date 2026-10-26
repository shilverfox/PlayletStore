# Android native AppStore opener

<!-- foundation-current-packages:start -->

Native identity: `@foundation/native-app-store@0.1.0-next.0`.

<!-- foundation-current-packages:end -->

This is an Android library, with no JavaScript entry and no embedded distribution targets. Its single RN module is `FoundationAppStore`; its only bridge method is `openAppStore`. It requires the host's normal React Android dependency/version selection. The source AAR fixture has compiled against React Android 0.84.0, Java 17 and Android SDK 35; other combinations require their own build verification.

The standard React Native CLI registration is `new org.foundation.appstore.FoundationAppStorePackage()`. Configure the approved catalog from trusted native startup before RN creates that package:

```kotlin
import org.foundation.appstore.AppStoreHostConfiguration
import org.foundation.appstore.FoundationAppStoreConfiguration

// approvedScope/approvedTargets come from the host's compiled catalog.
FoundationAppStoreConfiguration.configure(
  AppStoreHostConfiguration(approvedScope, approvedTargets)
)
```

The constructor copies the scope, target list and every target map into immutable collections. The first `configure`, package creation or module initialization freezes the process policy. Calling `configure` again with structurally equal maps and the same ordered target list succeeds; different values throw `IllegalStateException("E_CONFIGURATION_FROZEN")`. There is no reset or JS configuration setter. A zero-argument package adopts an existing policy, or freezes empty defaults. An optional explicit package configuration uses the same rule; do not manually register a second package alongside autolink.

The default empty catalog returns `E_UNAVAILABLE` before request validation, preserving the old Android bridge behavior. The pure policy function returns `E_UNSUPPORTED` for an otherwise valid request with empty targets; this is deliberately distinct from the bridge. Configuring a catalog does not make arbitrary JS destinations trusted: the bridge still checks the exact request keys, protocol version, compiled scope, actual `context.packageName`, unique approved target and exact URL. Scope fields are `appId`, `binaryAppId`, `environment`, `platform` and `channel`; the request adds `protocolVersion`, `targetId` and `uri`. Targets additionally carry `distribution`.

Public targets must equal `https://play.google.com/store/apps/details?id=<actual packageName>`. The outgoing VIEW intent is BROWSABLE and explicitly targets `com.android.vending`. Internal targets must be preapproved HTTPS URLs without credentials, fragment or query. There is one launch attempt, no package-visibility preflight and no browser fallback. The library manifest adds no permissions or queries.

The existing shared atomic gate covers queued UI work and `Activity.startActivity` execution. The Activity must be resumed, alive and owned by the actual application; the RN instance must remain active. `invalidate` fences success, including close during `startActivity`. Closing while work is queued does not free the process gate until that queued work runs its `finally`. Android does not hold this gate until the user returns from an external store. `{opened: true}` means launch acceptance, not installation or upgrade completion.

The extraction retains the old URL policy and complete bridge control flow after the namespace/configuration substitutions. New guarantees are native immutable catalog injection, freeze/idempotence and safe zero-argument adoption. Main-host integration must remove the old `com.boilerplate` implementation and register one new package; compiling both is not a supported migration state.

Tests from the repository root:

```sh
FOUNDATION_APP_STORE_ANDROID_TESTS=1 node --test packages/foundation-native-app-store/tests/android.test.mjs
node --test packages/foundation-native-app-store/tests/preservation.test.mjs
python3 packages/foundation-native-app-store/tests/build-fixtures.py --platform android --output /tmp/app-store-android-evidence
```

The Kotlin behavior tests execute the real library code with explicit Android/RN ports. The AAR fixture uses the real React Android artifact and shared Gradle cache. Neither is OS store execution, final npm-archive consumption or a production signing claim. The fixture removes its temporary project and retains only reports, logs and the AAR.
