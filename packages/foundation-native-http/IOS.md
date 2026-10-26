# iOS native HTTP integration

Install the versioned npm package, then consume its installed directory with
CocoaPods. `FoundationNativeHttp` depends on React-Core; the iOS Pod does not need
Storage. The npm dependency on Storage serves the Android implementation.

```ruby
pod 'FoundationNativeHttp', :path => '../node_modules/@foundation/native-http'
```

The Pod contains the complete `FoundationNetwork` RN module, NSURLSession request,
download/upload, cancellation, staging-file checks and opaque native task snapshot
implementation. It does not link a host's Session, Boot or Debug implementation.

Before creating the module or acquiring its configuration, install an immutable
`FoundationNetworkHostConfiguration` from native application initialization:

```objc
#import <FoundationNativeHttp/FoundationNetworkHostConfiguration.h>
FoundationNetworkHostConfiguration *configuration =
    [[FoundationNetworkHostConfiguration alloc]
        initWithTransportPolicy:FoundationNetworkTransportHTTPSOnly
        sessionFenceProvider:trustedNativeProvider];
if (!FoundationNetworkConfigureHost(configuration)) {
  // Configuration was already frozen; fail application initialization.
}
```

The provider's `withNetworkFence:fence:authentication:work:` and
`retireNetworkIdentity:work:` methods must execute their callback
synchronously, once, under the application's existing authorization/retirement
transaction. Queueing/resuming a task and publishing a result happen inside that
callback. Never return a credentials snapshot to JavaScript, dispatch the callback
elsewhere or hold the transaction while waiting for network IO. Callback types
allow heap retention deliberately: the runtime closes a synchronized invocation
scope and rejects callbacks on another thread, repeated callbacks and late
callbacks. It rejects a provider that returns without calling work. This checks
call scope, count and thread; it does not detect actual Session lock ownership. The library trusts
this native adapter; a provider's protocol conformance alone does not prove lock
or durable-storage correctness. A retired-state receipt is delivered only after
the wrapper verifies its callback scope. Durable retirement and task cancellation
remain inside the producer transaction; provider misuse does not undo an already
persisted retirement and can be retried idempotently. A result already settled
inside a valid callback cannot be retroactively withdrawn; subsequent illegal
callbacks never execute work or settle it again.

The existing host adapter forwards to its original Boot → Session locked C gates.
It preserves Session state, credentials, durable retirement, lock order and error
mapping. Independent applications must supply an equivalent reviewed native
producer. The library does not create or reconstruct a Session ledger.

The default configuration is HTTPS only, without a provider. Fenced v2
`getCapabilities`, `requestFenced` and `retireIdentity` reject with
`E_SESSION_UNAVAILABLE` in that state. Fenced requests reauthorize both dispatch
and result publication. Only `requestFenced` v2 has this fence guarantee; legacy
v1 request, download and upload retain their existing caller header behavior.
Those v1 entrypoints reject top-level `nativeSession`, `identity`, `fence` and
`authentication` markers instead of silently ignoring an attempted native mode.

`FoundationNetworkTransportInternalLoopback` additionally allows HTTP localhost
and 127.0.0.1 for an explicitly configured internal host. Configuration succeeds
once before first acquisition; later policy/provider replacement is rejected.
The library does not infer policy from a host's compilation macro.

Debug retirement captures exact task objects inside the existing Session
transaction, then cancels those objects after leaving it. An owner/request ID
reused by a newer task must not redirect cancellation to the replacement. The
public native capture/cancel methods preserve this behavior; task objects never
cross the RN bridge.

`tests/ios-native-http.test.mjs` compiles the complete actual HTTP engine and
configuration against the macOS Foundation SDK. It uses minimal RN declaration/
event and NSURLSession task ports to execute admission, native authorization,
stale result rejection and exact-object cancellation deterministically. It does
not prove RN registration, real network transport, device runtime, OS Keychain or
the host producer's real Boot/Session lock. Those require separate acceptance.
