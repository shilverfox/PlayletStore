# @foundation/native-debug

Version `0.1.0-next.0`. This is a **JavaScript adapter** for a consuming application's native Debug bridge, not an Android/iOS/Harmony native library.

```ts
import { createNativeDebug, NativeDebugError } from '@foundation/native-debug';
```

The host supplies the actual `NativeDebugBinding` and Core module scope. The adapter keeps requests scoped to the current owner and rejects unavailable or disposed native capabilities. Native permission, scan UI, manifest configuration, admission policy and production exclusions belong to that host. Installing this npm package does not install or enable a scanner or create native support.

Exact runtime dependency: `@foundation/core@0.1.0-next.0`. The artifact contains only `dist/index.js`, its declaration and documentation. The repository's native harnesses, synthetic fixtures, test runners and diagnostic tools are excluded. No platform acceptance is implied by this implementation-only publication.
