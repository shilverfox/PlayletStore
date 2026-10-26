# Android integration

Install `@foundation/native-files@0.1.0-next.0` with its exact
`@foundation/native-storage@0.1.0-next.1` dependency. Files is a native-only package;
it has no JS root entry. Its RN module name remains `FoundationFiles`.

The standard RN CLI autolinks `org.foundation.files.FoundationFilesPackage` with
its public zero-argument constructor. That constructor disables debug namespace
cleanup. Storage has no ReactPackage and requires the following explicit settings
entry in the consumer's `android/settings.gradle`:

```groovy
def storageResolve = providers.exec {
    workingDir(rootDir.parentFile)
    commandLine("node", "--print", "require.resolve('@foundation/native-storage/package.json')")
}.standardOutput.asText.get().trim()
include(":foundation-native-storage")
project(":foundation-native-storage").projectDir =
    new File(new File(storageResolve).parentFile, "android")
```

Files declares its Gradle dependency on `:foundation-native-storage`. Resolve
installed npm metadata; consumers must not reference the foundation repository or
copy its native sources. Storage owns the only `foundation_storage.so` JNI
implementation; Files must not compile a second copy.

A trusted internal host may disable Files autolinking for that host, include its
installed Android project explicitly, and register exactly one configured package:

```kotlin
import org.foundation.files.FoundationFilesPackage
import org.foundation.files.FilesHostConfiguration

add(FoundationFilesPackage(FilesHostConfiguration(BuildConfig.FOUNDATION_INTERNAL_HOST)))
```

`FilesHostConfiguration.allowDebugNamespaceCleanup` is immutable and defaults to
`false`. It has no JS setter. Production must set its trusted host flag to false;
never derive it from an intent, JS argument, or external module manifest. The
configuration affects only `clearDebugNamespace`, not production file operations.

The extracted module preserves the existing private `filesDir/foundation` root,
path validation, 1 MiB small-file/text limits, strict UTF-8 decoding, installer
metadata paths, immutable directory move rules, fsync ordering, lock tokens,
lock timeouts and invalidation/lock release behavior. It does not migrate data or
change its persisted format. Directory moves call Storage's no-replace JNI path;
there is no copy/link/replace fallback. Callers retain their existing transaction,
authentication and cancellation protocols. No host Session or BuildConfig classes
are linked by the library.

Android builds require the existing shared SDK/NDK/CMake toolchain for Storage;
Files itself has no C++ implementation. The host chooses the supported React
Native/toolchain combination and release signing. This package does not supply
release credentials.

The opt-in host JVM contract suite compiles the actual module and exercises file
and cross-process locking behavior. Android directory descriptors/fsync and RN
bridge objects are modeled there; the suite does not establish device durability,
Android JNI execution, crash recovery, or real device cancellation races.
