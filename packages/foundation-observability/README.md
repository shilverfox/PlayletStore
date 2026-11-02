# @foundation/observability

Version `0.1.0-next.1`. Bounded diagnostics with durable batch acknowledgement and native storage ports; ESM and public declarations.

```ts
import { Observability, DiagnosticError, redact } from '@foundation/observability';
import { NativeDiagnosticsStorage, createNativeObservability } from '@foundation/observability/native-storage';
```

The host injects its application/build/runtime context, actual storage, sink, ID generator and optional Core owner. Free-form strings are redacted. Event, storage and batch limits remain enforced. The sink must return the exact acknowledgement before the durable batch is removed; installing the SDK does not deploy a telemetry service. Native file bindings must enforce their own installation paths and permissions.

Exact dependency: `@foundation/core@0.1.0-next.0`. Public exports are the root, `./native-storage`, `./diagnostics`, `./js-errors` and `./native-diagnostics`; internal source paths are unsupported. Only the five emitted product modules, declarations and documentation ship. Fixtures, tests and diagnostic infrastructure do not. Compilation does not establish platform storage or service delivery acceptance.

Native capture is explicitly enabled in trusted host initialization, using the separate native observability package. Importing this JS package enables no collector. Pass the real `NativeModules.FoundationNativeDiagnostics` or RNOH TurboModule binding and authenticated telemetry `Sink`:

```ts
import { createNativeDiagnosticsTransport } from '@foundation/observability/native-diagnostics';
const native = createNativeDiagnosticsTransport({ enabled: consentGranted, binding, sink });
const availability = await native.getStatus();
if (consentGranted) await native.drain(32);
// User data clearing: await native.clear(); teardown: native.dispose().
```

The native outbox is the durable source until the service acknowledges the exact stable report ID. Lost HTTP responses retry the same batch and entry IDs; the receiving service must deduplicate them. Reports carry the original application, host, runtime, release and build identity. They are sent directly rather than being reassigned to a current-build `Observability` instance. `operationTimeoutMs` defaults to 30 seconds (1–60,000 ms); a timeout retains native reports. An underlying producer that ignores abort prevents overlapping drains until it settles; explicit privacy clear remains available and its late response cannot acknowledge old reports. Missing OS capture time is represented by entry time zero. Unknown old-build association is rejected by the native collector. Capture support is exposed per source; an empty native stack has an explicit unavailability reason. Managed Java frames are retained separately. Native frames retain full build IDs and hexadecimal 64-bit offsets; message text, memory, registers, file paths and raw OS payloads are excluded. `clear()` aborts and drains this transport before clearing its native queue; an HTTP request already accepted remotely cannot be recalled.

For JS exceptions, `installJsErrorCapture` from `./js-errors` requires explicit opt-in, the actual RN `ErrorUtils`, an `Observability` client and a resolver. `createJsStackResolver` maps only exact trusted bundle URLs to immutable asset IDs and SHA-256 digests. Register URLs from the installed module inventory, not an exception. JSC and Hermes/V8 line-and-column frames are supported; Hermes bytecode-offset-only stacks need a host resolver. Columns are converted to zero-based source map positions. Unknown URLs are discarded. The wrapper preserves the previous handler, receiver, arguments, return value and thrown value; teardown never overwrites a later handler owner. Fatal persistence is best effort before the original fatal handler runs; use a native collector for process termination evidence. The self-hosted telemetry service supplies JS source-map and native Breakpad symbolication; upload symbols from the matching trusted build rather than from the device.
