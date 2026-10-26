# Native Permissions

<!-- foundation-current-packages:start -->

Install `@foundation/native-permissions@0.1.0-next.0` for the complete native
camera/QR permission bridge. This native-only package has no JavaScript root
entry. Its native implementation must be rebuilt into the application.

<!-- foundation-current-packages:end -->

`FoundationPermissions` exposes `getStatus`, `request`, `cancel`, and
`openSettings`. Only protocol 1, `permission: "camera"` and `scene: "qr-scan"`
are supported. There is no photos, location, microphone or notification
permission implementation. Use the public Permissions SDK for typed JS calls;
see [native contract](NATIVE-CONTRACT.md) for bridge and ownership semantics.

Android defaults to camera unavailable and accepts trusted native policy before
first use. iOS autolinks the Production stub by default; Camera is an explicit
native Pod selection. Neither can be enabled by JS. See [Android](ANDROID.md)
and [iOS](IOS.md) before enabling an internal QR scanner. Harmony has its own
platform implementation and admission requirements documented in its directory;
mobile results do not establish Harmony behavior.

The bridge and native scanner must share the one packaged process broker.
Remove previous host implementations and registration when migrating; do not
copy this implementation into consumers. Android retains the existing
SharedPreferences marker. Cancellation stops logical delivery while the native
OS UI retains ownership until its completion.

The repository host registers this library once, supplies Android native policy,
and selects iOS Camera for Debug/Release versus Production for its distribution
configuration. Test-only original snapshots and platform ports are excluded
from package delivery. Controlled source ports, installed-consumer builds and
actual OS permission evidence are separate verification layers.

The Podspec uses reserved `example.invalid` remote metadata. npm consumers use
its installed local Pod path through RN autolinking; no remote CocoaPods source
repository is represented as available.
