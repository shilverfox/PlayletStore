# @foundation/native-lifecycle

Version `0.1.0-next.0`. Android library, iOS Pod and Harmony HAR implementing
FoundationLifecycle/getSnapshot and the FoundationLifecycle event. Native-only npm
package: no JavaScript root export. Pair with the optional public lifecycle SDK.

- Android: standard RN autolinking or explicit no-argument
  org.foundation.lifecycle.FoundationLifecyclePackage; register once. See ANDROID.md.
- iOS: FoundationNativeLifecycle local Pod, React-Core/Foundation/UIKit; remove the
  old host implementation from Sources. See IOS.md.
- Harmony: install the binary HAR, register the ArkTS package and dedicated C++
  delegate. Host window/ability callbacks must use the same exported HostLifecycle
  class as permission and release admission. See harmony/README.md.

Protocol remains `{protocolVersion:1}`, seven-field schemaVersion=1 lifecycle
state. Snapshot identity/sequence, listener counts, thread rules and close fences
retain the platform implementations. Android's invalidation emits reload;
iOS/Harmony preserve their existing destroy semantics. State observation alone is
not native authorization.

Harmony's HostLease/HostLifecycle exports include generation, physical stage,
page ownership and synchronous revocation. Existing host imports may re-export
these public objects; copying a second registry breaks admission and is forbidden.
No Boot/Session persistence, credential, permission, or app identity is included.
