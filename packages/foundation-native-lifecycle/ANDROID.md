# Android integration

Install `@foundation/native-lifecycle@0.1.0-next.0`. This native-only package has
no JavaScript root entry and requires React Native from the consuming app. It has
no dependency on the foundation host, Storage, Files, Session or Debug.

Standard React Native CLI autolinking discovers
`org.foundation.lifecycle.FoundationLifecyclePackage` and calls its public
no-argument constructor. Register the package once. Do not also add it manually
when autolinking is enabled. The foundation development host explicitly includes
this same library project and imports its package, with no retained host copy.
The library adds no permissions, activities, services, JNI or network policy.

The bridge name and event name both remain `FoundationLifecycle`. Call
`getSnapshot({protocolVersion: 1})` with exactly that one property. The response
retains schemaVersion 1, processId, realmId, sequence, appState, event and timestamp.
The process UUID is shared by module instances in one process, while each module
instance gets its own realm UUID and sequence. Snapshot reads do not advance the
sequence. State changes are deduplicated; lowMemory and the final reload event
retain their existing behavior.

The implementation still listens to React lifecycle, application activity
callbacks and ComponentCallbacks2. It preserves visible-activity/configuration
handling, initial process importance, listener counting and active-RN-instance
checks. Snapshot, emission and invalidation remain synchronized. Invalidation
emits its existing final `reload` before closing, then unregisters all three
callback paths once. Captured late callbacks and new snapshot/listener requests
cannot reopen a closed module. Closed snapshots reject `E_DISPOSED`; unsupported
input rejects `E_UNSUPPORTED`, with the existing messages unchanged.

Run the opt-in source contract tests using an installed JDK and the shared Gradle
Kotlin compiler cache:

```sh
JAVA_HOME="/path/to/jdk" FOUNDATION_NATIVE_LIFECYCLE_ANDROID_TESTS=1 \
  node --test packages/foundation-native-lifecycle/tests/android-lifecycle.test.mjs
```

These compile the actual Kotlin module and test identity, state/sequence,
listener deduplication, multi-activity/configuration paths, memory events and
invalidation fences against explicit Android/RN ports. The CLI case uses the
installed RN dependency parser. They do not establish actual Android process
lifecycle, multi-window, memory-pressure or device behavior.
