# Federation native consumer build acceptance

This repository-only tool is not included in the CLI tarball. It consumes the
frozen archive ledger and generates two fresh application identities through the
real installed CLI. It never changes the public CLI or SDK sources.

```sh
node tests/consumers/native-consumer/verify-federation-native.mjs \
  --ledger /absolute/frozen-pack-ledger.json \
  --output /absolute/new-evidence-directory \
  --java-home /absolute/jdk17 \
  --gradle /absolute/gradle-9.0.0/bin/gradle \
  --android-sdk /absolute/android-sdk
```

Use Node 24, Android SDK 36/build tools 36.0.0/NDK 27.1.12297006, JDK 17,
Gradle 9.0.0, Xcode and CocoaPods. The tool uses the default shared Gradle cache
and temporary independent Xcode DerivedData. It installs normal npm dependencies
without force or legacy peer resolution; the second project's dependencies are
APFS clones followed by a normal npm install, before any native build.

The order is Alpha Android Debug → Alpha iOS Release simulator → Beta Android
Debug → Beta iOS Release simulator. Android APK inspection reads actual DEX
class_def tables. Generated Java registration must contain one exact public
package constructor, with either its fully qualified name or matching import;
comments and strings do not prove registration. iOS checks actual linked ObjC
class symbols and its standard Repack/Hermes bundle phase. Compiler stats and
source maps are diagnostic outputs through RN's standard bundle environment.

Android Debug does **not** run the normal embedded JS bundle phase. A separate
Android Release acceptance must prove the Gradle bundleCommand/config and embedded
Hermes output; Debug or an independent JS build cannot substitute for that check.
Neither native build proves native bridge invocation, remote loading on Hermes,
OS lifecycle behavior, transport permission, or signed release admission.

After the four native builds, independently recheck their captured ledger,
installed archive members, tracked input existence, explicit compiler error fields
and actual Core resource/map identities:

```sh
node tests/consumers/native-consumer/verify-federation-native-postflight.mjs \
  --report /absolute/native-evidence/verification.json \
  --ledger /absolute/frozen-pack-ledger.json \
  --output /absolute/new-offline-qualified.json
```

Then compile the first identity's real Android Release variant, without installing
it. This checks the actual Gradle task, the embedded APK asset against the task's
Hermes bytecode output, and the task's public Core source map:

```sh
node tests/consumers/native-consumer/verify-federation-android-release.mjs \
  --native-report /absolute/new-offline-qualified.json \
  --ledger /absolute/frozen-pack-ledger.json \
  --output /absolute/new-release-evidence-directory \
  --java-home /absolute/jdk17 \
  --gradle /absolute/gradle-9.0.0/bin/gradle \
  --android-sdk /absolute/android-sdk
```

Continuation and offline qualification use the frozen name/version identities
from the original receipt, so unrelated later repository packages are not silently
added to this acceptance graph. Original failed reports remain unchanged.

The temporary projects are retained as explicit live handles for the separately
authorized runtime stage. Each finished iOS DerivedData tree is removed after its
app is archived and retained outside DerivedData. The report lists every retained
path. Shared caches, existing apps, simulator data and authority stores are untouched.
No device is installed or started by this builder.

If a previous attempt has an observation-tool failure after Alpha Android built,
`--resume-report /absolute/previous/verification.json` may continue the same
workspace in a **new** evidence directory. It verifies the previous ledger,
identity, all captured build inputs, actual APK bytes and original successful
Gradle command before inheriting Alpha Android. It does not relabel the prior
failed report or pretend the continuation was a single fresh four-build execution.

The optional `reuse-rn-binary-downloads.mjs` helper only APFS-clones complete
versioned `.tar.gz` SDK downloads after gzip/SHA checks. It never copies a Pods
project, pod source tree, node_modules or compiler cache. Do not replace active
`.download` files. Normal RN scripts can obtain the same archives from their
standard URLs when a shared local download is unavailable.
