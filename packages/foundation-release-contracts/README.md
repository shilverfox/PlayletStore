# @foundation/release-contracts

<!-- foundation-current-packages:start -->

```sh
npm install --save-exact @foundation/release-contracts@0.1.0-next.0
```

<!-- foundation-current-packages:end -->

Install from the team's available registry or a verified tarball. This package contains portable release journal contracts. It imports no React, React Native, native bridge, filesystem, cryptography or private release runtime.

The root exports `LaunchTicket`, `PolicyCancellation`, `PolicyCancellationAuthority`, `HealthCommit`, `HealthCommitAuthority`, `validateHealthCommit` and `ReleaseError`. The `/validation` entry exports the same `ReleaseError` constructor and the existing `object` and `fail` helpers. Existing ReleaseRuntime source paths forward to these exact objects.

```ts
import { validateHealthCommit, type HealthCommit } from '@foundation/release-contracts';

export function inspect(proof: HealthCommit): HealthCommit {
  validateHealthCommit(proof);
  return proof;
}
```

`HealthCommitAuthority.prepare` retains the full existing `LaunchTicket` type. A health journal's `kind: 'healthy'` is separate from cancellation proof; matching scope, attempt, generation and originating boot remain required. Shape validation does not authorize execution, confirm a native durable write, verify a signature or replace the host's release admission policy.

Canonical serialization, artifact manifests, download/install/storage implementations, Node adapters and service tooling are deliberately outside this package. No native record format, key/AAD, journal status or error semantics change as part of this extraction.
