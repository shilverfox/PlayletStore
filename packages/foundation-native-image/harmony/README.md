# Harmony URI images and durable identity cleanup

OH package `@foundation/native-image@0.1.0-next.2`, built with RNOH 0.84.4 / API 24. Depends on `@foundation/native-security@0.1.0-next.3` for native HUKS-protected identity metadata. It does not depend on a Storage HAR or host class names.

## Native integration

Install the exact Image/Security HARs and the application's locked RNOH. Register `FoundationImagePackage` once in ETS and `foundation::image::ImagePackage` once in C++; include the installed `src/main/cpp` headers and link RNOH. Do not retain the old host image factory or duplicate method table.

The optional second constructor argument is immutable native `{production, debug, internal}` policy; defaults require HTTPS. Production disables HTTP regardless of other flags. RN cannot configure it. The third argument is `FoundationImageIdentityProvider`: its `withCurrentIdentity` executes the callback under the real native Session transaction and supplies `FoundationImageIdentityAuthority` with public state, pending previous identity and transition intent. The library has no fallback provider and never generates Session identities.

The host implementation maps `SessionService.withIdentityContext` into this authority. The provider callback must not reenter Session/Boot; the Image operation acquires its own OS file lock after Session. Preparing a future account is permitted only for the authenticated transition context; selecting and publishing require the actual current identity. Snapshot-only providers cannot establish an atomic fence.

## Available bridge contract

`FoundationImage` retains `resolve`, `cancel`, `cancelScope`, `clearPrivate`, `clearPublic`. URI requests return `{uri,width,height,cached}`. Public loads need no account. Private loads must carry an explicitly prepared/selected identity; legacy accountScope alone is rejected for migration instead of deleting or adopting unbound old caches.

New `prepareIdentity`, `selectIdentity`, `cleanupIdentity` use protocol 2 and exact installation/app/environment/account/generation identities. `capabilities.durableIdentityCleanup` is 2. Prepared/pending/completed records are authenticated with native HUKS material, protected sequence/hash floor and WAL; retirement persists before cancellation and exact-namespace deletion. Dispatch, partial writes and final publication are fenced so stale work cannot republish a retired identity. Legacy directories stay preserved; unknown inventory requires an explicit migration.

The generic identity-cleanup SDK can use this contract. Harmony still uses file URIs and does not provide Android/iOS controlled token views or `load/query/release`. Those capabilities are not advertised. URI revocation and controlled rendering are different guarantees.

## Build and validation status

The latest Image HAR, main default HAP and Production HAP compiled successfully with the new ETS/C++ registrations and Session provider. Per user instruction this implementation round ran no tests, devices, signing, publication or same-install upgrade acceptance. Earlier URI/cache evidence remains historical and does not validate the new identity implementation.
