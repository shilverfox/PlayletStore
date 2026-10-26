# iOS integration

Install `@foundation/native-lifecycle@0.1.0-next.0`, then run the consuming app's
normal CocoaPods installation. React Native CLI autolinking resolves
`FoundationNativeLifecycle.podspec`. The pod owns the sole `FoundationLifecycle`
implementation and depends on React-Core, Foundation and UIKit. Remove any older
host source-build entries rather than compiling a second module. No Swift bridge
header import or host adapter is required.

The podspec is intended for the installed npm package's local `:path` consumption.
Its reserved `example.invalid` homepage/source are explicit placeholders; a remote
CocoaPods distribution repository has not been configured.

The module requires main-queue setup and executes bridge methods on the main
queue. It retains the existing UIApplication process notifications for foreground,
inactive, background and low-memory events. A UIScene host must not synthesize a
second copy of those process notifications. The module does not own scene windows,
URL routing, permissions or background execution modes.

`FoundationLifecycle.getSnapshot({protocolVersion: 1})` retains the exact input
contract, including boolean rejection, and schemaVersion 1 output fields:
processId, realmId, sequence, appState, event and timestamp. A dispatch-once UUID
identifies the process; each module instance has its own realm UUID and sequence.
Snapshot reads do not increment the sequence. Repeated state notifications are
deduplicated, while lowMemory events preserve the existing sequence behavior.

Invalidation atomically closes synchronously before queued snapshots or
notifications can proceed. Token removal, observation cleanup and superclass
invalidation occur on the main queue, once. iOS does not emit an invalidation
`reload` event; that existing platform difference is preserved. Closed snapshots
reject `E_DISPOSED`; unsupported input rejects `E_UNSUPPORTED`, with unchanged
messages. Neither `startObserving` nor a captured late notification reopens it.

```sh
node --test packages/foundation-native-lifecycle/tests/ios-lifecycle.test.mjs
```

On macOS this compiles the actual Objective-C++ source with optimization and real
Foundation/NSNotification/dispatch, using explicit UIKit and RN ports. It checks
process/realm identity, protocol errors, sequence/dedup and off-main invalidation
before main-queue cleanup. It does not substitute for iOS process or UIScene
runtime evidence, nor does it claim real memory-pressure or physical-device tests.
