# NativeBoot Harmony Session gate candidate

This directory contains an **unpublished candidate patch** for a future `@foundation/native-boot@0.1.0-next.1`. It does not modify or replace the sealed `.0` package, its API baseline, main Harmony host or public ledger. The NativeSession package root remains owned by its package maintainer.

Apply from a physical extracted NativeBoot `.0` npm package root:

```sh
patch -p1 < /absolute/path/native-boot-next1-session-gate.patch
```

The patch changes only `harmony/src/main/ets/FoundationBoot.ets` and the candidate OH manifest version. Exact frozen archive/member hashes and applied source UTF8 are recorded under `artifacts/foundation-v2/native-session-productization/boot-harmony-gate-r1/`. No npm publish, source `.0` overwrite or formal `.1` release is implied.

## Native contract

```ts
BootCoordinator.withSessionGate<T>(
  bootId: string,
  nativeCallback: () => Promise<T>,
): Promise<T>
```

It uses the original canonical Boot transaction queue and the **same `ledger.lock`**. The original ledger is authenticated and validated before `assertBoot` verifies the exact boot ID and rejects `hostFailures >= 3`. The native callback runs inside that read-only transaction. Its entire promise is awaited before validation, unlock, fd close and queue continuation. Successful callback values, including `undefined`, are returned; callback exceptions propagate. The gate does not rewrite the Boot ledger, mint a new key/domain, or expose a JS bridge method. The existing 11 method metadata entries and BootPolicy/data format are unchanged.

The private transaction now accepts `void | Promise<void>` and always awaits its work. That introduces an extra microtask suspension for old synchronous work while retaining the same lock/queue. Existing regression coverage is rerun against the actual candidate ETS to check this control-flow change. Failed work still executes the original `finally` cleanup and failure-neutral queue continuation.

### Trusted callback requirements

The callback must not invoke **any Boot API**, directly or through another adapter. Acquire downstream Session/provider locks only in the documented Boot → Session → provider order. It must await all work requiring protection before returning, must not detach a background mutation, and must not release a Session lock while its transaction still runs. The Boot gate has no consumer timeout that releases a still-running callback early.

There is deliberately no global `callbackActive` boolean. It would misclassify normal concurrent callers as reentry and change old queue behavior. Arbitrary async callback reentry is **not detected** by this API; violating the native contract can deadlock the queue. Call-site review and tests are required when NativeSession is implemented. This is not a generic untrusted-code lock sandbox.

Android's existing native Boot gate checks its recovery threshold. iOS's current `withSessionGate` checks `BootCurrent` without the same explicit threshold check. This candidate follows existing Harmony `assertBoot`; it does not claim all three platform gates are behaviorally identical.

## Source ports and regression

```sh
FOUNDATION_BOOT_CANDIDATE_DIR=/absolute/candidate/harmony \
  /absolute/node24 --test /absolute/gate.test.cjs
```

The six tests evaluate the actual candidate ETS with real host temporary files and explicitly modeled OHOS locks/HUKS. They cover full asynchronous lock lifetime, generic results, no ledger writes, concurrent Boot/gate queuing, synchronous/async rejection, queue recovery, uninitialized/stale/blocked admission, malformed authenticated state/missing keys and a consumer timeout that cannot release the gate.

`candidate-preload.cjs` redirects only the exact workspace Boot ETS read to an explicitly supplied candidate for the existing six-suite regression command. This is a controlled source-test technique; it is neither a physical npm consumer nor an OS lock/HUKS proof. Other original test inputs remain unchanged. Missing candidate configuration fails rather than falling back to workspace source.

Official standalone HAR compilation uses the extracted candidate source, explicit fixed NativeSecurity `.3`, NativeFiles `.0` and RNOH `.84.4` HAR inputs with normal OHPM overrides and shared DevEco caches. No Session bridge/store, cross-process OS lock acceptance, real HUKS test or device operation is included in this candidate step. Those remain required before a complete NativeSession service can claim readiness.
