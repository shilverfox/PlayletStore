# Tri-Platform Open-Source Integration & Architecture Rectification Baseline (P0–P3)

Status: 2026-11-20 engineering execution baseline, grounded strictly in the current monorepo state (R27 candidate archive `releases/foundation-sdk-20261102-candidate-r27/release.json`, commit `26d7fee` baseline, `docs/foundation-v2/maintenance-inventory.md`, and current P0–P2 software-layer rectification deliverables).

> **Evidence boundary**: Portable Jest / `node --test` suites verify JS contracts and mocked transport behavior; they do **not** grant native ABI, RN/RNOH device, loopback OS socket, or performance SLO qualification. Long-lived private package registries and remote CI runners remain deferred per project policy.

---

## 1. Current Tri-Platform Baseline

| Dimension                    | Android & iOS (`apps/mobile`)                                                                                                                                      | HarmonyOS (`apps/harmony`)                                                                                                        | Shared Foundation Contract                                                                                                             |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| RN / React                   | RN `0.84.0`, React `19.2.3`                                                                                                                                        | RN `0.84.1` / RNOH `0.84.4`, React `19.2.3`                                                                                       | Declared independently in `foundation.bom.json`                                                                                        |
| Bundler & Module Format      | `@callstack/repack` `5.4.2` + `@module-federation/enhanced` `2.9.1` (`@foundation/federation-build`, `native-script-router.ts`)                                    | Metro (`bundleFormat: 'metro-js'`), no Re.Pack (`HarmonyAdapters.ts`, `HarmonyReleaseExecution.ts`)                               | `@foundation/module-contracts`, `@foundation/module-runtime` (`portable-validator.ts`, `repair-transactions.ts`)                       |
| Session & Portable Resources | `HostContext.tsx` → `PortableHostSession` (`host-session-port.ts`), `createLiteHostSession` (`host-session-lite.ts`), V2/V3 narrowers (`host-resources-v3.ts`)     | `HarmonyModuleResources.ts`, `HarmonyReleaseContext.ts`, `HarmonyStateSeal.ts`, `apps/harmony/HostServices.js` (`toBusinessHost`) | `@foundation/session/lite` (`LiteCoordinator`, `HostResources`, `resourceProtocol: "lite-1"`), `BusinessHostView` (`business-host.ts`) |
| Network & Native Security    | `@foundation/network` (`NetworkClient`), `@foundation/native-network` (v3), `ky` `^1.8.2` (`apps/mobile/src/services/foundation-ky.ts`), `useUser` Session binding | Native HTTP/Files/Security Harmony HARs (note `Connectivity` `.2` vs HAR `.1`; no standalone Storage HAR per `BOM.md`)            | `@foundation/network` (`NetworkTransport`, `AuthProvider`, `nativeSession: true` fencing)                                              |
| Observability & Crash        | `@foundation/observability`, OTLP/HTTP JSON sink (`apps/mobile/src/foundation/otel-sink.ts`), Android ExitInfo/NDK, iOS PLCrashReporter `1.12.0` (default off)     | Harmony API23 `APP_FREEZE`/Crash + ELF/DWARF symbolication, `services/telemetry-api/service.mjs`                                  | Bounded outbox, full-string/key redaction, ACK-before-delete, session isolation                                                        |

---

## 2. Core Architectural Contracts to Preserve

### 2.1 `Session Lite` Protocol & Portable Resource Boundary (`@foundation/session/lite`)

- **Authority separation**: Business UI (`apps/mobile/src/hooks/domain/...`, remote modules) consumes only `HostServices` (`apps/mobile/src/foundation/HostContext.tsx`), `BusinessHostView` (`apps/mobile/src/foundation/business-host.ts` / `apps/harmony/HostServices.js` `toBusinessHost`), and `PortableHostResources` (`host-session-port.ts`), enforced at compile time by `apps/mobile/src/tests/host-resources-contract.ts` (`NoDurableSessionFields`, `NoDurableTicketFields`).
- **Realm fencing**: `LiteCoordinator` (`packages/foundation-session/src/lite.ts`) binds every `resources()` view to an `IdentityTicket` (`identity` + `{ processNonce, realmId }`) and an `AbortController` (`resources.signal`). Any login, logout, environment switch, or `dispose()` aborts active `resources.signal` and invalidates prior tickets (`session-lite-stale`).
- **V2/V3 convergence**: `narrowV3Resources` and `narrowV2Resources` in `apps/mobile/src/foundation/host-resources-v3.ts` project internal V2/V3 hosts onto `lite-1` (`/* removed in P3c */`) without synthesizing missing durable capabilities.

### 2.2 Cross-Bundler `module-runtime` Abstraction

- **Shared protocol, distinct artifacts**: `@foundation/module-runtime` (`index.ts`, `portable-validator.ts`, `repair-transactions.ts`) owns manifest schema, ECDSA P-256 signature verification, SHA-256 inventory validation, atomic pointer transitions (`current`/`previous`/`candidate`/`launching`), launch-generation health commit, and quarantine recovery across all three platforms.
- **Bundler-specific execution**:
  - **Android / iOS (Re.Pack)**: `@foundation/module-runtime/native-script-router` registers a single `AsyncSeriesBailHook` dispatcher on `ScriptManager`, gating `/foundation/installed/(debug|release)/` file URLs behind native ownership and `Current` checks (`@foundation/release-runtime/native-io-v3`).
  - **HarmonyOS (Metro)**: `apps/harmony/harmony/entry/src/main/js/HarmonyAdapters.ts` (`selectionToLocalPlan`) and `HarmonyReleaseExecution.ts` (`ReleaseNative`) map signed inventories into ordered `metro-js` script plans without Re.Pack or MF chunk semantics.

### 2.3 Network Ownership & `nativeSession` Security Invariant

- `@foundation/network` (`NetworkClient`) is the **single owner** of origin pinning, `AuthProvider` single-flight refresh, idempotency-gated retries, deadline timeouts, `NetworkError` normalization, and secret-free `NetworkEvent` telemetry.
- Requests carrying `nativeSession: true` (`TransportRequest`) must **never** be executed by a JS HTTP transport (`createFetchTransport` or `createKyNetworkTransport`); they must fail closed with `NetworkError('auth', requestId)` before any JS network I/O.

---

## 3. Open-Source Adoption & Replacement Criteria

Grounded in `docs/foundation-v2/maintenance-inventory.md`, replacement requires contract parity, tri-platform verification, reversible fallback, and net reduction in long-term maintenance burden:

| Area                                                                                                | Candidate / Pilot                                                                                                   | Preserved Foundation Invariants                                                                                                                                                                                                | Exit / Promotion Gate                                                                                                                                                                                                                                                                 |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HTTP Client (`apps/mobile/src/services/`)                                                           | `ky` `^1.8.2` via `createKyNetworkTransport` & `createBusinessKyClient` (`foundation-ky.ts`)                        | `nativeSession: true` rejected pre-fetch; `retry: 0`, `throwHttpErrors: false`, `timeout: false`, `credentials: 'omit'`, `redirect: 'error'`; `createBusinessKyClient` routes strictly through `PortableHostResources.request` | Jest (`foundation-ky.test.ts`, `useUser.test.tsx`, `Example.test.tsx`) passed and `useUser` (`useUser.ts` / `createUserServices`) bound to Session resources; `@foundation/network` loopback HTTP vectors + RN/RNOH device matrix & legacy `instance` fallback retirement remain open |
| Telemetry Exporter (`packages/foundation-observability`, `apps/mobile/src/foundation/otel-sink.ts`) | OpenTelemetry OTLP/HTTP JSON `Sink` pilot (`createOtlpLogsSink`) wired optionally in `ObservabilityDiagnostics.tsx` | Bounded disk outbox, OS file lock (`native-storage.ts`), PII/key redaction, ACK-before-delete, account-switch isolation, source-map/build identity                                                                             | `otel-sink.test.ts` (6 tests) & `ObservabilityDiagnostics.test.tsx` (5 tests) pass in Jest and `ObservabilityDiagnostics.tsx` passes ESLint/Prettier; non-sandboxed loopback recovery (`observability.test.ts`), RN Hermes & Harmony RNOH bundle/CPU impact remain open               |
| Control-Plane Backend (`services/release-api`)                                                      | Self-hostable DB/Auth/S3-compatible object storage adapters                                                         | Self-deployed only; channel generation CAS, P-256 envelope signing, immutable artifacts, rollout/rollback audit                                                                                                                | Interface parity against `services/release-api/service.test.mjs` without rewriting release state machine or admission policy                                                                                                                                                          |
| Durable Session / Security (`packages/foundation-session`, `foundation-security`)                   | **No replacement** in P0–P3                                                                                         | Fenced V2 begin→cleanup ACK→validation→commit, receipt-checked timeouts, AEAD/KeyStore/Keychain isolation                                                                                                                      | Retain custom fenced state machine; only extract standalone native libraries and shared contract test vectors                                                                                                                                                                         |

---

## 4. P0–P3 Rectification Execution Plan

### P0: Tooling, Packaging, Diagnostics & Portable Network Pilot (Software Layer Landed)

1. **Tooling, packaging & delivery baselines**:
   - `tools/native-format/format.py` scoped path validation fixed (`scope_relative_parts`, `collect_long_files`, `validate_files`) and verified with `tools/native-format/format.test.mjs` (2/2 pass).
   - `packages/foundation-ui/package.json` adds optional `peerDependenciesMeta` for `react`/`react-native`; `foundation.packages.json` and `foundation.bom.json` updated for `FoundationNativeModuleLocks.kt` and Session Lite image/debug/release Kotlin files (`npm run delivery:check && npm run delivery:bom` pass under Node `v25.9.0`).
   - `apps/mobile/jest.config.js` deduplicates `react`/`react-native` via `moduleNameMapper`, ignores `<rootDir>/scripts/`, and transforms `@callstack/repack` and `ky`; Prettier alignment applied across touched mobile sources.
2. **Host diagnostics & native debug admission**:
   - `apps/mobile/android/app/src/main/java/com/boilerplate/FoundationDebugModule.kt` updated with `DebugTask` / `admitTask` portable and V3 debug host task admission (native Gradle/device verification remains open).
   - `apps/mobile/src/foundation/ImageDiagnostics.tsx` updated to consume `HostContext` Session `portableImageRequest` and render `FoundationImageTokenView` (controlled) or `FoundationPortableImageView` (portable Android token view).
3. **Transport pilot & Business API adapter**:
   - `createKyNetworkTransport` and `createBusinessKyClient(resources, options?)` landed in `apps/mobile/src/services/foundation-ky.ts` with `ky` retries/HTTP-throws/timeout disabled and `nativeSession: true` blocked pre-fetch; `apps/mobile/src/services/instance.ts` preserves compatibility shim and re-exports `foundation-ky.ts` APIs (`foundation-ky.test.ts` passes in Jest).

### P1: Domain Service Migration & Cross-Platform `ky` Device Matrix (Software Session Binding Landed; Device & Loopback Gates Open)

1. **Domain session binding**: `apps/mobile/src/hooks/domain/user/useUser.ts` and `userService.ts` (`createUserServices`) bind user queries to `HostContext` Session `resources()` → `createBusinessKyClient(resources)` with fail-closed `host-session-required` and query cancellation on `scopeKey` transitions (`useUser.test.tsx`, `Example.test.tsx` pass in Jest). Legacy `UserServices.fetchOne` without explicit `client` remains as a compatibility fallback until P3 retirement.
2. **Loopback & device matrix (Open)**: Execute `@foundation/network` loopback HTTP vector parity (`packages/foundation-network/network.test.ts` scenarios: late cancel, 401 single-flight refresh, `redirect: 'error'`, non-idempotent POST retry block) outside sandboxed loopback restrictions and against Android RN `0.84.0`, iOS RN `0.84.0`, and Harmony RNOH `0.84.4` real `fetch` implementations.
3. **Runtime profiling (Open)**: Measure bundle impact, Hermes compatibility (`Request`, `Headers`, `AbortSignal`), and redirect behavior before switching any default JS transport.

### P2: Telemetry Exporter Pilot & Tri-Platform `BusinessHostView` (Software Pilots Landed; Runtime & Collector Gates Open)

1. **OTLP exporter pilot**: Unidirectional OpenTelemetry OTLP/HTTP JSON (`ExportLogsServiceRequest` v1) `Sink` adapter implemented in `apps/mobile/src/foundation/otel-sink.ts` (`createOtlpLogsSink`, verified in `otel-sink.test.ts`), preserving `@foundation/observability` outbox, redaction, and ACK-before-delete invariants, and wired optionally via `otlpEndpoint` / `sink` props into `ObservabilityDiagnostics.tsx` (`ObservabilityDiagnostics.test.tsx`, 5 tests passing; zero-arg offline probe remains backward compatible).
2. **Tri-platform `BusinessHostView` projection**:
   - `apps/mobile/src/foundation/business-host.ts` (`createBusinessHost`, `useBusinessHost`) projects Android/iOS `HostServices` into platform-agnostic `BusinessHostView` (`business-host.test.ts` passes in Jest).
   - `apps/harmony/HostServices.js` (`createHarmonyHostServices().toBusinessHost`) projects HarmonyOS host services into the matching `BusinessHostView` (`metro-js`, secret-free identity, session/signal/realm-fenced API client, module loader, fail-closed missing/disposed guards), registered in `tools/delivery/test-patterns.json` and verified by `apps/harmony/tooling/host-business-bridge.test.cjs` (6/6 pass via `node --test`).
3. **Bundler protocol vectors & backend evaluation (Open)**: Unify shared protocol test vectors between Re.Pack (`native-script-router.ts` / `release-native-io-v3.ts`) and Harmony Metro (`HarmonyAdapters.ts` / `HarmonyReleaseExecution.ts`), and evaluate `services/release-api` storage/auth plug-in seams via `service.test.mjs` parity.

### P3: Tri-Platform `Session Lite` Protocol 4 Core & Legacy Host Retirement (`P3c`)

1. **Tri-platform Session Lite Protocol 4 core, native bridges & thin-host wiring (Software Layer Landed)**:
   - **JS admission (`@foundation/session/lite`)**: `packages/foundation-session/src/lite.ts` admits `"android"`, `"ios"`, and `"harmony"` protocol-4 capabilities while rejecting unknown platforms (`packages/foundation-session/*.test.ts` 82/82 pass).
   - **HarmonyOS (`@foundation/native-session/harmony` & `apps/harmony`)**: `SessionLite.ets`, `FoundationSessionLite.ets` (`UITurboModule`), and standalone `FoundationSessionLitePackage.ets` (`RNOHPackage`, keeping `FoundationSessionPackage.ets` V2 intact) implement Protocol 4 owner/authority/scoped-storage/network fencing; `apps/harmony/LiteSessionHost.js` and `apps/harmony/HostServices.js` (`startLiteSession`) compose `LiteCoordinator` + `NetworkClient` + `QueryClient` directly into `BusinessHostView` (`apps/harmony/tooling/harmony-lite-host.test.cjs` + `native-session-lite.test.cjs` + `native-session-library.test.cjs` + `host-business-bridge.test.cjs` pass end-to-end against real ArkTS).
   - **iOS (`@foundation/native-session/ios/lite`)**: `FoundationSessionLite{Types,Owner,Host,Module}.{h,mm}` implement Protocol 4 Objective-C++ owner/authority/CommonCrypto-namespaced scoped storage/URLSession host, strict HTTPS `FSLHost.networkOrigin` & `FSLHost.isInstalled`, and `RCTEventEmitter` module (`FoundationSessionLite`, `constantsToExport` exposing `enabled` and `networkOrigin`), syntax-verified against iOS Simulator SDK + React Pods headers with `-Wall -Wextra -Werror` (0 warnings) and executed via `tests/native/mobile-host/ios-session-lite.test.mjs` (5/5 pass).
   - **Mobile thin host (`apps/mobile`)**: `apps/mobile/src/foundation/lite-native-adapter.ts` (`composeNativeSessionLite`, `resolveLiteNetworkOrigin`, `resolveLiteControlBinding`) enables `LiteHostRuntime.tsx` to support both Android split resource modules and iOS/Harmony unified Protocol 4 modules (`lite-native-adapter.test.ts` passes in Jest), and `apps/mobile/src/hooks/domain/user/userService.ts` retires its last unauthenticated `instance` fallback (fail-closed `host-session-required` when no `BusinessKyClient` is provided).
2. **Legacy Host Retirement (`P3c`, Open)**:
   - Complete production OTA and out-of-repo consumer qualification gates on Android, iOS, and HarmonyOS (`native-host-retirement.md`).
   - Remove temporary `narrowV3Resources`, `narrowV2Resources`, and `createLegacyNativeHostSession` (`apps/mobile/src/foundation/host-resources-v3.ts` / `host-session-platform-runtime.ts`) and legacy `services/instance.ts` shim once historical V2/V3 regression consumers have migrated completely.
   - Lock final BOM (`node tools/delivery/bom.mjs --check`).

---

## 5. Tri-Platform Acceptance Checklist

### A. Portable & Static Gates (Node / Jest / TypeScript)

- [x] `cd apps/mobile && npx tsc --noEmit` passes with 0 errors; `npx eslint` and `npx prettier --check` pass with 0 errors across all `src/services/*.ts`, `src/hooks/domain/**`, `src/screens/Example/**`, and all 31 created/modified Session Lite & OTLP files in `src/foundation/` (including `ObservabilityDiagnostics.tsx` and `ObservabilityDiagnostics.test.tsx`).
- [x] `cd apps/mobile && npx jest` passes all 8 suites / 41 tests (`foundation-ky.test.ts`, `useUser.test.tsx`, `Example.test.tsx`, `otel-sink.test.ts`, `ObservabilityDiagnostics.test.tsx`, `business-host.test.ts`, `Skeleton.test.tsx`, `ThemeProvider.test.tsx`).
- [x] `npm run delivery:check && npm run delivery:bom` passes under Node `v25.9.0` (43 packages + BOM check); `node --test apps/harmony/tooling/host-business-bridge.test.cjs` (6/6), `node --test tools/native-format/format.test.mjs` (2/2), and `node --test packages/foundation-session/lite.test.ts` (8/8) pass, with `apps/harmony/tooling/host-business-bridge.test.cjs` registered in `tools/delivery/test-patterns.json`.
- [ ] `tools/with-node24.sh npm run -s delivery:check` and full `npm run delivery:test` pass under pinned Node `24.19.0` (requires installing persistent Node `24.19.0` runtime at `FOUNDATION_NODE24_HOME` or `~/.local/share/foundation/toolchains/node-v24.19.0`; `tools/with-node24.sh` currently exits 1 with `Persistent Node runtime missing`).
- [ ] `packages/foundation-network/network.test.ts` and `packages/foundation-observability/observability.test.ts` pass completely in a non-sandboxed environment permitting loopback TCP bind/connect (in current sandbox: `network.test.ts` fails 20/22 loopback HTTP tests with `connect EPERM 127.0.0.1`; `observability.test.ts` passes 36/37 with 1 loopback offline-recovery test returning `'retained'` instead of `'acked'`).

### B. Native Build & Out-of-Repo Consumer Gates (Non-Simulated)

- [ ] Android AAR / App (`JVM 17`, Gradle build including `FoundationDebugModule.kt`, `FoundationNativeModuleLocks.kt`, and Session Lite Kotlin updates), iOS Core / Core+PL (`iOS 15.1` baseline, Xcode), and Harmony HAR (DevEco / ohpm) compile cleanly in workspace and out-of-repo consumers.
- [ ] `foundation.bom.json` maintains distinct verified trees: Android/iOS RN `0.84.0` + Re.Pack `5.4.2`, Harmony RN `0.84.1` / RNOH `0.84.4` + Metro `metro-js`.

### C. Device / Runtime Qualification Gates (Explicitly Separate from JS Mocks)

- [ ] **Android & iOS**: Real-device `fetch` + `createKyNetworkTransport` verified on RN `0.84.0` for `redirect: 'error'`, `credentials: 'omit'`, and in-flight abort timing; Re.Pack release OTA download → P-256 verify → Boot launch → health ACK / rollback verified; real OTLP collector HTTP ingestion verified.
- [ ] **HarmonyOS**: RNOH `0.84.4` `fetch` + `Session Lite` realm switch/cancellation + `toBusinessHost` verified on device/emulator; `HarmonyReleaseExecution` `metro-js` plan → native `prepare` → health ACK / retire verified; C32 crash/freeze & symbolication regression preserved.
- [ ] **Rollback readiness**: Re-enabling `createFetchTransport` requires at most a single transport swap in `NetworkClient` construction with zero wire or storage schema changes.
