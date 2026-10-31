# @foundation/security

<!-- foundation-current-packages:start -->

`@foundation/security@0.1.0-next.4` provides compiled ESM and complete TypeScript
declarations. The application supplies native ports; when the optional native
peer is installed it must be `@foundation/native-security@0.1.0-next.4`.
Install the matching pair and rebuild the native application for native changes.

<!-- foundation-current-packages:end -->

This documentation/metadata release preserves all SDK implementation and declarations
from `.2`. Its native implementation is byte-identical to the OS-tested `.2`,
including the iOS leading-BOM repair. `.3` does not claim a separate OS upgrade
run. There is no implicit RN import, plaintext fallback or JavaScript crypto.

```ts
import {
  createSecureStore,
  createNativeDigest,
  createNativeSignatureVerifier,
  createNativeFileInspector,
  createNativeIntegrity,
} from "@foundation/security";
const store = createSecureStore(native, "business-account");
await store.write("token", "value");
const value = await store.read("token");
const digest = await createNativeDigest(native)("中文😀");
const verifier = createNativeSignatureVerifier(native, trustedPublicKeys);
const valid = await verifier.verify(signedPayload);
const inspector = createNativeFileInspector(native);
const info = await inspector.inspectFile("staging/module/index.bundle");
const integrity = createNativeIntegrity(native, scope64LowercaseHex);
const seal = await integrity.seal(serializedState);
const intact = await integrity.verify(serializedState, seal);
await store.delete("token");
```

`NativeSecurityBinding` describes `read`, `write`, `delete`, `verify`, `sha256`
and `inspectFile`. `NativeIntegrityBinding` adds `seal` and `verifySeal`.
`NativeReleaseRealmBinding` separately describes Android/iOS host-facing
`claimReleaseRealm`; Harmony does not implement that method. A type declaration
is not capability detection or registration. The actual native module is named
`FoundationSecurity`; it has no lifecycle event subscription.

When `executeEncoded` is present, all eight common operations use the bounded
printable-ASCII JSON transport described in the native package. Unicode UTF-16
units are escaped and native JSON restores them before existing crypto/storage
runs. Responses must match the exact versioned envelope before existing result
checks run. A wire failure never falls back to a different call. Without that
optional method, correctly implemented injected ports and Harmony `.1` use the
original methods. Old mobile `.0` bridges truncate NUL-bearing input; upgrading
only JavaScript does not repair them. Previously lost suffixes are unrecoverable.

Namespace/key segments are at most 128 ASCII characters, start alphanumeric and
then use alphanumerics, dot, underscore or hyphen. Secure values are at most 65536
UTF-8 bytes. Invalid UTF-16 surrogates reject before dispatch. Payload hashing,
verification and integrity use at most 1048576 UTF-8 bytes; the SDK preserves exact
Unicode/NUL bytes without normalization. Files use relative controlled handles,
not absolute paths, and validate size up to 512 MiB plus lowercase SHA-256.

The verifier copies the trusted key map. Keys are canonical P-256 SPKI encodings,
signatures are DER/base64 and unknown key IDs return false without native work.
Integrity accepts a 64-character lowercase hex scope and canonical 32-byte base64 HMAC tag.
Integrity authenticates local state; it is not a monotonic counter, authorization
token or hostile-JS isolation boundary. Trusted keys must come from host policy.

Existing error behavior is preserved. Store operations wrap native failures in
`SecurityError('storage', cause)`; malformed records reject. Integrity failures
become `integrity-unavailable` without retaining native cause or payload. Native
signature/digest/inspection failures propagate. Do not assume these surfaces have
identical cause/logging policy. There is no new disposal/cancellation API: an
already dispatched promise may still settle according to the native implementation.

Native reserved namespaces and cryptographic domains are platform contracts.
Android rejects case-insensitive foundation-session/session-v2 prefixes; iOS
retains its narrower case-sensitive rule; Harmony retains existing alias/domain
separation. The generic SDK does not silently harmonize those policies. Generic
storage must not be used as native Session, Boot or release-authority credentials.

Install exact versions, register/link the native package once and rebuild the
application for native changes. Updating this JavaScript package does not replace
native keys or migrate encrypted records. See the native package's platform
instructions and the repository integration guide for verified combinations,
persisted ABI and same-app-ID migration evidence.
