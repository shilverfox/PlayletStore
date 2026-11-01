# @foundation/native-boot

<!-- foundation-current-packages:start -->

`@foundation/native-boot@0.1.0-next.3` provides the native Boot ledger, recovery
and all eleven existing release health/cancellation bridge methods.
Its explicit npm source dependencies are `@foundation/native-storage@0.1.0-next.2`
and `@foundation/native-security@0.1.0-next.5`.

<!-- foundation-current-packages:end -->

This native-only package exports package metadata, not a JavaScript runtime
entry. Native installation, trusted host initialization and the existing JS
Boot coordinator are separate responsibilities. Installing the package does
not supply a Session authority or configure application release policy.

- Android uses the public Storage helper Gradle project. Include that project
  explicitly because it has no fake React package. Install immutable native
  preflight, host binary identity and optional snapshot-observer callbacks
  before the original early `begin`; see [ANDROID.md](ANDROID.md).
- iOS uses its own Pod, system Security/CommonCrypto and the original host
  application identity. Configure the trusted native preflight block before
  early startup; see [IOS.md](IOS.md). It does not use the Android Storage or
  Harmony Security implementation.
- Harmony uses the public Security HAR, its explicit NativeFiles dependency
  and RNOH 0.84.4; see [harmony/README.md](harmony/README.md). The old Ability
  supplies its original native error factory at first initialization.

The package metadata describes the complete platform source dependency graph;
Android/iOS-only consumers may link additional native dependencies through RN
autolinking. Measure the actual resulting binary instead of inferring size or
runtime behavior from npm metadata.

## Authority and existing data

Boot remains one process-wide ledger and lock/queue per platform. Android and
iOS invoke the trusted enrollment preflight at the original position inside
every Boot OS lock, before ledger/key/service work. This preserves the existing
Boot → Session lock order. Configuration is native-only, installed once and
cannot be replaced after use; missing required configuration fails closed.
Callbacks must be synchronous and must not reenter Boot or reverse that order.

Preserve the application identifier, directory names, key aliases, Keychain/HUKS
domain, AAD, ledger schema, watermarks, atomic write/lock behavior and monotonic
clock checks. Missing or damaged authenticated history must not be repaired by
clearing data, minting replacement identity or treating a recovery refusal as
success. Legacy host forwarding headers/type aliases point to this same
implementation and do not own a second ledger.

## Complete bridge

The original methods are `getState`, `markHostReady`, `beginRelease`,
`markRelease`, `beginReleaseScoped`, `cancelRelease`, `getPolicyCancellation`,
`ackPolicyCancellation`, `prepareReleaseHealth`, `getReleaseHealth` and
`ackReleaseHealth`. Native startup, recovery/retry and Session gate interfaces
remain native host APIs; they are not added as unrestricted JS setters.

Android/iOS development sources additionally expose `prepareReleaseFailure`,
`getReleaseFailure` and `ackReleaseFailure`. A trusted native host must enable
the failure journal before startup (`configureReleaseFailureJournal` on Android,
`FoundationConfigureReleaseFailureJournal` on iOS). Default legacy hosts keep
their existing record shape and failure behavior. Enabled scoped launches
persist the exact failed launch tuple and failure count atomically in the same
authenticated Boot ledger. Acknowledgement preserves the count; it does not
turn a failed launch into a healthy one. Pending facts prevent overwriting the
launch with a new ticket until reconciliation completes. Harmony does not yet
provide these three new methods.

The native-only `withReleaseLaunchGate` checks the actual pending launch,
current boot and deadline under the existing Boot lock. After health confirmation,
only that same current-boot healthy launch may continue loading lazy chunks.
A newer pending launch takes precedence; historical, cancelled and failed
launches do not regain admission. It is for native
admission before an inner Session check; callers must not reenter Boot or
perform IO/script evaluation while holding that gate.

Harmony still has no native FoundationSession registration. Its HTTP fenced
request refusal remains in force. Moving Boot into a HAR does not implement
that missing capability, release grants or Production runtime identity.

## Verification scope

Source preservation and platform-port tests do not prove native compilation,
RN registration, real keystore behavior or old-install recovery. Those require
separate AAR/Pod/HAR builds, independent version consumers and OS runs against
the same installed identity. Current evidence and unfinished gates are tracked
in the repository's Foundation v2 remediation documentation. No remote registry
or CI runner deployment is implied by this package.
