# Android integration

<!-- foundation-current-packages:start -->

Install `@foundation/native-security@0.1.0-next.4` and its exact dependency
`@foundation/native-storage@0.1.0-next.2`. Security has no JavaScript root entry.
Standard React Native CLI autolinking recognizes
`org.foundation.security.FoundationSecurityPackage` and its no-argument
constructor. Register it once; remove any older host implementation and manual
registration when using autolinking.

<!-- foundation-current-packages:end -->

NativeStorage has no ReactPackage. Add the installed Storage project in the
consumer's `android/settings.gradle`; Security's Gradle library declares the
project dependency:

```groovy
def storageMetadata = providers.exec {
    workingDir(rootDir.parentFile)
    commandLine("node", "--print", "require.resolve('@foundation/native-storage/package.json')")
}.standardOutput.asText.get().trim()
include(":foundation-native-storage")
project(":foundation-native-storage").projectDir =
    new File(new File(storageMetadata).parentFile, "android")
```

The consuming app supplies Android/Kotlin plugins, React Native and the supported
SDK/NDK/CMake combination documented in NativeStorage. This package contains no
wrapper, application ID, host source, additional permission or custom network
policy. `FoundationSecurity` exposes the original nine bridge methods:
`claimReleaseRealm`, `read`, `write`, `delete`, `sha256`, `verify`, `seal`,
`verifySeal`, and `inspectFile`.

Secure values remain in `noBackupFilesDir/foundation-secure`, named by lower-hex
SHA-256 of `namespace + NUL + key`, with `.enc` suffix. The AndroidKeyStore AES
alias remains `foundation.aesgcm.v1`; records retain `FSV1`, 12-byte GCM IV and
ciphertext/tag. Authenticated data remains the consuming application's package
name, namespace and key separated by NUL. Changing the library namespace does
not change the app identity or old record format. Values are UTF-8, at most
65536 bytes. Invalid UTF-8 and unusable existing keys fail rather than returning
plaintext or inventing a successful read.

Integrity keys retain alias `foundation.integrity.hmac.v1.<scope>`, with a
64-character lowercase hex scope. HMAC-SHA256 binds the domain
`foundation-release-state-v1`, app package name, scope and payload with NUL
separators. Tags use canonical padded Base64. Verification does not create a
missing key. P256 signature verification accepts SPKI public keys and DER
ECDSA/SHA256 signatures; no signing or private-key export API is exposed.

Reserved namespace matching remains case-insensitive for prefixes
`foundation-session` and `session-v2`; iOS has a different existing rule. Generic
storage does not implement Session identity fences or cross-process CAS.
`claimReleaseRealm` succeeds once per module instance. Invalidation retains the
original executor shutdown behavior: accepted queued operations can complete,
while new operations reject `E_DISPOSED`. This extraction adds no stronger
close or cancellation guarantee.

`inspectFile` reads controlled relative handles under `filesDir/foundation`,
rejects symlink path components and non-files, and streams SHA-256 up to 512 MiB.
It does not grant a general filesystem root or create fixture files.

```sh
FOUNDATION_NATIVE_SECURITY_ANDROID_TESTS=1 \
  FOUNDATION_NATIVE_TEST_JAVA=/absolute/jdk/bin/java \
  node --test packages/foundation-native-security/tests/android-security.test.mjs
```

These compile the actual Kotlin sources against explicit Android/RN ports,
checking namespace failures, actual JCA digest/P256 verification, file inspection,
claim-once and queued-work shutdown behavior. Their empty Keystore metadata port
performs no AES/HMAC and is not OS Keystore persistence evidence. Real Android
Keystore and upgrade compatibility require the separate device acceptance run.

## ASCII encoded transport in 0.1.0-next.1

The additive `executeEncoded(input)` method accepts a JSON envelope containing
exactly `protocolVersion: 1`, `operation` and `arguments`. Arguments are the
original named string arguments: read/delete `{namespace,key}`, write
`{namespace,key,value}`, verify `{algorithm,payload,signature,publicKey}`,
sha256 `{payload}`, inspectFile `{handle}`, seal `{scope,payload}`, and
verifySeal `{scope,payload,tag}`. `claimReleaseRealm` is not a generic wire
operation. The response is ASCII JSON with exactly `protocolVersion: 1` and
`value`; missing reads and successful writes/deletes retain explicit `null`.

Encode JSON string content using JSON escapes and escape every non-ASCII UTF-16
code unit as `\uXXXX`. The native entry rejects non-ASCII input, invalid/extra
fields, duplicate keys, non-string arguments, boolean/unsupported versions,
unpaired UTF-16 surrogates and frames larger than `6 * 1048576 + 4096`
characters. Original decoded byte limits and namespace/path checks still run.
Native operation failures retain their original code/message/cause. Existing
operation bodies are called internally; no extra queue or JS callback dispatch is
introduced. Responses use the same ASCII escaping before crossing RN.

This transport addresses observed RN 0.84 native-string truncation at embedded
NUL, including strings inside maps. The original nine methods retain their old
behavior and do not become NUL-safe by upgrading the library alone. Use the
SDK version whose native peer matches this package (see the SDK README) so that factories
select encoded transport. A broken encoded response never falls back to legacy
transport. Native rebuilding and installation are required; a JS bundle update
alone cannot add the native method. Historical values already truncated before
storage cannot recover their lost suffix. No key alias, application identity,
file/Keychain format or integrity domain was changed by this fix.
