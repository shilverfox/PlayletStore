# Harmony native Security

<!-- foundation-current-packages:start -->

`@foundation/native-security@0.1.0-next.3` owns the existing Harmony `FoundationSecurity`, `HuksCredentialStore` and `HuksStateSeal` in one HAR. Build dependencies are RNOH 0.84.4 and `@foundation/native-files@0.1.0-next.0`. It imports Files through that public library and does not copy its implementation. It has no HTTP, Boot, Session, release host or application dependency.

<!-- foundation-current-packages:end -->

The RN bridge remains `FoundationSecurity` with exactly eight asynchronous methods: `seal(scope,payload)`, `verifySeal(scope,payload,tag)`, `read(namespace,key)`, `write(namespace,key,value)`, `delete(namespace,key)`, `verify(input)`, `inspectFile(handle)` and `sha256(payload)`. Harmony has no `claimReleaseRealm` method or native Session service; this package does not pretend to provide either. Signature input is ECDSA P256 SHA256 with base64 SPKI public key/signature and the existing bounds. Hashing covers complete UTF8 bytes, including empty strings and NUL, within the existing 1MiB limit. File inspection retains the public NativeFiles path, type, size and hash checks and propagates its original error objects unchanged.

## Credential NUL decoding fix in next.1

On the tested API23 OS, deprecated `decodeWithStream` replaces embedded NUL with a space. Version next.0 and the captured original host therefore return an incorrect credential string containing NUL. Version next.1 changes only the decrypted plaintext decoder to API12+ `decodeToString`, which preserves NUL and the TypedArray view offset. Key aliases, AAD, encrypted records, limits and the JSON envelope decoder are unchanged. The ciphertext written by the older implementation remains the upgrade input; no record rewrite or key replacement is required. Downgrading to the older implementation retains its known decoding defect. The native-only codec observation did not show parent-buffer mutation on that tested OS; behavior in other upstream revisions is a separate observation.

## Native error construction

`FoundationSecurityError` is the independent default Error constructor. Its code/message values preserve the existing wire contract; it is intentionally not the HTTP library's Error class. Native callers can supply a `SecurityErrorFactory` to `FoundationSecurityPackage`, `FoundationSecurity`, `HuksCredentialStore` or `HuksStateSeal`. Existing hosts explicitly inject their old Error constructor to preserve identity. The factory is fixed per native instance; there is no global mutable setter and no RN factory method or JS argument to change it. Transport/HUKS failures retain their existing normalization, query-failure fail-closed behavior and original failure propagation where it was previously unwrapped. `inspectFile` uses the Files library's own constructor identity.

For a new host, register `new FoundationSecurityPackage(ctx)` in the ETS provider and `foundation::security::SecurityPackage` in the C++ provider exactly once. Include `FoundationSecurityPackage.h` from installed `src/main/cpp`; remove the old host Security factory/delegate branch. A legacy host can use `new FoundationSecurityPackage(ctx, hostSecurityErrorFactory)` where its trusted native factory constructs the original Error type. No additional interface is exposed to JS.

## Shared helpers and domain preservation

`Index.ets` also exports the canonical `HuksCredentialStore`, `HuksStateSeal`, error factory/types and signature/file information types. The old host files only re-export these same classes, so native Boot and internal BundleRuntime use the same static queues as the library bridge.

Credential storage retains `filesDir/foundation-secure`, SHA256 identity `foundation-huks-v1/<namespace>/<key>`, key alias `foundation.<identity>`, AES256 GCM, 12-byte nonce, AAD `<alias>/v1`, authenticated one-byte plaintext version marker, and version1 JSON envelope. It keeps the exact 64KiB UTF8 limit, symlink rejection, partial writes, fsync/rename/parent sync, temporary cleanup, failed-query/missing-key behavior and plaintext zeroization. Existing namespace syntax is preserved; this extraction does not introduce another reserved-namespace policy.

Generic state seal uses `foundation.state.v1.<scope>` and authenticated `foundation-release-state-v1\0<bundleId>\0<scope>\0<payload>`. Only trusted native Boot constructs `new HuksStateSeal(bundleId,true,errorFactory)`, using `foundation.boot.v1.<scope>` and `foundation-native-boot-v1\0<bundleId>\0<payload>`. Generic RN `seal/verifySeal` always use the default false domain. Both domains preserve persistent HMAC SHA256 keys, exact input/tag checks, bounded 4096-byte HUKS IPC, queue ordering, abort paths and fixed32-byte comparison. ArkTS timing is not hardware attested.

The host's separate release authority implementation and its `foundation.h19.authority.v1` alias/root are not replaced or generalized by this HAR. Generic Security is not authority, native Session or a release-realm claim service. The existing platform scope and isolation rules remain separate native contracts.

## Build and delivery

Use the existing DevEco SDK/JBR/bundled Node and shared OHPM caches. The application root must explicitly resolve the matching RNOH and NativeFiles dependencies; for a binary consumer, supply exact HARs through top-level overrides rather than copying the HAR's generated development lock as its application lock.

```sh
cd apps/harmony/harmony
ohpm install
node /Applications/DevEco-Studio.app/Contents/tools/hvigor/bin/hvigorw.js \
  --mode module -p product=default -p module=foundation_native_security@default \
  -p buildMode=release assembleHar --no-daemon
```

Select DevEco's bundled Node for hvigor. The authored config, Index, implementation/helper/error/package ETS files and C++ header are delivery inputs. Exclude generated BuildProfile, locks, build directories, oh_modules and .hvigor from source-package allowlists. A HAR may retain generated build metadata; actual independent binary consumption must be verified using its own lock and explicit inputs.

Actual-source tests use explicit OHOS/RNOH/HUKS ports and real host crypto/filesystem where stated; these are not device claims. Build, HUKS device and old-data migration evidence are separate receipts under `artifacts/foundation-v2/native-security/harmony`. A successful HAR build alone does not prove those runtime or upgrade guarantees.
