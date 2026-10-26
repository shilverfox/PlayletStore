# @foundation/module-policy

Version `0.1.0-next.0`, ESM with declarations at the public root. Exact dependency: `@foundation/config@0.1.0-next.0`. Import `createModulePolicyGate` and its types from `@foundation/module-policy`; source paths, diagnostic callers, renderers and tests are not published.

This package implements **policy-only** admission. It does not mount React views, stop executed JavaScript, cancel a release ledger, unload Federation modules, or dispose native resources. The host must implement those boundaries. A trusted configuration client and its secure storage are prerequisites; passing an unsigned remote snapshot is outside this contract.

The factory accepts `scope`, compiled `declaration`, `source` (`ConfigClient.scopeKey/snapshot/subscribe`), host session `generation`, owner `signal`, and injected SHA256 `digest`. It recomputes the configuration scope key including all app/environment/channel/platform/runtime/audience fields and the normalized declaration hash. A mismatched binding rejects initialization. Generation never changes inside a gate: account/environment changes abort its owner and create a new gate.

```ts
const gate = await createModulePolicyGate({
  scope: expectedHostScope,
  declaration: compiledDeclaration,
  source: trustedClient,
  generation: sessionGeneration,
  signal: sessionScope.signal,
  digest: nativeDigest,
});
const permit = gate.begin(["demo_a"], {
  kind: "route",
  generation: sessionGeneration,
  signal: pageScope.signal,
});
const component = await gate.run(permit, (signal) =>
  loadVerifiedModule(signal),
);
const lease = gate.reserveMount(permit);
// Host schedules { component, lease }, and subscribes its render boundary.
// It renders the component only while gate.canRender(lease) is true.
// Host acknowledges actual mounting according to its chosen health boundary:
gate.confirmMounted(lease);
// On actual unmount: pageScope.dispose(); gate.release(lease).
```

The comments in this snippet describe host work, not work performed by this package. `work` must return a result to the guarded host boundary. If it directly calls React setters, executes remote effects or starts unowned native work, the gate cannot undo those side effects. Use the permit for every asynchronous load/bind step, not only the last fetch. Once remote script evaluation begins, cancelling its logical result cannot unexecute that script; the host must retain the fresh-realm/reload rule.

| API                                           | Contract                                                                                                                                                                                                        |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `begin(moduleIds, {kind,generation,signal?})` | Entire nonempty compiled module group admitted or rejected. Kinds: route/release/debug/static. No filtering a signed combo. Unknown/duplicate IDs reject.                                                       |
| `checkpoint(permit)` / `run(permit, work)`    | Recheck current scope, policy, lifetime before dispatch/after await. One work operation per permit. Late physical completion cannot resurrect an invalid permit.                                                |
| `reserveMount(permit)`                        | Consume permit once, produce identity-bound opaque lease. Reservation still has the original entry deadline and cancellation. It is not a mounted component.                                                    |
| `canRender(lease)`                            | Guard actual host render. Reserved kill/expiry/storage-error → false permanently. Running kill → true with restart-required, matching new-entry-and-next-restart semantics. Account/owner cancellation → false. |
| `confirmMounted(lease)`                       | Host acknowledgement only. Requires still-valid reservation. The host chooses and documents its actual mounting/health boundary; do not call this when merely enqueueing state.                                 |
| `leaseSnapshot(lease)`                        | Phase, reason, modules, generation and admitted/current revisions. Running restart-required stays latched even after restoration.                                                                               |
| `cancel(permit)` / `release(lease)`           | Terminal cleanup. Release removes lease from the map; later calls with that handle reject. Invalidated reservations must also be released.                                                                      |
| `snapshot()` / `subscribe()`                  | Immutable cached snapshot, stable identity when unchanged, unsubscribe function. Epoch changes on policy/admission/work state changes.                                                                          |
| `dispose()`                                   | Stops timers/subscription, revokes permits/leases and aborts cooperative work. Physical late IO retains its concurrency slot until actual settlement; it never opens admission again.                           |

Valid fresh/cached configuration allows non-killed modules; a rejected candidate may retain a still-valid previous signed kill policy. Defaults, expired, storage-error and invalid source snapshots close all compiled business modules. A source binding mismatch or revision regression revokes even running leases. Compiled protected recovery remains admissible through unavailable policy, but a disposed/wrong-session gate does not grant new entry. **The host's built-in recovery page must remain reachable without creating this gate or depending on remote execution.**

Policy subscription and an independent expiry timer invalidate pending work; synchronous checks cover suspended timers. Running policy kill/expiry/storage-error only latch restart-required and deny new entry. The host separately implements a safe reload or stop/unmount/resource disposal workflow if its product chooses one. Offline clients cannot see a newly published kill until a trusted update is obtained; expiry closes further business entry.

Limits are explicit: initialization 10s, total entry/loading/reservation 15s (each configurable 1–60s); max pending 32, lease handles 32 (including revoked unreleased handles), physical work 32 (each configurable 1–128). A timed-out physical provider that ignores abort continues to occupy its work slot, so repeated retries cannot grow unlimited physical work. A gate never stores components or work return values. It stores bounded handle metadata. The trusted host clock and first-party JS boundary are inherited from the config client; this is not an adversarial JS sandbox.

Host React adapter suggestion: preload under a permit and render an already-resolved component using the leased boundary; subscribe with `useSyncExternalStore(gate.subscribe, gate.snapshot)` and release in cleanup. Immutable snapshots and stable callback identity follow [React's official external-store contract](https://react.dev/reference/react/useSyncExternalStore) (verified 2026-10-14). Actual concurrent React commit/effect behavior and resources must still be tested in the host; these Node tests do not prove mount prevention.

Verification (Node 24.19.0):

```sh
apps/mobile/node_modules/.bin/tsc -p packages/foundation-module-policy/tsconfig.json
apps/mobile/node_modules/.bin/tsc -p packages/foundation-module-policy/tsconfig.tests.json
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node --test packages/foundation-module-policy/gate.test.ts
apps/mobile/node_modules/.bin/prettier --check packages/foundation-module-policy
```

16 host tests passed. One uses the actual P256-verifying ConfigClient with synthetic HMAC/memory store adapters; the others deliberately drive races with a controlled policy source. None claims native secure-storage, React mount, device reload or whole C29 completion. The root verifier's explicit suite list has not been changed; root decides when to include this new package.
