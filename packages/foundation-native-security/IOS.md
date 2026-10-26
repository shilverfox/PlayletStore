# iOS integration

<!-- foundation-current-packages:start -->

Install `@foundation/native-security@0.1.0-next.3` and run the consumer's normal
CocoaPods installation. Standard RN autolinking resolves
`FoundationNativeSecurity.podspec`, which owns the single `FoundationSecurity`
Objective-C++ implementation. Remove old host Sources/header entries; no Swift
bridging-header import, host adapter or custom initialization is required.

<!-- foundation-current-packages:end -->

The pod depends on React-Core, Foundation and Security. Its reserved
`example.invalid` source/homepage explicitly denotes an unconfigured remote Pod
repository: use the installed npm package through normal local `:path`
consumption. No production signing identity or Keychain access group is supplied
by this library. Simulator acceptance signing belongs to its test consumer.

All nine original bridge methods are present: `claimReleaseRealm`, `read`,
`write`, `delete`, `sha256`, `verify`, `seal`, `verifySeal`, and `inspectFile`.
The serial `foundation.security` method queue and synchronized claim-once
behavior are retained. The original class has no invalidate method or new close
fence. Consumers must not infer Session ownership, cross-call CAS or cancellation
from generic secure storage.

Keychain values retain generic-password service
`foundation.secure.<mainBundle.bundleIdentifier or app>.<namespace>`, account
`key`, UTF-8 payload and `kSecAttrAccessibleWhenUnlockedThisDeviceOnly`. Values
are limited to 65536 bytes. Updating an existing value and adding a missing
value preserve their original OSStatus/error behavior. The pod's name does not
participate in service identity. Same-app upgrades preserve these service names;
other applications do not gain access to old records.

Integrity keys remain 32-byte generic-password records in service
`foundation.integrity.<bundleIdentifier or app>.v1`, account equal to the
64-character lowercase hex scope, not synchronizable and accessible only when
unlocked on this device. HMAC binds `foundation-release-state-v1`, app ID, scope
and payload with NUL separators. Verification never creates a missing key, and
the existing canonical padded Base64 check and constant-time comparison remain.
ECDSA verification uses Security.framework P256 SPKI/DER signatures, while
SHA-256 uses CommonCrypto. There is no private-key export or signing endpoint.

Reserved namespace rejection remains case-sensitive for prefixes `session-v2`
and `foundation-session-v2`; this differs from Android and is intentionally
preserved. `inspectFile` reads controlled handles under Application Support's
`foundation` directory, rejects symlink path components/non-regular files,
uses `O_NOFOLLOW`, and streams SHA-256 up to 512 MiB. It grants no arbitrary
filesystem access.

```sh
node --test packages/foundation-native-security/tests/ios-security.test.mjs
```

On macOS the test compiles the actual source against real Foundation,
Security.framework and CommonCrypto with RN bridge declaration ports. It checks
legacy query/domain composition, claim-once, rejected paths and actual digest /
P256 verification. It does not establish iOS Keychain persistence or signing;
the separate simulator/device acceptance run must exercise those OS operations.

## ASCII encoded transport in 0.1.0-next.1

The additive `executeEncoded(input)` method accepts a JSON envelope containing
exactly `protocolVersion: 1`, `operation` and `arguments`. Arguments are the
original named string arguments: read/delete `{namespace,key}`, write
`{namespace,key,value}`, verify `{algorithm,payload,signature,publicKey}`,
sha256 `{payload}`, inspectFile `{handle}`, seal `{scope,payload}`, and
verifySeal `{scope,payload,tag}`. `claimReleaseRealm` is not a generic wire
operation. The response is ASCII JSON with exactly `protocolVersion: 1` and
`value`; missing reads and successful writes/deletes retain explicit `null`.

Encode JSON string content using JSON escapes and escape every UTF-16 code
unit outside printable ASCII 32 through 126 as `\uXXXX`. The native entry
rejects other input characters, invalid/extra
fields, duplicate keys, non-string arguments, boolean/unsupported versions,
unpaired UTF-16 surrogates and frames larger than `6 * 1048576 + 4096`
characters. Original decoded byte limits and namespace/path checks still run.
Native operation failures retain their original code/message/cause. Existing
operation bodies are called internally; no extra queue or JS callback dispatch is
introduced. Responses use the same ASCII escaping before crossing RN.

This transport addresses observed RN 0.84 native-string truncation at embedded
NUL, including strings inside maps. The original direct bridge methods do not
become NUL-safe by upgrading the library alone. Version .2 separately corrects
credential UTF-8 BOM decoding, as described below. Use the
SDK version whose native peer matches this package (see the SDK README) so that factories
select encoded transport. A broken encoded response never falls back to legacy
transport. Native rebuilding and installation are required; a JS bundle update
alone cannot add the native method. Historical values already truncated before
storage cannot recover their lost suffix. No key alias, application identity,
file/Keychain format or integrity domain was changed by this fix.

## Leading BOM preservation in 0.1.0-next.2

Real iOS acceptance found that Foundation JSON string decoding and
`NSString initWithData:encoding:NSUTF8StringEncoding` both consume a leading
`U+FEFF` as encoding metadata. Version .1 therefore lost this valid data in
encoded arguments, and could normalize a BOM-prefixed field name into a
whitelisted name. Frozen .1 archives and their failing OS evidence remain
historical; they are not replaced by .2.

Version .2 temporarily prefixes every JSON string token with one ASCII
character, lets Foundation validate the original JSON grammar and escapes,
then removes exactly that character from the flat frame's keys and strings.
Duplicate-key checks use the same decoder. This preserves empty strings,
original sentinel prefixes and repeated BOMs while rejecting BOM-disguised
fields, invalid escapes and unpaired surrogates. The public wire remains
protocol 1 with the same schema and printable ASCII transport.

Credential reads similarly prefix a temporary copy of Keychain data before
strict UTF-8 decoding and remove the sentinel afterward. Invalid UTF-8 still
returns the original invalid-record error. Persisted bytes, Keychain queries,
accessibility, service names, HMAC keys/domains, limits, queue and claim-once
semantics do not change. This fixes reading intact BOM bytes; a prefix already
lost before a historical write cannot be recovered. The correction is an
explicit behavior fix, separate from the original byte-preserving extraction.
