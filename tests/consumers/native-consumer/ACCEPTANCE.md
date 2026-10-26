# Federation consumer acceptance tooling

`verify-federation.mjs` is repository acceptance tooling. It is deliberately absent
from `@foundation/native-consumer`'s publication whitelist. It requires Node 24 and
the normal mobile JavaScript toolchain downloads/cache; SDK-only CI need not run it.

```sh
node tests/consumers/native-consumer/verify-federation.mjs \
  --ledger /absolute/path/to/frozen-pack-ledger.json \
  --output /absolute/path/to/new-evidence-directory
```

The ledger is the frozen archive array produced by `tools/delivery/pack-packages.mjs`:
`name`, `version`, absolute `path`, `bytes`, SHA-512 `integrity` and `files` are
required. Its complete identities must match the current delivery catalog. The
checker verifies archive bytes before and after execution, installs the published
CLI in a temporary directory, and runs its installed bin for two distinct app IDs.
It uses normal npm installs with exact generated peers and the shared npm cache;
it never uses `--force`, `--legacy-peer-deps`, workspace links, candidate repacking,
or source aliases.

For each generated app it checks physical installed public members against the
frozen tarballs, records the actual Repack → enhanced → Federation/Rspack → Rspack
resolution chain and npm lock, and compiles Android/iOS host and remote JavaScript.
It uses the generated config and the same remote CLI arguments as the generated
wrapper, with an extra stats output. Compiler errors in output or stats reject
even if the CLI process returned zero. Nonempty bundles/maps and the actual physical
Core resource/loader identities are required: one Core implementation in each
host, zero in each `import:false` remote. Repack intentionally maps dependencies
to loader-transformed intermediate text. The checker replays the actual installed
loader against frozen public Core bytes and compares its output hash with the
map content; it does not claim that this intermediate text equals original ESM. It also runs the generated Connectivity
contract/type checks and strict installed NodeNext declarations for all public
Federation build entries without aliases or `skipLibCheck`.

A separate Node container adaptation uses the installed enhanced/Rspack plugin
and public Core sharing policy. Only Node target/CommonJS transport, minimal Core
entries, and test-only incompatible/missing-provider settings differ. It checks
constructor and error identity in both directions, active cancellation and
idempotent resource disposal. Both negatives require actual Federation Core
errors and a zero remote-body sentinel. These Node containers do not execute the
generated RN UI, Repack ScriptManager, native code, or Hermes; they do not prove
signed module admission, native ABI, graceful RN failure recovery, or OTA behavior.

Generated source inputs, installed locks/member hashes, compiler stats, bundles,
maps, actual Node container products, raw logs and the executing tool source are
archived. Temporary projects/dependencies are removed in `finally`. Existing
evidence output paths are rejected. Failed attempts remain separate directories.
The tool does not install or launch any native app, change device state, or delete
shared caches.

Portable tool-boundary tests (no Repack installation required):

```sh
node --test tests/consumers/native-consumer/verify-federation.test.mjs
```
