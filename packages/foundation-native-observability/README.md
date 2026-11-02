# @foundation/native-observability

Independent native crash and responsiveness collectors for Android, iOS and Harmony. Collection is disabled until trusted native host code supplies consent, a private application storage location and verified application/build context. Downloaded RN modules cannot enable collection, change attribution or choose paths. The package requires no hosted telemetry account.

The RN-visible module is `FoundationNativeDiagnostics`. Its four methods return `Promise<string>` containing protocol version 1 JSON:

| Method | Response |
| --- | --- |
| `getStatus()` | `{protocolVersion:1,platform,enabled,sources:[{source,available,reason?}],association?:{rejectedReason:'not-associated',rejectedCount}}` |
| `readPending(limit)` | `{protocolVersion:1,reports:[{context,diagnostic}]}`; integer limit 1–32 |
| `acknowledge(reportId)` | `{protocolVersion:1,acknowledged:boolean}` |
| `clear()` | `{protocolVersion:1,cleared:number}` |

Use the matching `@foundation/observability/native-diagnostics` transport and authenticated self-hosted telemetry sink. It sends each original-context report with stable IDs and acknowledges native storage only after the receiving service accepts it. Lost responses retain reports for idempotent retry. Importing either package starts no capture. Explicit native configuration with `enabled:false` still permits privacy clearing of the previously configured SDK storage. A never-configured host cannot discover another application's storage.

Each report retains only bounded frame identities, full image build IDs, hexadecimal 64-bit relative instruction offsets, an original OS timestamp when available, a source and the original trusted five-field context. It excludes free-form messages, URLs, absolute paths, registers and memory. Java managed frames remain separate from native frames. Missing native stacks carry an explicit reason. A maximum of 32 pending reports, each at most 15 KiB, fits the receiving service's 16 KiB event limit. Platform queues define their eviction and deduplication boundaries; this is bounded diagnostics rather than guaranteed archival retention.

| Platform | Native sources | Availability boundary |
| --- | --- | --- |
| Android | Chained Java uncaught handler, main-thread heartbeat watchdog, OS `ApplicationExitInfo` | Exit history requires API30; native tombstone streams require API31. Earlier native-stack support is reported unavailable. A watchdog observation is `app-hang`, not an OS-confirmed ANR. |
| iOS | MetricKit diagnostic subscriber; optional host-owned PLCrashReporter adapter | MetricKit delivery is controlled by the OS. Optional reporter capture/spool policy belongs to the host; the SDK does not silently install signal handlers. |
| Harmony | Actual HiAppEvent `APP_CRASH` and `APP_FREEZE` watcher | Only associated native OS events are accepted. The provider does not synthesize OS reports or read external log files. |

See [Android](android/README.md), [iOS](ios/README.md) and [Harmony](harmony/README.md) for host initialization, handler ownership, original-build association, platform-specific storage and verification. Unknown or ambiguous old-build associations are rejected rather than assigned to a newer binary. Follow each provider's rules when activating releases in the same process; a configured context must not be guessed from JS state.

The self-hosted telemetry service's `/v1/native-symbolicate` accepts matching Breakpad symbol artifacts. Trusted build CI must export and upload symbols from the same binary, binding binary SHA, full ELF build ID or Mach-O UUID and architecture. Raw dSYM/DWARF archives are stored without claiming executable parsing. See [the service guide](../../services/telemetry-api/README.md).

Host compilation, synthetic callback tests and actual OS fault capture are separate verification results. Consult the current [test report](../../docs/foundation-v2/testing-report.md) before extending a source or simulator result to production devices.
