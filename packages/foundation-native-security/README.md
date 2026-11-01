# @foundation/native-security

<!-- foundation-current-packages:start -->

`@foundation/native-security@0.1.0-next.6` provides the existing native `FoundationSecurity` capability
for Android, iOS and Harmony: secure read/write/delete, P-256 signature verify,
SHA-256, controlled file inspection and HMAC state seal/verify. Android/iOS also
retain the host-facing once-per-module `claimReleaseRealm`; Harmony has its own
native release coordination and does not implement that method. Mobile `.1`
also provides `executeEncoded` for the SDK's eight common operations.

<!-- foundation-current-packages:end -->

This native-only package has no JavaScript root entry. Use the separately
versioned `@foundation/security` SDK or the documented native bridge. Installing
an archive alone does not initialize an application or confer native authority.

- Android uses the public NativeStorage 0.1.0-next.1 commit helper and standard RN
  package discovery. Include the installed Storage Gradle project as documented
  in ANDROID.md; no helper implementation is copied into the application.
- iOS uses its own Pod and the actual main application bundle identity. It does
  not depend on NativeStorage's iOS implementation. See IOS.md for linking and
  Keychain requirements; npm's Android helper dependency is shared metadata.
- Harmony's HAR depends on the public NativeFiles HAR and matching RNOH 0.84.4.
  NativeFiles is an optional npm peer so mobile-only consumers do not acquire
  its RN bridge unnecessarily. Supply it explicitly when building/consuming the
  Harmony HAR. See harmony/README.md for the ETS/C++ package registration.

## Existing-data contract

Application identity, key aliases, AAD, paths and secure-record formats are ABI.
Android preserves the noBackupFilesDir/foundation-secure directory, SHA-256
namespace/NUL/key filename, foundation.aesgcm.v1 alias and FSV1+12-byte IV+GCM tag
format. AAD binds the host packageName, namespace and key. HMAC keys retain the
foundation.integrity.hmac.v1.<scope> alias and application-bound release-state
payload. The Java package name does not replace the consuming application ID.

iOS preserves Keychain foundation.secure.<mainBundleId>.<namespace> service and
key account, WhenUnlockedThisDeviceOnly accessibility, and the separate
foundation.integrity.<mainBundleId>.v1 service/scope account. It never substitutes
the Pod/framework bundle identity. Matching entitlements/access groups and
application signing context remain the application's responsibility.

Harmony preserves credential hashing/alias, filesDir/foundation-secure records,
version 1 nonce/ciphertext JSON and AES-GCM envelope. HuksStateSeal generic state
and native Boot domains remain distinct. Native ReleaseAuthorityStore and Session
material are not merged into generic storage. Existing native reverse callers use
these exported canonical helper classes, preserving their shared serial queues.

Harmony `.1` repairs an observed API23 plaintext decoder defect: the deprecated
`decodeWithStream` returned spaces for embedded NULs. Only the credential
plaintext decode changes to `decodeToString`; encrypted record layout and keys
remain compatible. The old reader can still misdecode NULs after downgrade;
this is the old decoder defect, not a new ciphertext format. Mobile `.1` keeps
the original nine method bodies and adds the encoded transport below.

The optional native-only error factory preserves old host error-constructor
identity without importing an entire HTTP library. Standalone consumers use
FoundationSecurityError by default; host compatibility factories are explicit
trusted native constructor inputs. Error codes/messages and cryptographic work
remain the same. No error factory is callable through the JS bridge.

Version `.2` also preserves leading U+FEFF in iOS JSON string tokens and
Keychain UTF-8 decoding. A temporary ASCII prefix protects Foundation decoding
and is removed before validation or use; persisted bytes, keys and wire protocol
are unchanged. The `.1` archives retain their observed BOM limitation.

## Mobile ASCII transport

Actual RN `.0` direct and map string conversion truncated embedded NUL inputs,
which could change stored text, hashes, signed payloads and integrity input. Use
the current matching SDK/native pair; its optional `executeEncoded` method transports JSON
containing only printable ASCII. Native JSON restores original Unicode/NUL text,
then invokes one of the original eight common operations on its original queue.
The once-per-realm claim operation is deliberately excluded.

Requests have exact `protocolVersion`, `operation`, `arguments` fields; responses
have exact `protocolVersion`, `value` fields. Version is numeric 1. Both frames
are limited to 6 \* 1048576 + 4096 characters. Operation/argument allowlists and
well-formed Unicode validation run before dispatch. Non-ASCII UTF-16 units use
`\uXXXX` escapes; JSON escapes controls such as NUL. Existing per-operation
namespace, payload-size, path, crypto and lifecycle checks remain authoritative.
Malformed frames reject, and the SDK never retries them through a legacy call.

The old methods remain for compatibility and native reverse callers. The new
transport changes neither the encrypted record format nor application identity.
It cannot recover suffixes that an old bridge already discarded before writing.
A downgrade to an old mobile/Harmony binary retains its old text-conversion bug.

## Scope and limits

Platform namespace rejection, input limits and module lifetime behavior retain
existing differences. No stronger cancellation/close guarantee is implied by
moving the implementations. Android's serial executor and iOS/Harmony native
queues retain their existing behavior. Missing, invalid or unavailable key/record
operations must not fall back to plaintext or silently replace an existing key.

Generic HMAC and signature verification are cryptographic primitives. They do
not by themselves authenticate a caller, provide rollback monotonicity or grant
Boot/Session/release authority. Native policy and trusted host configuration
continue to govern those domains.

Version changes to native code require rebuilding/installing the application.
A JavaScript update cannot migrate native keys or replace this library. Runtime
and old-data compatibility are verified separately from source-port tests and
compilation; do not infer device, arbitrary toolchain or production-signing
support from package presence.

Version `.3` corrects current Android/Harmony installation coordinates and uses
the matching SDK `.3` peer. All implementation sources and public declarations
remain byte-identical to `.2`; real OS behavior evidence is inherited explicitly
from `.2`, not described as an additional `.3` device run.
