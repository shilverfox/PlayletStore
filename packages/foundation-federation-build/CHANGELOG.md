# Changelog

## 0.1.0-next.3

- Include actual `.pbxproj` and `.entitlements` native source inputs emitted by the public iOS generator in the runtime build-input inventory. Preserve strict materialized paths, nonempty source validation and build-inputs/deviceGate=false scope; this is not ABI or device qualification.

## 0.1.0-next.2

- Configure Re.Pack extra chunks as local for host role only; retain remote defaults, public factory signatures, sharing and controlled-module routing. Pair with NativeConsumer `.15` for early main-only resolver registration.
- Existing consumers must migrate generated entries/build-input wiring and rebuild their native host. Actual production JS bundle validation is separate from device/module execution qualification.

## 0.1.0-next.0

- Add the portable runtime-identity entry and CLI, binding installed SDK/RN/Hermes, locks and actual native/codegen inputs with immutable detailed reports.
- Share exact Candidate signing-policy validation/hash with the final iOS signing gate; policy hashes remain build bindings, without final signature or device attestation.

- Extract the complete pinned Core sharing policy and existing module-unavailable runtime plugin into public exports.
- Add a synchronous consumer-context configuration factory with explicit host/remote inputs and version-checked contextual build dependencies.
- Keep build tools in the authoritative `foundationBuildPeers` matrix instead of npm peers, avoiding SDK-only npm peer-solver toolchain installation; preserve React/RN optional runtime peers.
- Document normal lockfile/`npm ci` consumption and the explicit SWC helper `0.5.23` mobile build requirement.
- Supply independent NodeNext declarations for every public executable entry.
