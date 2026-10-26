# Harmony production boundary

`product=production`, `module=entry@production`, `buildMode=release` is the production candidate. Existing `default` remains the internal acceptance route. The production candidate passed an unsigned dual-ABI release HAP build with the installed SDK. Device and signed-release gates remain separate. Root coordinates native builds to avoid shared cache conflicts.

The main source set contains the common Boot/release, network, storage, permissions, lifecycle and Connectivity integration. Router paths in the internal target explicitly reference its source root; the production presentation page remains in the common main source root because hvigor resolves Stage pages relative to main/ets. The internal source root contains scanner UI, camera/ZXing backend, ModulesAbility, local bundle loader and diagnostic font registration. Production has a dedicated page, manifest and resource root. Its formal bundle belongs at `entry/src/production/resources/rawfile/release/base.bundle.js`, built from `apps/harmony/index.production.js`; the native app key is `FoundationHarmony`.

The public SDK hooks `OhosAppContext.setDependenciesOpt` and `OhosHapContext.setModuleJsonOpt` select a production dependency whitelist and the independent manifest in the configuration model. They do not rewrite the checked-in OH manifest or dependency manifest. OHPM's shared download cache may contain internal packages; that is not permission to include them in the production compilation graph or HAP. The archived dependency model excludes ZXing; the actual production HAP excludes its scanner implementation and old app rawfiles. A normal ohpm install must precede a switch back to default: hvigor rebuilds generated dependency links when applying the production whitelist.

Production rejects debug mode, internal flags and modified compile switches. Release mode supplies the generated `BuildProfile.DEBUG=false`, while the checked-in `InternalBuild.ets` must remain false. The public Debug and BundleRuntime names stay registered, with explicit unavailable adapters; internal factories can be installed only through the internal source set and require both debug and internal flags. Existing Files cleanup and formal release contracts remain present.

Do not put old diagnostic bundle, module bundles or fonts into the production resource directory. The target's explicit resource directories replace the default resource root; that behavior was checked in the actual HAP. Its only rawfiles are release/base.bundle.js and the upstream RNOH rnoh.profdata PGO resource. Keep the prior default workflow and source evidence, and verify both targets after changes to the shared package provider.


## Reproduce the production build

Install Node 24 and the locked project's DevEco Studio / API24 SDK first. SDK licensing is handled by the installer. From the repository root:

```sh
npm ci --prefix apps/harmony
./apps/harmony/build-production.sh
```

Use a Node 24 executable on `PATH`. If several Node versions are installed, select it explicitly:

```sh
FOUNDATION_NODE_BINARY=/absolute/path/to/node24/bin/node ./apps/harmony/build-production.sh
```

A nonstandard DevEco installation can set `DEVECO_CONTENTS=/absolute/path/to/DevEco-Studio.app/Contents`. The script does not accept product, module, entry or build-mode arguments. It refuses internal/debug/boot-fault overrides and validates the checked-in switches before generating files. It runs the fixed production Metro configuration, normal `ohpm install` with the existing shared cache, then `production / entry@production / release` hvigor.

Each run prints a new `artifacts/harmony-production/<UTC-time>-<PID>/` directory containing logs, the unsigned HAP, the source map and SHA256 receipts. The generated, Git-ignored bundle remains at `entry/src/production/resources/rawfile/release/base.bundle.js` for incremental builds. It is build output and must not be committed. The script neither signs nor installs the HAP, starts a device, changes global environment settings, downloads SDK images nor accepts licenses. Run default and production builds sequentially because they share generated dependency links and native caches.


## Transport admission

`FoundationNetwork.request`, `download` and `upload` use the production build flag to require HTTPS. Plain HTTP is rejected with `E_INVALID_REQUEST` even for loopback hosts, before a task or upload snapshot is created. The default target retains its prior HTTP/HTTPS URL admission; its existing native upload restrictions remain in effect. Image loading retains its stricter existing HTTPS policy and debug-plus-internal loopback exception, which production cannot enable. This change does not alter ownership, cancellation, byte limits, redirect suppression, signatures or persistent formats.
