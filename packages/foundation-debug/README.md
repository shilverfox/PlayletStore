# @foundation/debug

Version `0.1.0-next.0`. ESM with declarations; install the exact version from your private npm registry.

- `@foundation/debug`: `parseDebugLink`, `createDebugLink`, `validateDebugSession` and their Session types.
- `@foundation/debug/controller`: `DebugSessionController`, native/host port interfaces and `DebugControllerError`.
- `@foundation/debug/errors`: the same `DebugControllerError` constructor.

```ts
import { parseDebugLink, validateDebugSession } from '@foundation/debug';
import { DebugSessionController } from '@foundation/debug/controller';
import { DebugControllerError } from '@foundation/debug/errors';
```

This package owns link/session validation and the scan-or-paste module controller. The host supplies trusted origins, its compiled debug admission, installed module runtime, native ownership hooks, real downloads/execution/cleanup and the reload boundary. A URL alone never enables Debug. Credentials and underlying transport errors are not exposed through controller state. Executed JavaScript requires the existing fresh-runtime/reload rules; logical cancellation does not unload it.

Runtime dependencies are exact `@foundation/core@0.1.0-next.0` and `@foundation/module-runtime@0.1.0-next.0`. Only product ESM/declarations and documentation are published. Native implementations, diagnostic scripts, fixtures and tests remain outside this artifact. Packaging and compilation are not device/runtime validation.
