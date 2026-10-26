# @foundation/observability

Version `0.1.0-next.0`. Bounded diagnostics with durable batch acknowledgement and native storage ports; ESM and public declarations.

```ts
import { Observability, DiagnosticError, redact } from '@foundation/observability';
import { NativeDiagnosticsStorage, createNativeObservability } from '@foundation/observability/native-storage';
```

The host injects its application/build/runtime context, actual storage, sink, ID generator and optional Core owner. Free-form strings are redacted. Event, storage and batch limits remain enforced. The sink must return the exact acknowledgement before the durable batch is removed; installing the SDK does not deploy a telemetry service. Native file bindings must enforce their own installation paths and permissions.

Exact dependency: `@foundation/core@0.1.0-next.0`. Public exports are the root and `./native-storage`; internal source paths are unsupported. Only the two emitted product modules, declarations and documentation ship. Fixtures, tests and diagnostic infrastructure do not. Compilation does not establish platform storage or service delivery acceptance.
