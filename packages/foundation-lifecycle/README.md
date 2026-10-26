# @foundation/lifecycle

Version `0.1.0-next.0`. Public ESM and TypeScript lifecycle observation and scoped
resource cleanup. Uses exact `@foundation/core@0.1.0-next.0`; a native binding and
event source are supplied by the application. The optional native peer is
`@foundation/native-lifecycle@0.1.0-next.0`.

```ts
import { LifecycleCoordinator } from "@foundation/lifecycle";
const lifecycle = new LifecycleCoordinator(nativeBinding, nativeEvents);
await lifecycle.start();
const page = lifecycle.createScope(
  { moduleId: "feed", sessionId: "s" },
  "home",
);
page.register(stopPreview, { background: true, hidden: true });
page.setVisible(false);
page.dispose();
lifecycle.dispose();
```

`nativeBinding.getSnapshot({protocolVersion: 1})` and
`nativeEvents.addListener('FoundationLifecycle', listener)` are the complete ports;
the latter returns `{remove()}`. In RN use the registered native module and its
NativeEventEmitter. Installing the JS package alone does not register a bridge.

- `start()` subscribes before reading the snapshot and is idempotent. Startup
  buffers at most 256 native events; process/realm changes and non-increasing
  sequence numbers are ignored. Malformed events terminate observation.
- Event acceptance, observation and resource policy cleanup run in arrival order,
  including callbacks reentered during delivery. The pending queue and one
  synchronous reentrant drain are bounded at 256; overflow terminates with
  `buffer-overflow`. Ordinary separate asynchronous events do not share a budget.
- `subscribe()` immediately replays current state or the terminal observation and
  returns an idempotent unsubscribe. Closure establishes terminal state before
  native teardown or resource callbacks, so cleanup-time subscriptions cannot
  replay stale state. Observer failures do not interrupt sibling cleanup.
- Resource release is opt-in for `background`, `lowMemory`, and page `hidden`.
  Page visibility is separate from app visibility. Registration while an applicable
  policy is already active releases immediately. Disposal and release are
  idempotent; scope identity is `[moduleId, sessionId, pageId]`.
- `current` retains the last accepted snapshot for diagnostics after termination;
  it does not mean the coordinator is still live. New scopes are rejected then.

States have schemaVersion, processId, realmId, sequence, appState, event and
millisecond timestamp. App states are foreground/inactive/background; events add
snapshot/lowMemory/reload. Android emits reload during invalidation; iOS/Harmony
retain their existing destroy behavior without promising that event. The native
libraries do not fabricate unsupported system signals.

Lifecycle observations do not authorize privileged work. Native Session, window
and page admission still governs the corresponding capability. Harmony's native
HostLifecycle is shared by the bridge and native host admission, with one owner
registry; it is independent from JS resource scopes.
