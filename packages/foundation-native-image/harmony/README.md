# Harmony controlled images and durable identity cleanup

OH package `@foundation/native-image@0.1.0-next.2`, built with RNOH 0.84.4 / API 24. Depends on `@foundation/native-security@0.1.0-next.3` for native HUKS-protected identity metadata. It does not depend on a Storage HAR or host class names.

## Native integration

Install the exact Image/Security HARs and the application's locked RNOH. Register `FoundationImagePackage` once in ETS and `foundation::image::ImagePackage` once in C++; include the installed `src/main/cpp` headers and link RNOH. Do not retain the old host image factory or duplicate method table.

The optional second constructor argument is immutable native `{production, debug, internal}` policy; defaults require HTTPS. Production disables HTTP regardless of other flags. RN cannot configure it. The third argument is `FoundationImageIdentityProvider`: its `withCurrentIdentity` executes the callback under the real native Session transaction and supplies `FoundationImageIdentityAuthority` with public state, pending previous identity and transition intent. The library has no fallback provider and never generates Session identities.

The host implementation maps `SessionService.withIdentityContext` into this authority. The provider callback must not reenter Session/Boot; the Image operation acquires its own OS file lock after Session. Preparing a future account is permitted only for the authenticated transition context; selecting and publishing require the actual current identity. Snapshot-only providers cannot establish an atomic fence.

## Available bridge contract

`FoundationImage` retains `resolve`, `cancel`, `cancelScope`, `clearPrivate`, `clearPublic`. URI requests return `{uri,width,height,cached}`. Public loads need no account. Private loads must carry an explicitly prepared/selected identity; legacy accountScope alone is rejected for migration instead of deleting or adopting unbound old caches.

New `prepareIdentity`, `selectIdentity`, `cleanupIdentity` use protocol 2 and exact installation/app/environment/account/generation identities. `capabilities.durableIdentityCleanup` is 2. Prepared/pending/completed records are authenticated with native HUKS material, protected sequence/hash floor and WAL; retirement persists before cancellation and exact-namespace deletion. Dispatch, partial writes and final publication are fenced so stale work cannot republish a retired identity. Legacy directories stay preserved; unknown inventory requires an explicit migration.

The generic identity-cleanup SDK can use this protocol-2 identity contract. Harmony also implements controlled `load`, `query` and `release` with `capabilities.tokenView=true`. `load` decodes through the native image API and returns an opaque owner-bound token; `FoundationImageView` renders the registry's native PixelMap. This path does not expose a private file URI as the display capability. Tokens bind the native module instance, module/session and account identity; release, owner cancellation and identity retirement revoke mounted subscriptions before freeing pixels, and late results cannot republish a retired owner.

`FoundationImagePackage` registers the ETS `FoundationImageView` builder and the C++ descriptor/binder. Both registrations are required; retain the application RNOH package/provider wiring. Existing URI methods remain a separate compatibility surface. Harmony identity cleanup is protocol 2; this implementation does not imply Android/iOS NativeSession candidate3 or V3 managed-domain lease support.

## Build and validation status

The 2026-11-01 revalidation rebuilt the Image, Boot and Session HARs and the unsigned Production HAP using the installed RNOH 0.84.4 / API24 environment. The Production HAP contains arm64-v8a and x86_64 native libraries. Native token-registry host-port tests cover owner mismatch, revocation ordering, identity retirement and memory budget; they do not execute the Harmony decoder or display stack.

Batch reports are under `artifacts/foundation-v2/revalidation-20261031T2345/harmony-revalidation` from the repository root. Old user-cleaned artifacts were not reconstructed. This batch did not rebuild the internal/default HAP or operate a device, sign, publish, or validate a same-installation upgrade. PixelMap display, real decoder cancellation and physical identity-retirement races still require actual platform acceptance. Compilation and host-port checks do not establish those outcomes.
