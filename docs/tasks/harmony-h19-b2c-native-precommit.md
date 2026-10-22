# H19 B2c: native Plan-bound render precommit (private candidate)

This slice connects the existing native Runtime, concrete Realm record/HostLease,
per-RNInstance channel and actual C++ render handler. It is not a second planner
or a JS-authored permit. Production formal execution and observation-fixture
switches remain false. Boot health and failed-outbox behavior are unchanged.

## Binding and one-shot flow

`FoundationReleaseRuntime` retains its TU-private `NativeExecutionPlan`. After
existing signed combo/artifact verification it hashes the exact canonical verified
combo with `FoundationSecurity.sha256`. A native UUID plus strictly increasing,
non-wrapping process Plan epoch identifies this attempt. The descriptor also binds
scope, Boot ID, Realm ID, ticket/release IDs, sealed local selection generation and
revision, and the two compiled ordered modules. Lease copies cannot mutate it.
The signature frame is unchanged: selection generation/channel are not newly
claimed to be P256-authorized fields.

`HarmonyReleaseRealm.reserveNativeRender` captures the concrete record and
HostLease in a private closure. Only that closure can obtain a fresh current
policy/floor/Boot read and echo the descriptor; no TurboModule producer method or
JS event was added. The C++ handler retains one immutable `PlanIdentity` incarnation
in its current authority. The core compares both pointer and shared ownership
identity at its final admission sample, alongside concrete RNInstance, surface,
owner epoch, policy and native clock.

Two actual native root draw callbacks create pending evidence, not `drawn`. The
actual handler mints a native 32-byte random nonce and requests `precommit` on its
own per-instance ArkTS channel. ArkTS rechecks the original record/HostLease,
Plan, policy and Boot after the awaited reads, then sends one `commit`. C++ on
MAIN checks the full descriptor, owner, policy, claim, surface, native issue time,
strictly less than 5-second nonce age and original expiry. Echo renewal never
extends that original render deadline. It calls the actual core checkpoint over
the native object tree, then samples native clock/owner/Plan/pending state again.
It invalidates the nonce and pending evidence **before** delivering `drawn`.
Revoke similarly invalidates before cancelling registrations and async drain.
Expiry, replay, changed Plan, late reply and cancellation cannot reopen the attempt.
Runtime resource use also rejects an observed terminal render failure permanently.

The existing RNOH source supplies a concrete instance ID only for routing. Its
native handler additionally binds the actual weak RNInstance object and refuses
replacement after that object dies. ArkTS→C++ is inline on MAIN, otherwise
queued to MAIN with a weak RNInstance. C++→ArkTS uses that instance's ArkTSChannel
and cppEventEmitter; this custom event has no broadcast-to-JS branch. Pinned local
source excerpts and hashes are recorded in `evidence/channel-source-proof.json`.

## Exact trust and remaining gates

This is first-party native execution trust. Neither the descriptor, random nonce
nor mode string isolates arbitrary malicious native code. The descriptor is not
an independently signed execution ticket. MAIN tree/authority leaf reads must not
pump events; the core resamples authority and clock after all reentrant graph
queries. Final render consumption does not authorize a future Boot commit and
cannot prevent revocation immediately after that consumption. A later Boot/health
consumer still needs its own native fresh precommit. Native draw is not pixels,
GPU presentation, descendant business readiness or health.

`HARMONY_RELEASE_EXECUTION_READY`, C++ formal authority and observation fixture,
and all three existing release/config raw enabled flags stay false. Package TM
methodMap, CMake production macros and Boot files are byte-identical to baseline.
The host-only friend seam enables the actual formal handler branch only under
`FOUNDATION_RELEASE_RNOH_HOST_PORTS`; existing OHOS compile-time rejection of that
macro remains, and no production CMake input defines it. No SDK/HAP or device run
is claimed by this slice.

## Reproducible host checks

From a selected candidate source tree, with Node 24:

```
node --test apps/harmony/tooling/release-native-plan.test.cjs apps/harmony/tooling/release-signed-content.test.cjs apps/harmony/tooling/release-control.test.cjs
sh apps/harmony/tooling/test-release-render-host.sh /ABSENT/ABSOLUTE/owned-output
```

The Node tests transpile the actual Runtime/Realm bodies; the binding tests replace
only bottom native channel, OS, lifecycle, crypto and clock ports. Test descriptor
values are synthetic and do not establish production authority. The C++ runner
compiles the actual core and actual RNOH handler body with bottom RNOH/ArkUI ports,
including the existing cleanup-unknown/inflight/MAIN drain cases. No mirrored
handler is substituted. New cases exercise one-shot pending→fresh commit, every
Plan identity field, policy/TTL drift, replay/cancel/late reply, real tree-query
expiry, same-nativeID object replacement and expired concrete RNInstance.

Candidate evidence records Node 162/162 plus selected legacy no-HTTP 24/24, core
56/56, actual handler 29/29, strict
host TypeScript over actual Plan/Runtime/Realm bodies, and ASan+UBSan 56+29. The
first Darwin `detect_leaks=1` attempt exits 134 because LeakSanitizer is unsupported;
its logs remain. `detect_leaks=0` enables the supported address/undefined checks.
Strict host types and host ports do not substitute for actual ArkTS/SDK ABI or
device validation. Initial test development logs are retained, including a graph
TTL test subsequently strengthened to prove the real final graph query occurred.

## Integration boundary

Baseline is CI42 code1129/digest
`33d27844a8a4a098a97f13a9bc34ad6ef82c48518c2f0cc946e16ea6ca3a6d98`
plus its accepted B2b doc (1130 source payload files). Seven existing code/test
files and this new doc form eight selective authors; the remaining 1123 baseline
files stay exact. Root's later StoreJournal16/PBX integration is a separate valid
baseline change and must not be overwritten by this whole-tree archive. Root
must selectively integrate, independently verify, and authorize actual SDK/owned
Harmony execution later. Keep all formal switches false until the remaining
Boot/health/outbox and end-to-end native authority gates are complete.

Root integration (2026-10-21): exact8 authors merged;1128 old CI43 inputs unchanged. Root ran actual handler34 cases including5 new composite boundaries, final three C++ input hashes match frozen authors. CI44 passed1135 inputs/Node1353pass750skip0fail plus React/types/lint. [Integration](../../artifacts/p1-harmony-b2c-integration-root-r1/integration.json), [Root34](../../artifacts/p1-harmony-b2c-independent-root-r2/validation.json), [CI44](../../artifacts/p1-batch15b-root-local-ci-r44-validation.json). SDK preparation is separate; formal gates remain false and Boot/business health/outbox are still incomplete.


## 当前SDK结构验收补充（2026-10-21）

本切片已进入新的单次官方SDK并产出双ABI HAP，完整源码→对象→链接→stripped→HAP及ABC证据由独审和Root接受。当前Root全部172项鸿蒙输入一致；正式开关仍关闭，未新增正式Plan/Boot/业务健康/outbox端上通过。详见 [当前SDK验证](harmony-h19-b2bc-current-sdk-root-validation.md)。
