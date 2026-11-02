# @foundation/native-session

Native persistent Session implementation for Android, iOS and HarmonyOS. This native-only package has no JavaScript root entry. Use `@foundation/session` for typed JavaScript coordinators.

Version: `0.1.0-next.15`. Harmony HAR remains `0.1.0-next.2`. Exact native dependency coordinates: NativeBoot `0.1.0-next.4`, NativeStorage `0.1.0-next.3`, NativeFiles `0.1.0-next.3`, NativeHTTP `0.1.0-next.4`. Harmony HAR separately requires NativeBoot `0.1.0-next.2` and RNOH; no NativeStorage HAR is implied.

Android canonical JSON writes into one owned builder per call, retaining sorted keys, quote-before-get and array access order, UTF-16 rejection and canonical bytes. `uint` and all other validation remain unchanged; no authority result is cached. Canonical uses `appendQuoted` directly rather than the standalone quote wrapper. Pure-fixture results do not establish an all-input speedup or that the actual bootstrap budget is met.

Android canonical quoting validates surrogate pairs in its existing escape loop without a UTF-8 encoder temporary buffer; malformed UTF-16 still rejects with `MalformedInputException(1)` and canonical bytes are unchanged. Debug finish and the existing confirmation fact use one typed WAL commit; clear remains separate, and validation, cancellation and physical readback remain complete. No authority result is cached. These changes do not establish application latency or a passed 60-second bootstrap deadline; existing 15-second JS/native Boot limits are unchanged.

Android typed V3 script execution reads the existing frozen owner and retains all three actual Current checks. In candidate-enabled legacy or not-FINAL state, the first real Current rejection can have a different code from the old standalone schema discriminator; this is not a claim that every rejection behavior is identical. Candidate-disabled still returns `E_DEBUG_V3_REQUIRED`. RN wire, DTOs, TypeScript declarations and the public error allowlist are unchanged; no system performance qualification is implied.

Main diagnostic fixtures are read only for an explicitly internal native host whose compiled manifest declares the reserved `host-native-diagnostics` module. A public host declaring only `debug-host` uses its public policies and has no Main fixture dependency. This implementation fix retains the public API and requires an Android/iOS native rebuild.

This native patch preserves legacy embedded-command WAL replay and uses a distinct private enrollment fact for atomic coverage/head publication. An older binary cannot recover the new fact kind: complete any pending transaction with the supporting host before downgrading. Updating npm/JS alone does not deliver this Android/iOS fix.

RN module `FoundationSession` implements protocol 2 `getCapabilities`, `attach`, `execute`, and `inspect`. The library owns the sealed ledger, fenced mutations, recovery, operation receipts and restricted native services. Android/iOS retain existing installation markers, keys, AAD and persistent formats. Harmony uses its own HUKS-sealed journal and protected sequence/hash floor.

Configure the trusted native host before Boot and RN startup:

- Android: `FoundationSessionHost.configure(SessionHostConfiguration(...))`, then Boot preflight `FoundationSessionHost.preBootCheck(context)`. Supply a real `SessionModuleStoragePort`; register `FoundationSessionPackage` once.
- iOS: `FoundationSessionConfigureHost` with a real `FoundationSessionModuleStoragePort`. Link `FoundationNativeSession`; do not compile a second host copy of Session.mm. Native HTTP uses `FoundationSessionNativeServices.h`.
- Harmony: await `BootCoordinator.begin(context)`, stop on recovery, then `SessionService.initialize(context, 'production')`. Register the ETS/C++ packages once and inject native-only Session access into HTTP/Image/Debug.

Do not expose the private Store, inject success-only cleanup, generate installation identities in adapters, clear old data, or bypass a failed native capability check. Business authentication, endpoints and signing policy come from the consuming application. Candidate/schema3 business readiness is not advertised where unsupported.

The current development version adds Android/iOS V3 native resource composition. Configure the same native authority and real Debug/Image/Storage/Network owners before RN startup. The native read-only `resourceProtocol` and `authenticationMode` constants reflect this frozen configuration; JavaScript cannot enable V3 or supply a signing-policy hash. A deliberately configured `anonymousOnlyAuthentication` host admits only genuinely anonymous state and rejects account credentials or previous authenticated state before a business write. It is mutually exclusive with a trusted native authentication provider, and is not an authentication substitute.

Public `FoundationSessionDebugDomainV3` and `FoundationSessionDebugTaskV3` supply lifecycle, current-owner task admission, controlled module-file/transfer operations and one-shot script execution. Their physical runtime port is supplied by a thin native host using NativeFiles' module store and lock lease; the library owns protected metadata and transition rules. Scan callbacks, transfers and execution must retain their actual admitted task/identity. Generic Files cannot bypass the retired Debug namespace. These new software paths are compiled and under integration; complete on-device execution/recovery and a new versioned SDK delivery remain pending. Harmony retains its existing V2 support and does not claim schema3 parity.

Published files are explicit in package.json. Test harnesses, diagnostic probes, patch candidates, build trees and dependencies are excluded. Targeted protocol and system verification is underway; compilation or synthetic authority probes do not establish complete device/upgrade acceptance. Full integration guidance lives in the source repository at `docs/foundation-v2/native-session-integration.md`.
