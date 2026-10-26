# Android integration

This is a pure Android library with no RN module and no JavaScript entry point.
Install its exact npm version. Resolve the installed package metadata and add the
project in `android/settings.gradle`:

```groovy
def storageResolve = providers.exec {
    workingDir(rootDir.parentFile)
    commandLine("node", "--print", "require.resolve('@foundation/native-storage/package.json')")
}.standardOutput.asText.get().trim()
include(":foundation-native-storage")
project(":foundation-native-storage").projectDir =
    new File(new File(storageResolve).parentFile, "android")
```

A direct native consumer then declares
`implementation project(":foundation-native-storage")`. Image already declares
this dependency, so an app using Image only needs the settings wiring. No dummy
ReactPackage or source-copy step is required. The host supplies Android Gradle
and Kotlin plugins; no Gradle wrapper or private dependency cache is bundled.

The public namespace is `org.foundation.storage`. `CommitContracts.kt` declares
`FoundationCommitFloor`, `FoundationCommitAnchors` and
`FoundationPreparedCommitResult`; `FoundationRecoverableCommit.kt` and
`FoundationCommitAndroidFiles.kt` contain the shared commit and guarded file
primitives. A consuming domain remains responsible for locks, validated metadata,
protected anchors, encryption and trusted paths. This library does not manage
accounts or create Session identity material.

Existing commit state and recovery formats were retained. Actual JVM recovery
regressions and Android AAR builds verify the extraction; primitive-model JVM
tests do not establish OS filesystem or Keystore guarantees on a device.

Version `0.1.0-next.1` also owns the unique Android no-replace file transaction
bridge. `FoundationFileTransactions.moveNoReplace` loads `foundation_storage`,
which is built from the package's CMake/C++ sources. Consumers must provide NDK
27.1.12297006 and CMake 3.22.1, or the supported host NDK override. Its fixed JNI
namespace is `org.foundation.storage`; changing the host application ID does not
rewrite the library symbol. Consumer rules preserve the JNI class/method.

The syscall implements atomic same-filesystem `RENAME_NOREPLACE`, with no
copy/link/replace fallback. Callers must validate controlled paths before calling
this primitive. The primitive does not select allowed roots, prevent parent-path
races by itself, supply credential policy, or provide a general file sandbox.
The HTTP and existing Files integrations retain their own path validation.
