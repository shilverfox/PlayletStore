# Federation build

<!-- foundation-coordinate:start -->

Current package: `@foundation/federation-build@0.1.0-next.3`.

<!-- foundation-coordinate:end -->

Reusable Android/iOS Re.Pack configuration, exact Core sharing, and the existing remote-unavailable runtime plugin. This package contains build code; it does not contain a native host, module registry, release authorization, signing credentials, or a deployment service.

## Install and configure

Install the package and Core as real project dependencies. A pure Node consumer can use ordinary npm installation, keep the generated lockfile, and run `npm ci` without installing the mobile build toolchain:

```sh
npm install --save-exact @foundation/core@0.1.0-next.0 @foundation/federation-build@0.1.0-next.3
npm ci
```

To **call the configuration factory and compile mobile bundles**, explicitly install the tested tools in that consumer project:

```sh
npm install --save-dev --save-exact @callstack/repack@5.4.2 @rspack/core@2.2.6 @module-federation/enhanced@2.9.1 @module-federation/rspack@2.9.1 @swc/helpers@0.5.23
```

The mobile host uses React `19.2.3` and React Native `0.84.0`. These remain optional npm runtime peers because the fallback component uses their real runtime APIs. The four build tools are declared separately in `package.json` under `foundationBuildPeers`, **not npm peer dependencies**: npm's peer solver must not attempt to install a mobile toolchain into an SDK-only consumer. The factory reads that exact-version matrix and rejects absent or different build versions in both `context` and the actual Re.Pack → enhanced → Module Federation/Rspack → Rspack nested loading chain. It never falls back to another repository's tools. SWC helper `0.5.23` satisfies the tested Rspack peer range and must be an actual installed consumer dependency for emitted helper imports.

Importing a pure policy does not compile a mobile app. Optional runtime peers do not make fallback rendering work without React/RN. Installation/CI uses normal npm lockfiles; no `force`, `legacy-peer-deps`, omitted-dev profile, or disabled-lock workaround is part of this contract.

```js
// rspack.config.mjs
import { createFederationConfig } from "@foundation/federation-build";
import path from "node:path";
import { fileURLToPath } from "node:url";
const context = path.dirname(fileURLToPath(import.meta.url));
export default ({ mode, platform }) =>
  createFederationConfig({
    context,
    mode,
    platform,
    role: "host",
    name: "example_host",
    entry: "./index.js",
    output: { path: path.join(context, "build", platform) },
    remotes: {
      example_remote: "example_remote@http://localhost:9100/mf-manifest.json",
    },
  });
```

A remote passes `role: 'remote'`, a distinct `name`, its own entry/output, and `exposes: { './App': './App.tsx' }`. Its default container filename is `${name}.container.bundle`; `filename` can override it. `output.path`, when supplied, must be absolute. `output.uniqueName` defaults to `name` and cannot conflict with it. A host may pass an empty output object when the normal Re.Pack CLI supplies the bundle output location. The caller controls paths, entries, exposed exports, remote URLs and platform; no private module catalog or environment-variable convention is built in.

Host extra chunks are local native assets; remote configurations retain Re.Pack defaults. Pair this with an early main-only host resolver before lazy imports. Existing consumers must migrate generated entries/build-input wiring and rebuild the native host. Static bundle validation does not establish native/module execution.

The factory returns a synchronous plain Rspack configuration. It adds Re.Pack resolution options, the Babel/SWC rule, asset rules (`inline` for remotes), RepackPlugin and ModuleFederationPluginV2. `resolve` extends the resolver configuration. Plugin order is `beforePlugins` → RepackPlugin → `plugins` → ModuleFederationPluginV2, allowing a host to retain its DefinePlugin and ReanimatedPlugin adapters.

## Shared and runtime contracts

The pure root, `./shared`, and `./config` exports load only Node builtins and local package code on import. Calling `createFederationShared({ context, remote })` validates the actual public Core package resolved from that context. Core is pinned to `0.1.0-next.0`: host singleton/strict/eager provider; remote singleton/strict consumer with `import: false` and no local Core fallback. Existing React/RN shared requirements and role-based eagerness are retained. These version checks are not integrity, native ABI or device attestation.

Hosts default to the public `@foundation/federation-build/runtime-plugin` implementation; remotes default to no additional runtime plugin. `runtimePlugins` explicitly replaces that list. The runtime plugin handles only `errorLoadRemote` at `onLoad`, returning the existing alert component (or a build-time wrapper). It lazily requires React and React Native when rendered. It does not authorize incompatible manifests or declare a module healthy. Applications must still validate any required remote identity and implement their own product fallback/health policy. Actual Module Federation failures can resolve to a fallback or nullish value rather than reject a Promise.

Exports: root, `./shared`, `./config`, `./runtime-plugin`, and `./package.json`. Each executable subpath has its own NodeNext declaration entry. Runtime implementation files are `index.mjs`, `shared.mjs`, `config.mjs`, and `runtime-plugin.cjs`.

## Verification scope

The package tests cover the pure policy, explicit configuration validation and existing fallback semantics. A separate mobile-toolchain test checks actual installed Re.Pack factory construction. Installed NodeNext declarations are checked without source aliases. Native hosts, device runtime, release admission, signed module delivery and production failure recovery require their own integration verification.

## Portable native build identity

The `@foundation/federation-build/runtime-identity` entry and
`foundation-runtime-identity` binary work from an external application's installed
packages. Native Gradle/Xcode hooks must first emit their **actual selected**
build settings and generate native/codegen inputs, then run:

```sh
foundation-runtime-identity --platform android --profile production \
  --project-root /absolute/app --settings /absolute/build/native-settings.json \
  --output /absolute/build/assets/native-runtime-compatibility.json \
  --report-dir /absolute/buildlogs/runtime-inputs
```

Settings use schema version 1 and reject unknown fields. Supply `appName`,
`applicationId`, `bundler` (`metro` or `federation`), `configuration`, `debuggable`,
`internalHost`, `hermesEnabled=true`, `newArchitectureEnabled`, `architectures`,
`candidateEnabled`, `candidateSigningPolicyHash`, `sourceInputs` and
`generatedInputs`. Android additionally requires actual `buildType`, `variant`,
`minSdk`, `targetSdk`, `compileSdk`, `ndkVersion`; iOS requires `sdkVersion`,
`platformName` (`iphoneos` or `iphonesimulator`) and `deploymentTarget`.
Optional known fields are `versionCode` and `versionName`. Input arrays contain
application-relative files/directories; each inventory needs real native source
files, including the actual iOS `.pbxproj` and `.entitlements` inputs selected by the native build hooks. Production requires `debuggable=false` and `internalHost=false`.

The producer binds installed React/RN, RN's Hermes configuration, public SDK
manifests/dist/native files, JS locks, selected native sources and generated
inputs. iOS also requires identical `Podfile.lock`/`Pods/Manifest.lock` selecting
Hermes. It rejects symlinks, missing/empty inputs, unknown settings and including
the descriptor or report directory in its inputs. Use ordinary installed package
directories; workspace/pnpm symlink stores require a materialized consumer.
Sources/installations must stay frozen while producing and consuming the result.

Only the eight-field descriptor enters the binary; the detailed SHA inventory is
written once per identity under `report-dir`. Build output may be atomically
replaced for incremental builds; prior report bytes cannot be overwritten.
`runtimeScope=build-inputs` and `deviceGate=false` describe the evidence: this does
not attest a linked ABI, final signature, Federation initialization or device run.

`candidateSigningPolicyHash(policy)` shares the exact seven-field iOS policy
validation/canonical SHA with the final iOS signing gate. Android accepts exactly
`formatVersion=1`, `protocolVersion=1`, `platform=android-device|android-debug-emulator`,
`appId`, and lowercase `signingCertificateSha256`. This validates and hashes a
reviewed policy; it never creates a trusted historical baseline or proves a final
APK/App signature. Compile the reviewed hash before signing, then separately
verify the actual signed artifact and pinned history.
