# Android integration

<!-- foundation-current-packages:start -->

Install `@foundation/native-permissions@0.1.0-next.0`. It has no JavaScript root
entry. Standard React Native CLI autolinking recognizes
`org.foundation.permissions.FoundationPermissionsPackage` and its real Java
no-argument constructor. Do not also register a manual package when autolinking.

<!-- foundation-current-packages:end -->

The complete module, package and process broker are in
`android/src/main/java/org/foundation/permissions/FoundationPermissionsPackage.kt`.
Native-only immutable policy is in `PermissionsHostConfiguration.kt`. There is
no dependency on host class names, BuildConfig, Boot, Session, Lifecycle SDK or
NativeStorage. The consuming app supplies Android/Kotlin plugins and React
Android; the supported fixture uses RN 0.84.0, Java/Kotlin 17, AndroidX Core
1.16.0, compile SDK 35 and minimum SDK 24. Standard root SDK ext overrides are
supported.

The default policy is `UNAVAILABLE`. A trusted camera-enabled native host must
configure before RN or a scanner can query availability, normally immediately
after `Application.onCreate` calls `super.onCreate()`:

```kotlin
import org.foundation.permissions.CameraAvailability
import org.foundation.permissions.FoundationPermissionBroker
import org.foundation.permissions.PermissionsHostConfiguration

FoundationPermissionBroker.configure(
  PermissionsHostConfiguration(CameraAvailability.SYSTEM_FEATURE_CAMERA_ANY)
)
```

Select the value from trusted native build policy. A distribution host should
leave the default or explicitly pass `UNAVAILABLE`; JS has no policy setter.
The library manifest declares no CAMERA permission. Only the camera-enabled
host declares it and includes its scanner implementation and dependencies.
`SYSTEM_FEATURE_CAMERA_ANY` still checks the real device feature.

Configuration is process-wide. The first explicit configuration, first
availability query, or no-argument package initialization freezes it. A
no-argument package adopts an existing trusted native policy; if none exists,
it freezes the default unavailable policy. It never overwrites an Application's
policy. Identical explicit configuration is idempotent; different configuration
throws. A first explicit configure while an unconfigured physical UI gate is
busy throws. Recreating a React context does not reset or elevate the policy.

A manually registered package may explicitly receive the same immutable
configuration as Application initialization. Register exactly once. The main
repository host uses this manual project/configuration path rather than adding
a second autolinked package. Its policy derives from the existing native
`FOUNDATION_INTERNAL_HOST` build constant; Production fixes it false.

A native scanner imports `org.foundation.permissions.FoundationPermissionBroker`
and calls `request(activity, callback)`. For an ordinary Activity, its
`onRequestPermissionsResult` forwards to `complete(theSameActivity, requestCode)`.
RN's `PermissionAwareActivity` supplies its listener to that same broker.
Wrong Activity identity or stale request code cannot settle a live request.
Keep the broker on the existing UI-thread path; synchronized configuration does
not make the entire physical UI broker an arbitrary-thread API.

The `foundation-permissions` / `camera-requested` preference and OS permission
reads retain their existing behavior. Cancel, destruction and invalidation do
not release the physical prompt early. A permission dialog can itself cause
pause, so pause is not cancellation. Android settings launch remains allowed
when camera availability is unavailable; it is not the iOS Production stub's
`E_UNAVAILABLE` behavior.

Tests in the source repository:

```sh
FOUNDATION_PERMISSIONS_ANDROID_TESTS=1 node --test packages/foundation-native-permissions/tests/android.test.mjs
node --test packages/foundation-native-permissions/tests/preservation.test.mjs packages/foundation-native-permissions/tests/wiring.test.mjs
python3 packages/foundation-native-permissions/tests/build-fixtures.py --platform android --output /absolute/new-evidence-directory
```

These compile and exercise actual Kotlin against controlled Android/RN ports
and build an independent source-fixture AAR. They cover default/early native
configuration and no-argument registration, RN/scanner contention, cancellation,
Activity ownership, late results, foreground/history, settings failures and
request-code exhaustion. They do not replace installed archive or real OS
permission-dialog acceptance.
