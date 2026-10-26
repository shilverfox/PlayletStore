# Harmony native permissions

<!-- foundation-current-packages:start -->

`@foundation/native-permissions@0.1.0-next.0` owns one `FoundationPermissions` implementation and one physical `FoundationPermissionBroker`. The HAR requires `@foundation/native-lifecycle@0.1.0-next.0`. It imports no application, Boot, Debug UI, ZXing, HTTP or host-service implementation.

```sh
npm install @foundation/native-permissions@0.1.0-next.0 @foundation/native-lifecycle@0.1.0-next.0
```

<!-- foundation-current-packages:end -->

The external RNOH build dependency is 0.84.4; install its exact verified HAR through OHPM rather than treating it as an NPM Foundation package.

## Trusted native configuration

The default is `PermissionCameraAvailability.UNAVAILABLE`. Configure native availability before creating permission modules or using the scanner broker:

```ts
FoundationPermissionsConfiguration.configure(
  PermissionCameraAvailability.SYSTEM_CAMERA,
);
// Register one ETS package. Availability may alternatively be its native second argument.
new FoundationPermissionsPackage(ctx);
```

The enum and configuration are native-only exports, absent from the JS method table. The first successful configuration or availability read freezes the process policy. Repeating the same value is allowed; changing it rejects `E_CONFIGURATION_FROZEN`. Invalid values reject `E_INVALID_CONFIGURATION`. There is no reset or JS promotion method. Install only one version of this HAR and its Lifecycle dependency in a process.

This repository's host initializes policy before package factories and before internal scanner registration. Only `!BuildProfile.FOUNDATION_PRODUCTION && BuildProfile.DEBUG && FOUNDATION_INTERNAL_HOST` enables system camera. Production and ordinary non-internal builds remain unavailable. The library does not read host compiler flags itself.

## Four RN methods

The bridge name remains `FoundationPermissions`. `getStatus`, `request`, `cancel` and `openSettings` retain their one-argument async metadata. Status returns `{permission:'camera',status,canRequest}`. Requests require protocol version 1, camera permission, `qr-scan` scene and the existing request/module/session owner identifier syntax. Settings and cancellation retain owner validation. Errors remain plain Error messages; no new `code` property is introduced.

Under UNAVAILABLE, valid `getStatus` and `request` return `unavailable` with `canRequest:false` before camera enumeration, access-manager queries, lifecycle admission or UI. A valid `openSettings` rejects `E_UNAVAILABLE`; it does not return `{opened:false}`, which the existing public SDK does not accept. Invalid protocol/owner/scene and disposed-state errors still take priority. Cancellation retains its owner/flight behavior. Direct native broker requests also reject `E_UNAVAILABLE` before OS access.

Under SYSTEM_CAMERA, the existing hardware and permission status mapping, duplicate-request handling and OS request/settings behavior remain. Requests, settings and native scanner requests use the canonical Lifecycle class's exact context/stage/unique-attached-page admission through `HostLifecycle.capture(context)`. An equal ability name on a different foreground context is insufficient. This is an explicit admission enhancement over the old name-set guard. The lease is not asserted after OS permission/settings UI settles: a legitimate system dialog may make the application inactive.

A second request on the same module is rejected `E_BUSY` while its first logical flight is active, including the interval before the OS microtask starts. It does not replace the original owner or consume the second request ID. After logical cancellation a replacement may start; an old flight finalizer cannot clear that replacement. This closes another pre-existing host race.

Cancellation or module destruction before the scheduled dispatch prevents that flight from starting the OS API. This is a new guarantee over the original host implementation. Once an OS operation has started, cancellation and destruction settle or reject the bridge flight without releasing the physical OS-operation lock. The shared broker remains busy until the actual OS promise completes its `finally`. Late results cannot revive cancelled or destroyed flights. Native scanner and multiple RN module instances share this same broker.

## Native registration

Register exactly one `FoundationPermissionsPackage(ctx)` in ETS and one `foundation::permissions::PermissionsPackage(ctx)` in the C++ provider. Add the installed HAR's `src/main/cpp` include directory and include `FoundationPermissionsPackage.h`. The old aggregate provider must not retain its permission factory or method table. The compatibility host file only re-exports the library; the internal scanner imports the same public broker.

The library intentionally retains its SDK `@ohos.multimedia.camera` import. An unavailable policy and a Production manifest without CAMERA prevent this host's calls and permission declaration; they do not physically remove the camera import or prove binary stripping. Harmony's unavailable status/settings rejection and native policy differ from mobile production stubs and are documented as platform behavior rather than three-platform equivalence.

## Build and verification

Use the existing shared DevEco SDK, OHPM and bundled hvigor toolchain. In a host with both HAR source modules registered, install dependencies normally and build `foundation_native_permissions@default` with `assembleHar`. A binary-HAR consumer must explicitly install the matching Lifecycle and RNOH HARs in its own OHPM dependency graph, with a top-level exact RNOH override as needed. A development HAR lock is not a portable consumer dependency declaration.

Authored distribution inputs are this README, `Index.ets`, OH package/build/hvigor config, `src/main/module.json5`, the three ETS source files and the C++ delegate header. Generated `BuildProfile.ets`, OHPM locks/modules, `.hvigor`, build outputs and compiler caches are not source delivery inputs.

The actual-source tests in `apps/harmony/tooling/native-permissions-library.test.cjs` execute the library with explicit SDK/RNOH ports and the real Lifecycle source. They cover availability and immutable configuration, exact-context admission, shared physical serialization, cancellation/destruction and modal callbacks. These host ports are not Harmony-device permission-dialog evidence. This batch's build/runtime reports, when completed, are separate under `artifacts/foundation-v2/permissions-delivery/harmony`.
