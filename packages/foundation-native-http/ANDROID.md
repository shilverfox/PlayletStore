# Android integration

Install `@foundation/native-http@0.1.0-next.0` and its exact native dependency
`@foundation/native-storage@0.1.0-next.1`. These packages have no JavaScript root
entry. The existing JavaScript network facade is a separate package.

HTTP uses normal RN Android autolinking. Storage has no ReactPackage and needs
explicit project wiring after the ordinary RN settings setup:

```groovy
def storageResolve = providers.exec {
    workingDir(rootDir.parentFile)
    commandLine("node", "--print", "require.resolve('@foundation/native-storage/package.json')")
}.standardOutput.asText.get().trim()
include(":foundation-native-storage")
project(":foundation-native-storage").projectDir =
    new File(new File(storageResolve).parentFile, "android")
```

The project name is part of this Android integration: HTTP declares
`implementation project(":foundation-native-storage")`. Resolve installed package
metadata; do not reference a Foundation source checkout. The host supplies RN,
Android/Kotlin plugins, SDK and NDK. The verified combination uses RN 0.84.0,
CLI 20.1.0, JDK 17, Kotlin 2.1.20, Gradle 9.0.0, CMake 3.22.1 and NDK
27.1.12297006. Storage builds its own `foundation_storage` JNI library; it does
not load an application's `appmodules` library or encode its application ID.

`FoundationNetworkPackage()` is usable for legacy protocol 1 public HTTP and
transfers with HTTPS-only transport. No Session service is configured by default.
Protocol 2 `getCapabilities`, `requestFenced` and `retireIdentity` then reject with
`E_SESSION_UNAVAILABLE`. There is no fallback to protocol 1. Only requestFenced
currently has protocol 2 Session admission; download/upload remain protocol 1.

To integrate an existing native Session authority, replace the automatic package
once, before the RN host starts:

```kotlin
import org.foundation.http.FoundationNetworkPackage
import org.foundation.http.HttpHostConfiguration

val configuration = HttpHostConfiguration(
    sessionService = trustedNativeSessionService,
    // Default HTTPS transport remains in effect.
)
val packages = PackageList(this).packages.apply {
    removeAll { it is FoundationNetworkPackage }
    add(FoundationNetworkPackage(configuration))
}
```

`NativeHttpSessionService.withFence` must acquire the host Boot then Session
locks, read current native state and credentials, reject retired/expired/stale
identities, and execute its callback synchronously, exactly once on the calling
thread while those locks remain held. The callback only queues a call or publishes
its terminal result; it must not wait for network IO. HTTP invokes this service
both at dispatch and completion. `authentication="none"` still requires valid
native Session admission. Authorization strings are supplied only to the native
Request builder, never to JavaScript.

`retireIdentity` must validate the native previous/current identity and durably
persist its retirement before invoking its callback under the same Session gate.
The callback cancels captured tasks and constructs its receipt. HTTP publishes
that receipt once after validating the synchronous callback contract; a misuse
may reject after retirement was persisted, and retry must remain idempotent.
It must preserve the host's identity formats, protected floors and lock order.
The existing host adapter delegates to its existing gate; the independent library
does not create Session identities, read arbitrary host credential files or
implement a replacement Session store.

The library checks callback count, thread, synchronous call lifetime and normal
completion of callback work. A provider that swallows an exception from task
registration or retirement capture does not count as completed admission.
Final results come from validated callback work; replacement provider return
values, including null or a forged receipt, are ignored. Missing,
repeated, escaped or cross-thread callbacks are rejected. A violation cancels an
active request and cannot dispatch a second call. Already persisted retirement is never rolled back. A duplicate callback before
the service returns rejects without publishing the receipt. If an escaped callback
runs after a valid service return and receipt publication, that successful result
cannot be retracted. No second retirement body or Promise settlement is allowed. These checks cannot
verify ownership of a host's private locks; the trusted service must implement
that part of the contract.

Protocol 2 rejects JavaScript Authorization headers and extra request fields.
All three protocol 1 entrypoints reject the reserved `nativeSession`, `identity`,
`fence` and `authentication` fields even if null. Existing valid protocol 1 headers
retain their behavior and do not acquire native Session guarantees. A trusted
internal host may inject `HttpTransportPolicy` for development endpoints;
production must keep HTTPS only. JavaScript cannot replace configuration.

The native-only `captureDebugOwnerCancellation` hook captures task object
references under the HTTP task lock. A cleanup coordinator takes this snapshot
while Session retirement is pinned and invokes the returned closure only after
releasing Session locks. It must never re-query an owner or request ID after
release. This hook is not exposed as an RN method.

Request bounds, immutable download publication, upload snapshots, progress events,
scoped cancellation and invalidation retain their existing bridge contracts.
File handles remain controlled staging paths. The JNI no-replace operation has
no copy/link/overwrite fallback; an unsupported syscall fails closed.

The JVM contract regression compiles the actual module, configuration, callback
scope and fence policy with actual OkHttp and loopback sockets. Android/RN Context,
Promise, clock and OS bindings are explicit test models. It verifies admission,
header injection, result fencing, retirement, legacy preservation and callback
misintegration. It does not establish Android ART, filesystem race resistance,
Keystore behavior, device TLS or real host lock ownership.

Network V3 document selection reserves Activity request codes `42121..65534`. Codes are allocated once per process across all Module/bridge instances and never reused; exhaustion rejects selection. Other native integrations in the same Activity must keep this range reserved. Pending selection authority is memory-only: an old result after process death or Activity restoration without its original owner is ignored. This does not add a persisted chooser recovery capability.
