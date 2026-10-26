# Android integration

Install `@foundation/native-app-info@0.1.0-next.0` with its exact dependency
`@foundation/native-storage@0.1.0-next.1`. This is a native-only package: its RN
module is `FoundationAppInfo`; it has no JS root entry.

Standard RN CLI autolinking registers
`org.foundation.appinfo.FoundationAppInfoPackage` using its public no-argument
constructor. Register it once; do not also add it manually when autolinking is
active. The foundation development host explicitly includes the same library and
imports this class rather than retaining a second implementation.

Storage intentionally has no ReactPackage. Add its installed project to the
consumer's `android/settings.gradle`:

```groovy
def storageResolve = providers.exec {
    workingDir(rootDir.parentFile)
    commandLine("node", "--print", "require.resolve('@foundation/native-storage/package.json')")
}.standardOutput.asText.get().trim()
include(":foundation-native-storage")
project(":foundation-native-storage").projectDir =
    new File(new File(storageResolve).parentFile, "android")
```

AppInfo already declares its Gradle dependency on `:foundation-native-storage`.
Resolve installed npm metadata; do not copy implementation files or reference the
foundation repository. Storage remains the sole owner of commit primitives and
`foundation_storage.so`. AppInfo does not compile or package a second JNI library.

`getInfo` accepts exactly `{ protocolVersion: 1 }`. Its existing schemaVersion 1
output includes application/version/build identity, Android system/API version,
language, time zone, screen dimensions/scale, and an installation ID. The existing
unsupported-protocol error remains `E_UNSUPPORTED` with message
`App info protocol unsupported`; other caught exceptions remain `E_APP_INFO` with
message `Native app info unavailable`.

The installation identity remains under
`context.noBackupFilesDir/foundation-app-info/installation.id`, with a separate
`identity.lock` in that directory. It is exactly 32 lowercase hexadecimal ASCII
bytes. The module retains the three-second monotonic lock deadline, cross-process
FileLock, temporary-file write and file sync, Storage replacement, directory sync,
and temporary cleanup ordering. Existing valid IDs are read unchanged; invalid
IDs and symlink roots/locks/identity files are rejected. This extraction does not
migrate data, change the persisted format, or merge the AppInfo installation ID
with Session identity material.

There is no host BuildConfig, Session, Debug, or Files-module dependency. Identity
storage uses the app context supplied by RN, so consumers keep their own app data
and application ID. Existing synchronous execution and errors remain unchanged.

Run the opt-in Android host tests with
`FOUNDATION_NATIVE_APP_INFO_ANDROID_TESTS=1 node --test packages/foundation-native-app-info/tests/android-app-info.test.mjs`.
They compile the actual module and Storage adapter and exercise real filesystem
and FileLock behavior, including child JVM contention after the identity directory
exists. RN/Android app metadata and directory descriptors/fsync are modeled. These
checks do not establish real Android backup, directory durability, process-kill
recovery, or device execution; those require separate platform validation.
