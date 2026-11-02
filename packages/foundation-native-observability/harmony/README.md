# Harmony native diagnostics HAR

`FoundationNativeDiagnostics` captures **actual HiAppEvent OS callbacks** for `APP_CRASH` (`NativeCrash` only) and `APP_FREEZE`. It does not install a signal/exception handler, synthesize system events, change HiAppEvent global configuration, open OS log files or clear OS events. Collection starts disabled. RNOH integration follows the independent Connectivity/Lifecycle HAR pattern.

## Native integration

Register `FoundationNativeDiagnosticsPackage` in the ArkTS package list, and C++ `foundation::diagnostics::DiagnosticsPackage` from `src/main/cpp/FoundationNativeDiagnosticsPackage.h` in the corresponding native package list. Add the HAR as `@foundation/native-observability`. The RN-visible module name is `FoundationNativeDiagnostics`.

Native-only hosts import from `@foundation/native-observability/Host`, which loads the same production provider without RNOH UI/runtime initialization. The original Index/RN exports remain compatible. Before business startup, trusted **native** host code calls `FoundationDiagnosticsHost.configure()` once per process:

```typescript
FoundationDiagnosticsHost.configure({
  enabled: nativeConsentEnabled,
  filesDir: abilityContext.filesDir,
  bundleName: "org.example.app",
  arch: "arm64",
  context: {
    appId: "org.example.app",
    hostVersion: "1.0.0",
    runtimeId: "verified-runtime-id",
    releaseId: "native-committed-active-release",
    buildId: "verified-native-build-id",
  },
});
```

Use actual trusted build metadata, the process ABI and the release committed by the native host. Do not copy these example identifiers, accept paths/identity/consent from a downloaded RN module, or guess the crashed release from a new binary. This process context is fixed for its lifetime: a host that activates another runtime/release in-process must restart before using this provider to attribute that new context. Explicit `enabled:false` loads this SDK's existing queue so it can still be cleared; it installs no watcher and writes no new process context. The SDK generates a random, private watcher name once, persists it atomically **before** subscription and reuses it on normal process/version upgrades. HiAppEvent historical delivery depends on this stable identity; generating another name each startup loses old-process delivery. Old queues without the optional private `watcherName` remain readable and acquire one on opt-in. `dispose()` invalidates callbacks and removes only this SDK's uniquely named watcher. It does not erase pending reports. Configuration cannot be changed through RN.

The adapter stores the last eight trusted process contexts (`pid`, native startup timestamp, the next-start upper bound for historical PIDs, ABI and five context identifiers). On delivery after restart, it associates the OS event PID/time with the original recorded process. Unknown, evicted or pre-instrumentation context is **rejected as `not-associated`**, counted in status, and never assigned the current build. This deliberately loses unassociated diagnostics rather than mislabeling them. Counters are bounded and process-local.

## RN contract

All four methods return `Promise<string>` containing JSON. There is no RN `configure`, direct event injection, filesystem path, raw crash object or consent setter.

| Method                  | JSON result                                                                                                                                                           |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getStatus()`           | `{protocolVersion:1,platform:'harmony',enabled,sources:[{source:'harmony-hiappevent',available,reason}],association:{rejectedReason:'not-associated',rejectedCount}}` |
| `readPending(limit)`    | `{protocolVersion:1,reports:[{context:{appId,hostVersion,runtimeId,releaseId,buildId},diagnostic:NativeDiagnostic}]}`                                                 |
| `acknowledge(reportId)` | `{protocolVersion:1,acknowledged:boolean}`; nonexistent ID is `false`                                                                                                 |
| `clear()`               | `{protocolVersion:1,cleared:number}`; count of accepted queued reports removed                                                                                        |

`limit` must be an integer 1–32; IDs are SHA256 lowercase hex. Invalid requests reject with `E_INVALID_REQUEST`. Source reasons are `not-configured`, `disabled`, `available`, `watcher-unavailable`, `watcher-removal-failed`, `storage-unavailable` and `disposed`. A failed source is explicitly unavailable. Persistence failures reject with bounded codes, not native messages or paths. After an ambiguous durable write, capture remains unavailable until restart, avoiding stale memory overwriting the durable queue. If malformed persisted JSON prevented initialization, explicit `clear()` may replace this SDK file; restart is required to resume capture.

SDK pending reports must be acknowledged only **after** durable acceptance by the observability outbox. Offline reports survive process restart. Duplicate OS delivery is deduplicated by a bounded set of 128 report hashes, including after ACK. Once capacity is reached, the oldest pending report is evicted.

## Payload and storage boundaries

The authoritative shared diagnostic schema is `packages/foundation-observability/src/diagnostics.ts`. This Harmony projection emits `native-crash` or `app-hang`, `platform:'harmony'`, `moduleId:'host'`, original `buildId`, report SHA, source, original OS `capturedAt` (milliseconds), and at most 32 native frames. It retains **only** basename `assetId`, original ABI, complete hexadecimal native `buildId` and hexadecimal `pc`. Official OS `frame.pc` is a relative instruction offset within the binary file; it stays a string, preserving 64-bit precision. No absolute-address subtraction or symbol-offset substitution occurs.

NativeCrash uses `exception.frames`; freeze reads at most 16 OS `threads` and projects bounded `frames` in OS order, without retaining names/IDs. A frame without full image BuildId or hexadecimal PC is omitted. Missing/unknown frame schemas produce `frames:[]` with `framesUnavailable:'os-no-stack'`; this is not a complete-stack claim. The adapter never stores/returns URLs, exception messages, symbols, thread names, registers, memory, hilog, absolute paths or OS log bodies. It never reads `external_log`. Each callback processes at most 32 events; extra events are outside this bounded snapshot.

Owned storage is `<trusted filesDir>/foundation-native-diagnostics/queue.json`. Native `UIAbilityContext.filesDir` is inside the application sandbox, whose parent isolation prevents traversal by other application UIDs. SDK `Stat.uid`/`gid`/`mode` are checked. Actual API23 `filesDir` and SDK directories are OS-managed `0770`, with file owner and private group both equal to the process UID; the probe independently confirmed native `getuid()==getgid()`. The adapter accepts group write **only** for `gid==uid==process.uid`, rejects a writable foreign/shared group, rejects every other-user write bit, and rejects symlink/non-file paths, reads/writes use `NOFOLLOW`, and opened file identity is verified. ArkTS fs does **not** expose `chmod`, mode arguments or `OpenMode.EXCL`; this adapter does not claim to set 0700/0600. It relies on the trusted OS sandbox, owner checks, unpredictable private temporary names and the single process/UI actor owner. A malicious process already running as the same application UID is outside this boundary; this is not a cross-process lock or descriptor-relative filesystem API.

State is capped at 512 KiB, reports at 32, each `{context,diagnostic}` report at 15 KiB (frames are truncated as needed, reserving 1 KiB within the 16 KiB service envelope); current file plus one atomic write stays within 1 MiB. Interrupted SDK-named `.part` files are removed only in this owned directory. Writes use same-directory rename plus file/directory fsync. ACK rewrites without the acknowledged payload. `clear()` retains the private technical watcher identity, rotates the callback epoch before clearing reports, dedup set and obsolete context history, persists a monotonic OS-event cutoff, then registers a new owned watcher. Late callbacks from the old watcher cannot repopulate the queue. Other watchers, OS events, Session, credentials and keys are untouched.

## Verification

```shell
node --test packages/foundation-native-observability/harmony/src/test/diagnostics.test.mjs
```

These tests transpile the actual ArkTS model/adapter/store source with explicit fake HiAppEvent ports and Node filesystem ports; the pure model also receives strict TypeScript checking. Cases cover official object-array fields, full uint64 PC, original context/ABI association, rejected unknown context, privacy projection, output against the shared schema, duplicate/ACK/restart/capacity policy, stale callbacks, watcher failures, actual store partial I/O, symlinks/mode checks, and atomic/fsync failure semantics. **These model/port cases do not themselves prove OS event capture.** The separate installed HAP qualification below does.

Independent HAR compilation passed using DevEco ETS SDK API24 `6.1.1.115` (Beta1), Hvigor OHOS plugin `6.24.1`, RNOH `0.84.4`, compatible SDK API12, release mode, `--no-parallel`. This is a source HAR build, not a final published npm consumer build. Reproduce with `src/test/build-har.py --work <new-private-work-directory> --out <new-evidence-directory>`; shared caches are reused.

Actual API23 qualification passed with the existing owned `Foundation_H18_API23_R1` image (`OpenHarmony-6.1.0.115`), compiled by API24 SDK. The independent `org.foundation.nativec32probe.r7` A/B HAPs used this production native-host entry and a tiny dedicated NAPI fault library; no RN C++ build or RN instance was required:

- Real A C++ SIGSEGV, normal B update, stable persisted watcher identity and actual OS `APP_CRASH` receipt in B, with the original A context and 28 bounded native frames.
- Actual native ACK `true`, repeated ACK `false`; real UI actor freeze, actual OS `APP_FREEZE` from both the SDK and a separate business watcher, queue/clear without old-event refill, and another actual B crash after clear.
- Actual first frame `libc32fault.so`, full ELF BuildId `0f60c35ada224cf71cb299cd2f987aab7f25fa73`, relative PC `0000000000001c64`; independent LLVM resolves `C32KnownNativeCrash`, `fault.cpp:9`.
- The unchanged saved OS report was ingested through real isolated telemetry HTTP (200); symbols from the **actual A HAP shipped ELF** and its same-BuildId debug ELF were exported by pinned `dump_syms` (2.3.9), uploaded (201), read after SQLite restart (200) and resolved over `/v1/native-symbolicate` (200). Both actual fault-library frames match independent LLVM function/file/line. This replay does not claim that the earlier device ACK was caused by this later upload.

Versioned drivers are `src/test/os-probe.mjs` (build/runtime), `src/test/os-probe/` (dedicated HAP) and `src/test/verify-os-symbols.mjs` (isolated HTTP). Final evidence is `artifacts/foundation-v2/revalidation-20261031T2345/c32-harmony-os-r7/verification.json` and `http-symbolication-r1/verification.json`. This qualification used two observation phases on the **same installed A/B HAPs**: the initial probe incorrectly polled with a new Want while arming a fault, producing a `LIFECYCLE_TIMEOUT`; that event was excluded. The corrected tool passively observes fault-armed markers and resumed the existing B process without reinstall/reset, then qualified actual `APP_FREEZE`, clear and later crash. No fake system callback or HiAppEvent `write()` was used. Emulator shutdown was normal and retained existing Apps, userdata, definitions, image and HUKS/keys.

The Node/native-stat contract tests cover the private-app-group `0770` case and reject writable foreign groups, other-user writes, wrong owners, links and malformed state. Public ArkTS `process` exposes no `gid`; native `getgid()` is used only by the dedicated probe to document the actual OS tuple, not by a new product C++ filesystem implementation. Security relies on the trusted Ability sandbox and OS application UID isolation, not a claim to set chmod modes. See [official application UID isolation](https://github.com/openharmony/docs/blob/master/en/application-dev/quick-start/common-problem-of-application.md) and [sandbox directory mapping](https://github.com/openharmony/docs/blob/master/en/application-dev/file-management/app-sandbox-directory.md).

Primary event field sources:

- [Crash event fields](https://github.com/openharmony/docs/blob/master/en/application-dev/dfx/hiappevent-watcher-crash-events.md): milliseconds, `exception.frames` object array, `file/buildId/pc` semantics.
- [Freeze event fields](https://github.com/openharmony/docs/blob/master/en/application-dev/dfx/hiappevent-watcher-freeze-events.md): bounded projection of `threads[].frames`.
- [Official ArkTS subscription and real C++ fault example](https://github.com/openharmony/docs/blob/master/en/application-dev/dfx/hiappevent-watcher-crash-events-arkts.md).
- Local API24 declarations inspected (API23 target runtime has not been exercised): DevEco SDK `@ohos.hiviewdfx.hiAppEvent.d.ts`, `@ohos.file.fs.d.ts`, `@ohos.security.cryptoFramework.d.ts`, `@ohos.process.d.ts` and `@ohos.util.d.ts`.
