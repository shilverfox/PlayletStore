# Android integration

Install matching exact versions of `@foundation/native-image` and
`@foundation/native-storage` into the consuming application. These are native-only
packages: import neither package from JavaScript. React Native CLI 20.1.0 with
React Native 0.84.0 discovers the Image Android package from its installed native
metadata even though no JavaScript root export exists.

Image uses normal RN Android autolinking. Storage is a pure native dependency,
without a ReactPackage, so add its project explicitly in `android/settings.gradle`
after the normal React Native settings setup:

```groovy
def storageResolve = providers.exec {
    workingDir(rootDir.parentFile)
    commandLine("node", "--print", "require.resolve('@foundation/native-storage/package.json')")
}.standardOutput.asText.get().trim()
include(":foundation-native-storage")
project(":foundation-native-storage").projectDir =
    new File(new File(storageResolve).parentFile, "android")
```

Keep this project name: Image declares its native dependency using
`project(":foundation-native-storage")`. Paths resolve installed npm metadata;
there is no fallback to a Foundation checkout. The consuming RN Gradle plugin
supplies React Android version selection. The verified combination is RN 0.84.0,
CLI 20.1.0, Kotlin 2.1.20, JDK 17 and Gradle 9.0.0. The host owns Android SDK,
minimum API and packaging settings. Neither package supplies a Gradle wrapper.

`FoundationImagePackage()` defaults to HTTPS only and no installation provider.
Public images remain available. Every private image specification, including the
legacy account path, requires a provider that successfully returns valid existing
native installation material. Missing, throwing or invalid providers fail closed.
JavaScript cannot set the provider or relax transport policy.

For a trusted native identity integration, replace the auto-created package once,
before the RN host starts. Do not append a second Image package:

```kotlin
import org.foundation.image.FoundationImagePackage
import org.foundation.image.ImageHostConfiguration
import org.foundation.image.InstallationProvider

val imageConfiguration = ImageHostConfiguration(
    installationProvider = trustedExistingInstallationProvider,
    // Default HTTPS policy remains in effect.
)
val packages = PackageList(this).packages.apply {
    removeAll { it is FoundationImagePackage }
    add(FoundationImagePackage(imageConfiguration))
}
```

`InstallationProvider.readExisting(Context)` must return the existing 36-character
lowercase installation identity. It must preserve identity across upgrades and
must not create replacement material when a read fails. The explicit opt-in
`ExistingSessionInstallationProvider` supports the original
`noBackupFilesDir/foundation-session-v2/installation.id` format and rejects missing,
malformed and symbolic-link material. It is suitable only if the host already
owns and creates that Session identity. It does not implement Session lifecycle
or create an identity for a new application.

Image freezes the provider and transport policy object identities per process;
later conflicting package configuration is rejected. Internal hosts may inject
a native `TransportPolicy` for their known development endpoints. Production
hosts must retain HTTPS only. The library never inspects a host BuildConfig or
accepts policy changes through RN payloads.

The existing FoundationImage bridge, token view, identity owner fencing, scoped
cancellation, cache roots and persistent formats remain unchanged. The host still
coordinates account changes and cleanup. This extraction supplies neither a
network session implementation nor an OTA module loader.

An external installed consumer was verified by building Storage and Image release
AARs and a debug APK from npm tarballs, without a Foundation source checkout.
That verifies linking and compilation, not image decoding, Android Keystore,
account migration or runtime cancellation on a device. The provider JVM contract
test uses explicit Android OS models; it is not Android runtime evidence.
