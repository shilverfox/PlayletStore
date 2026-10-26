# @foundation/boot

<!-- foundation-current-packages:start -->

```sh
npm install --save-exact @foundation/boot@0.1.0-next.1
```

The exact runtime dependency is `@foundation/release-contracts@0.1.0-next.0`.

For a mobile host, install the optional native peer explicitly:

```sh
npm install --save-exact @foundation/native-boot@0.1.0-next.1
```

<!-- foundation-current-packages:end -->

Use the team's registry or verified tarballs. The JS package has no React/React Native import and accepts an injected binding; installing it alone does not implement a native ledger, early native startup or recovery UI.

```ts
import { createNativeBoot, type NativeBootBinding } from '@foundation/boot';

export async function acknowledgeHost(binding: NativeBootBinding) {
  const boot = createNativeBoot(binding);
  const state = await boot.attach();
  if (state.recoveryRequired) throw Error('native-recovery-required');
  // Initialize required host services before this acknowledgement.
  return boot.markHostReady();
}
```

A mobile integration obtains the real `FoundationBoot` native module and supplies it here. Configure trusted native policy and run early native startup before the first RN realm as described by the NativeBoot library. This SDK cannot repair missing policy, clear keys/records, mint a replacement identity or bypass recovery.

The complete binding retains four required methods: `getState`, `markHostReady`, `beginRelease`, `markRelease`. Its seven optional methods are `beginReleaseScoped`, `cancelRelease`, `getPolicyCancellation`, `ackPolicyCancellation`, `prepareReleaseHealth`, `getReleaseHealth`, `ackReleaseHealth`. Optional means explicit capability detection, never a fallback to a different operation.

`createNativeBoot` provides all eight entries: `attach`, `markHostReady`, `beginRelease`, `markRelease`, `beginReleaseScoped`, `cancelRelease`, `policyAuthority(scopeKey)` and `healthAuthority(scopeKey)`. The cancellation authority has `read`/`ack`; health has `prepare`/`read`/`ack`. Full release orchestration remains the caller's responsibility.

Attach pins the native boot identity. Exact validated snapshots and stale-boot fences remain in place. Native failures are sanitized to `BootError` with `native-unavailable`; there is no JS storage/count fallback. Missing capability groups fail closed. Health preparation re-reads an exact current-boot proof, and health acknowledgement re-reads exact durable acknowledged fields. A native Promise resolving is not by itself a journal acknowledgement. Old-boot proofs may support accounting recovery; they cannot impersonate readiness from the current boot.

`BootError` behavior is preserved. Shared health validation can also throw the public `ReleaseError` from `@foundation/release-contracts`; the existing distinction between direct validation errors and sanitized native-read errors is retained. Do not treat every rejected operation as the same error category.

This package does not include canonical manifest logic, Node adapters, native source, Session authority, release installers, signing keys or a module release service. JS tests using explicit native ports are separate from actual native bridge/keystore/OS upgrade acceptance.
