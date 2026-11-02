# Android native diagnostics

This library registers the RN module `FoundationNativeDiagnostics`. Capture is disabled until trusted native application code explicitly configures it. Register `FoundationNativeDiagnosticsPackage` in the RN package list; no RN method can enable capture or change identity/path/consent.

```kotlin
FoundationDiagnosticsHost.configure(application, DiagnosticsConfiguration(
    enabled = nativeDiagnosticConsent,
    context = DiagnosticContext(
        appId = trustedAppId,
        hostVersion = trustedHostVersion,
        runtimeId = committedRuntimeId,
        releaseId = committedReleaseId,
        buildId = verifiedBuildId,
    ),
    arch = "arm64", // actual process ABI: arm, arm64, x86 or x86_64
    watchdogThresholdMs = 5000,
    nativeImages = listOf(NativeDiagnosticImage(
        "libexample.so", verifiedCompleteElfBuildId,
    )),
))
```

Configure in the main app process before business startup. Context is fixed for that process's lifetime; activating another runtime/release requires a process restart before changing this provider's association. The caller supplies verified build/runtime metadata, never metadata from downloaded RN code. The ABI is checked against the running process. Other processes are rejected. `dispose()` removes only this collector's watchdog and restores its previous uncaught exception handler only if this collector still owns the handler slot. Pending reports remain durable. Explicit `enabled=false` installs nothing. `clear()` can erase this SDK's existing queue after opt-out using the last trusted host sandbox; no configured sandbox means an empty clear.

| Source                         | Supported boundary | Limitation                                                                                                                                                                                                          |
| ------------------------------ | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Java uncaught exception        | Android API24+     | Retains exception **class** and safe managed frames only. Always delegates the original uncaught handler, including when collection fails. No original handler means this collector does not install a replacement. |
| UI heartbeat                   | Android API24+     | Reports `app-hang` from `android-ui-watchdog`, never claims an OS-confirmed ANR. Native threshold500–60000ms; one report per blocked episode; suppressed while a debugger is attached.                              |
| `ApplicationExitInfo`          | Android API30+     | Reads own main-process native crash / ANR records after restart. OS retention/delivery is best effort. ANR without a supported stack is explicit `os-no-stack`.                                                     |
| Native tombstone protobuf      | Android API31+     | Real OS `getTraceInputStream()`, at most1MiB; official AOSP fields decoded with pinned protobuf-javalite4.36.2. No signal handler. Missing/malformed/oversized traces produce `os-no-stack`.                        |
| NDK native capture on API24–29 | Unsupported        | Status explicitly reports `unsupported-os`; Java/watchdog are still available. API30 native records lack the API31 tombstone stream.                                                                                |

The four RN methods all resolve **JSON strings**: `getStatus()`, `readPending(limit)` (integer1–32), `acknowledge(reportId)` and `clear()`. Envelopes match `foundation-observability/src/native-diagnostics.ts`. Original five-field context travels with each report. Historical OS records are accepted only when PID/time falls within a recorded process interval; the next main-process startup closes older intervals. Unknown/evicted/pre-instrumentation context is rejected and counted as `not-associated`, never relabeled with the current build.

`nativeImages` is an optional trusted build inventory, at most64 unique complete ELF IDs for the current process ABI. It is copied and persisted with the original process context. For an embedded image reported by Android only as `base.apk`, the complete ID must uniquely match that original inventory to recover the actual library basename. Unmapped container frames are omitted; no library name is guessed. A later binary's inventory cannot rewrite older crash association. Non-container ELF basenames remain unchanged and must still match the full ID at trusted symbol upload/query.

Only basename asset ID, actual ABI, complete ELF build ID, unsigned64-bit relative PC string, safe managed class/method/basename/line, exception class, timestamps/duration and stable report ID are retained. No exception message, URL, thread name, register, memory, log, absolute path or raw tombstone is persisted or returned. Native stack PCs come from official `rel_pc`; no double conversion or guessed load-address subtraction occurs. Symbol upload/query binds full build identity separately; this library does not symbolize uploaded binaries.

Storage is `application.noBackupFilesDir/foundation-native-diagnostics/`. Its directory is0700, files0600, with owner/type/link checks, `O_NOFOLLOW`, one retained OS file lock, bounded reads and fsynced same-directory atomic replacement. At most32 reports; each `{context,diagnostic}` report≤15360bytes after frame truncation, leaving transport envelope headroom under16KiB. State≤512KiB, so current state plus an interrupted atomic replacement≤1MiB. SDK-named interrupted `.part` files alone are removed on opening this owned directory. Queue overflow drops oldest and remains bounded. ACK persists removal while retaining bounded dedup history. Clear rotates the queue epoch, persists an OS-time cutoff, clears reports/dedup/obsolete process context and resets the watchdog; old in-flight events cannot repopulate it. It does not erase OS diagnostics, application credentials, keys or unrelated files. Same-UID malicious application code is outside the sandbox boundary.

## Reproduce

```shell
FOUNDATION_ANDROID_DIAGNOSTICS_TESTS=1 ./tools/with-node24.sh node --test packages/foundation-native-observability/android/tests/diagnostics.test.mjs
python3 packages/foundation-native-observability/android/tests/build-probe.py --out /absolute/new/evidence-directory
```

The opt-in test uses the cached Kotlin compiler, actual Android SDK and actual cached RN0.84 AAR for complete library compilation. It executes the actual pure production queue, collector policy and protobuf parser on the JVM, then passes their output into the shared JS validator/transport. Provide `FOUNDATION_PROTOBUF_JAR` for the exact4.36.2 runtime; the default independent toolchain path is checked by the test. It requires no device and does not claim OS capture. The probe builder uses shared Gradle/SDK caches and a temporary project automatically removed at exit; it builds a separate `org.foundation.diagnostics.probe.r1` APK from actual production sources and a small controlled NDK fault. It never installs/launches an app or changes an AVD. Install/run this synthetic probe only in an authorized isolated device window.

Official references: [ApplicationExitInfo](https://developer.android.com/reference/android/app/ApplicationExitInfo), [AOSP tombstone schema](https://github.com/aosp-mirror/platform_system_core/blob/main/debuggerd/proto/tombstone.proto), [protobuf Java runtime](https://github.com/protocolbuffers/protobuf). Protobuf is BSD3 licensed; Gradle dependency is pinned to4.36.2. It is a decoder dependency, not a crash-handler SDK.

Device qualification of this implementation used the separate probe on an API34 arm64 emulator: actual Java process death, UI heartbeat hang and NDK SIGSEGV; original-context recovery; ACK/restart and disabled-clear/history replay; and actual OS PCs through dump_syms, scoped HTTP native-symbolication and independent llvm-symbolizer. The two probe frames resolve to `probe.c` lines6 and12. No OS-confirmed ANR was injected in that run; the OS ANR metadata branch is implemented with an explicit missing-stack result. Physical devices and other OS versions are not implied by this emulator result.

`tests/run-probe.py --help` documents explicit probe-only install/reset/stop acceptance. It requires an authorized device window and a protected-host31-file reference; it never starts that protected application. `tests/verify-probe-symbols.mjs` takes the resulting native report, the actual APK-extracted shipped ELF, the corresponding unstripped ELF and a new output directory. It uses a fresh synthetic SQLite service, uploads real dump_syms output and compares exact OS PCs against llvm-symbolizer. Recorded native ACK/clear outputs pass the shared JS consumer shape checks; that check does not claim a live native-to-HTTP ACK transaction. The separate native device test verifies actual durable ACK and clear behavior.
