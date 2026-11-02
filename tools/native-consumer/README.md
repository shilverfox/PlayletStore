# Independent native consumer

<!-- foundation-current-packages:start -->

This static thin-shell generator creates independent native Connectivity consumers, an optional Foundation Boot/Session/HTTP base and an optional public Federation build profile. It never reads or copies `apps/mobile`, `apps/harmony`, foundation implementation source, installed dependencies, Pods, or build caches. It is separately versioned as `@foundation/native-consumer@0.1.0-next.33`, with the `foundation-native-consumer` executable and ESM `generate` / `parseArgs` exports. The existing application-copy generator is not used. The package includes static templates, including a mock contract test that is generated as `contract.test.mjs`; repository verification tools and generator tests are excluded from its publish allowlist.

Use Node 24. Install the exact generator version from your self-hosted registry (credentials belong in your npm configuration):

```sh
npm install --save-dev --save-exact @foundation/native-consumer@0.1.0-next.33 --registry https://packages.your-company.example/
npx --no-install foundation-native-consumer \
  --destination /absolute/outside-repository/ConsumerA \
  --name ConsumerA \
  --application-id org.example.consumera \
  --package 0.1.0-next.2 \
  --registry https://packages.your-company.example/
```

<!-- foundation-current-packages:end -->

The generator itself has no runtime npm dependencies. Its version is independent of the default profile's required `--package` Connectivity version. The opt-in Foundation base uses its own fixed public coordinates. For an unpublished local package use `npm pack --ignore-scripts ./tools/native-consumer`, install the resulting tarball outside this repository, and invoke its installed `node_modules/.bin/foundation-native-consumer` with the same arguments. Packing/installing locally does not publish a release.

From a checkout, the equivalent source invocation is:

```sh
node tools/native-consumer/generate.mjs \
  --destination /absolute/outside-repository/ConsumerA \
  --name ConsumerA \
  --application-id org.example.consumera \
  --package /absolute/foundation-connectivity-0.1.0-next.2.tgz
```

Repeat with `ConsumerB` and `org.example.consumerb`. The destination parent must already exist. Existing output, relative destinations, unsafe identifiers, workspace destinations (including through a symlink), dependency ranges, and embedded registry credentials are rejected. The generator writes an exact tarball dependency, never a workspace/source link. To consume a self-hosted npm registry instead, set `--package 0.1.0-next.2 --registry https://packages.your-company.example/`; configure credentials separately using npm.

The default platforms are Android and iOS (RN 0.84.0); `--platforms android` or `--platforms ios` selects one. Harmony uses an independent profile with RN 0.84.1 and RNOH 0.84.4; generate it in a separate directory using `--platforms harmony --rnoh-har /absolute/react_native_openharmony.har --connectivity-har /absolute/foundation-connectivity-0.1.0-next.1.har`. Mixing Harmony and Android/iOS in a single dependency tree is rejected. Supply the same application identity in the independent profiles. Run `npm run bundle:harmony` before building the HAP; see generated `harmony/README.md` for the native tool commands. Template presence is not runtime support evidence. Outputs include application identity, a small state display and observation cleanup, stock RN initialization, Metro/Babel settings, Android Gradle sources, and a real iOS Xcode project and Podfile. There is no copied Core, Files, HostContext, Boot, session or diagnostics implementation. Connectivity is installed as a package and discovered through autolinking.

Native prerequisites and commands are in the generated README. Android deliberately uses a separately installed **Gradle 9.0.0** rather than copying a binary wrapper; use the existing shared `~/.gradle` distribution if present. JDK 17+, Android SDK/build tools 36 and the requested NDK must be installed. iOS requires Xcode, CocoaPods and signing configuration for devices; XcodeGen is not required. Use Xcode's default DerivedData for these independent projects and remove temporary outputs after acceptance. No release signing or deployment is performed by this tool.

## Verification and limits

Run these verification commands from the Foundation source repository; the installed package does not include these tools or tests.

```sh
node --test tests/consumers/native-consumer/generate.test.mjs tests/consumers/native-consumer/installed-cli.test.mjs tests/consumers/native-consumer/ios-scene-wiring.test.mjs
node tests/consumers/native-consumer/verify-installed.mjs /absolute/foundation-connectivity-0.1.0-next.2.tgz
```

The first command checks generation, two identities, package boundaries and safe refusal. It also packs the generator, installs the actual archive offline with no workspace links, and executes the installed npm bin to create Android/iOS and Harmony profiles for both identities. This verifies generation only; the Harmony HAR arguments in that test are explicit fixtures, never build/runtime evidence. Temporary installs are deleted in `finally`. The second creates two external consumers, actually installs the provided archive into a **separate JS-contract profile**, checks the installed declaration files with TypeScript, and runs a mock bridge contract test. On macOS it also parses the generated Xcode project as a plist. It removes its temporary directories on completion.

This lightweight verification does **not** install the generated application's full RN toolchain, typecheck the rendered React page, build Android/iOS/Harmony, run native APIs, or validate a repaired native version upgrade. Its JSON receipt states each limitation. Those checks must be performed separately against the generated full application, with evidence of platform, identity, source/package hashes and real runtime changes. JS mock tests cannot establish native correctness.

Do not count the two identical consumer contract tests as two different regression scenarios. A version-only package bump cannot establish that an actual native fix upgraded safely. The first delivery milestone remains incomplete until both independent identities have the required native and upgrade evidence.

## iOS single-scene initialization

Version `0.1.0-next.1` generates an explicit single-window UIScene manifest and
`SceneDelegate.swift`, registered in the real PBX Sources phase. AppDelegate
prepares the standard RN delegate/factory in `didFinishLaunching`; the scene
creates `UIWindow(windowScene:)` and starts RN only when first attaching. A
retained root controller and factory survive a matching scene disconnect, so a
reconnection reuses the same root and JS runtime. A different active owner or
stale detach is rejected. Discarded session IDs are retired; after their window
disconnects a new single owner can reuse the retained root.

The template has no URL/development-link routing, camera permission, Boot or
Recovery subsystem. This change adds none. Existing transport settings remain
unchanged. Release/simulator acceptance must verify the embedded JS bundle,
single-scene plist, native Connectivity state and cold/foreground transitions
using the installed generator tarball. Source/port tests of disconnect/reconnect
wiring are reported separately from actual UIKit lifecycle events.

## Optional Harmony Lifecycle host integration

The `.3` generator accepts `--lifecycle-har /absolute/foundation-native-lifecycle.har` only with `--platforms harmony`, in addition to the existing Connectivity and RNOH HAR inputs. The default without this option is byte-compatible for native shells and retains Connectivity-only registration. Android/iOS outputs are unchanged. This optional argument does not change the Connectivity JS sample or install a lifecycle JS package; install exact `@foundation/lifecycle` / `@foundation/core` packages separately when developing a lifecycle page.

With the option, the generated host registers the library ETS package and C++ delegate exactly once, forwards actual native Ability/window-stage transitions, and attaches/detaches the RN page using the library's public `HostLifecycle`. It subscribes before reading the current native window state. Unknown state does not grant admission; background and window teardown revoke before RN superclass callbacks. `@Watch` handles a late/changed RNOH context, removing the old page before attaching the new one. All state and lease logic remains in the installed HAR; no second class/map is copied. Both the native producer and JS bridge resolve the same library identity. The generated host has no Boot/Session/credential implementations or synthesized lifecycle events.

A lifecycle runtime probe is a separate test-only JS entry. Preserve generated native bytes, original/sample HAP and probe bundle/HAP identities separately; do not claim a modified native acceptance harness is an unmodified generated product.

## Optional Harmony Security and Files HARs

Version `.4` accepts paired `--security-har /absolute/foundation-native-security.har --files-har /absolute/foundation-native-files.har` only for `--platforms harmony`. Existing RNOH and Connectivity HAR inputs remain required; optional Lifecycle can be combined. Both arguments must be provided together. This registers Security and Files ETS/C++ packages once, links only public HAR headers, and adds an explicit top-level NativeFiles override beside RNOH. No Security/HUKS/Files implementation is copied into the thin host. NativeFiles defaults deny debug cleanup; Security uses its independent default Error constructor. The default RN sample remains Connectivity; an application or test page must separately install the exact public Security SDK it uses. Harmony retains eight methods and no `claimReleaseRealm` or native Session support.

Without these inputs, previously generated native behavior is unchanged. Android/iOS outputs remain byte-identical; the options cannot be used in those profiles. Authoring templates remain valid JSON5 and pass the existing formatter gate. Native build, real HUKS and old-installation compatibility require separate evidence; generated files do not claim those checks.

## Optional Android/iOS Federation profile

Version `.5` adds `--bundler federation`; omitting it or explicitly choosing
`--bundler metro` preserves existing Metro output. Harmony remains Metro and
rejects the Federation option. Existing optional Harmony Lifecycle/Security/Files
HAR registration is retained.

```sh
npx --no-install foundation-native-consumer \
  --destination /absolute/outside-repository/FederationA \
  --name FederationA \
  --application-id org.example.federationa \
  --package 0.1.0-next.2 \
  --bundler federation \
  --federation-package 0.1.0-next.1 \
  --core-package 0.1.0-next.0 \
  --registry https://packages.your-company.example/
```

Each dependency option also accepts an existing absolute `.tgz` path. Ranges,
relative paths and ignored Federation dependency options in Metro mode are
rejected. Use a second destination/name/application ID for another independent
consumer. Then run `npm install` in each generated directory and retain its lock
file. The exact public Core version must satisfy the selected build tool's own
identity policy; the generator does not bypass that validation.

The profile installs exact Repack `5.4.2`, Rspack `2.2.6`, Federation enhanced
`2.9.1`, Federation Rspack `2.9.1`, SWC helpers `0.5.23`, React `19.2.3` and RN `0.84.0` peers. Repack is a direct application
dependency so its native ScriptManager is normally autolinked. The public
`@foundation/federation-build` package supplies the factory, Core sharing and
fallback; no implementation is copied into the generated application.
`rspack.config.mjs` contains only application-owned configuration, and
`federation/modules.json` declares a local host/remote example. Android's bundle
CLI/config and iOS's standard RN bundle environment select Repack. Existing
native Activity/UIScene/Connectivity behavior remains unchanged.

Generated `bundle:android` / `bundle:ios` and `bundle:remote:android` /
`bundle:remote:ios` commands compile host and remote separately. Use `npm start`
for the Repack development server and `npm run serve:modules` for local remote
artifacts. Android development needs both 8081 and 9100 reverse forwarding.
The local HTTP origin is a development example; deployment needs an explicitly
reviewed HTTPS transport policy. See the generated `federation/README.md`.

The sample validates a loaded remote's identity and public Core constructor
identity before displaying success. A fallback alone never passes those checks.
This is not a signed module admission, OTA, rollout, health or rollback system.
Raw incompatible Federation loading can trigger RN global errors and require a
fresh process. Generation, installed JS builds, Node-container execution and
actual native/RN runtime acceptance are distinct evidence scopes. No native or
OS support is inferred from template presence or mock tests.

## Foundation Boot / Session / HTTP base

Select `--base foundation` to generate a minimal native host for the complete public native Session owner and its Boot/HTTP dependencies. Omitting this flag keeps the Connectivity example. This mode defaults to Metro. Android/iOS can add `--bundler federation` to the same Boot/Session/HTTP base; Harmony retains its separate Metro/RNOH toolchain.

Use exact public registry versions (credentials stay in your external npm configuration):

```sh
foundation-native-consumer \
  --base foundation \
  --name FoundationAlpha \
  --application-id com.example.foundationalpha \
  --platforms android,ios \
  --registry https://npm.example.com \
  --destination /absolute/outside-foundation/FoundationAlpha
```

Alternatively supply the directory containing the published npm `.tgz` files and their complete Foundation dependency closure:

```sh
foundation-native-consumer \
  --base foundation \
  --name FoundationBeta \
  --application-id com.example.foundationbeta \
  --platforms android,ios \
  --foundation-packages-dir /absolute/packages \
  --destination /absolute/outside-foundation/FoundationBeta
```

The generator inspects each archive's actual `package/package.json`, selects exact name/version coordinates and follows its Foundation runtime dependencies. Missing, ambiguous or conflicting coordinates fail before the destination is created. Every Foundation archive in the selected closure becomes an ordinary absolute `file:...tgz` dependency; no workspace source aliases, symlinks or library implementation copies are generated. Third-party packages still use normal npm resolution. Keep the resulting lock file and use `npm ci` for repeat installations.

The Foundation base composes the public native Boot, Session, HTTP, Storage, Security and Files owners with their public JS adapters. Android/iOS add the native DeepLink owner; DevTools and Release Runtime remain explicit opt-ins. Exact SDK coordinates are selected by the installed generator for the requested profile, resolved through its declared Foundation closure, and written to the generated `package.json` and lock. Review those actual outputs against the matching SDK delivery's `foundation.bom.json`; this guide does not duplicate a hand-maintained SDK patch-version table. Harmony HAR coordinates and its RN/RNOH profile are independent. NativeHTTP receives the real native Session fence provider and an immutable HTTPS-only transport policy. Session native configuration is installed before Boot preflight and `beginHostBoot`. The default base leaves Candidate enrollment disabled; reviewed V3 policies and optional internal DevTools are separate explicit choices, not business authentication or automatic remote authorization.

Android uses explicit installed-package Gradle projects and one registration for Boot, Session, HTTP, Security and Files. Their Android autolinking is disabled only in the generated app to avoid duplicate instances; iOS retains normal CocoaPods discovery. Storage is a native compile dependency with no invented RN package. The generated iOS Objective-C++ adapter is included in the project and exposed to Swift through a small bridging header.

The ModuleStorage port uses the actual OS lock and reads real directories. Android normalizes only the trusted Context base directories so legitimate OS aliases work, then keeps private child paths exact. Named base/root/lock directory and open lock descriptor identities are checked before and after callbacks; symbolic links under these bases and detected directory/lock replacements fail closed. Because this minimal base has no dynamic module writer, it conservatively refuses non-empty/unknown Debug, staging, journal, quarantine or legacy secure inventory instead of returning a fake empty value. An existing application with such data needs its complete native inventory adapter before migration. No cleanup, credential reset or data deletion is generated.

The screen reads real NativeModules, displays Boot/Session state and performs one Session attach in the production environment. A fresh installation starts anonymous; existing state stays unchanged. Native recovery pauses RN startup. Unsupported capabilities are displayed as unavailable rather than upgraded to supported by JS. Generated `consumer.json` always has `nativeRuntimeVerified: false`; generating a project does not establish successful builds, installation or OS execution.

Foundation Harmony uses a separate RN 0.84.1 / RNOH 0.84.4 consumer directory. Supply every real platform HAR explicitly:

```sh
foundation-native-consumer \
  --base foundation \
  --name FoundationHarmony \
  --application-id com.example.foundationharmony \
  --platforms harmony \
  --foundation-packages-dir /absolute/packages \
  --rnoh-har /absolute/react_native_openharmony.har \
  --boot-har /absolute/native-boot-0.1.0-next.2.har \
  --session-har /absolute/native-session-0.1.0-next.2.har \
  --http-har /absolute/native-http-0.1.0-next.2.har \
  --security-har /absolute/native-security-0.1.0-next.3.har \
  --files-har /absolute/native-files-0.1.0-next.0.har \
  --destination /absolute/outside-foundation/FoundationHarmony
```

A registry can replace `--foundation-packages-dir` for the JS/npm tree, while all six HAR paths remain required for the independent OHPM tree. There is no Storage HAR in this platform model. These are static HARs compiled by the consumer; they are not precompiled ABC. Inputs are explicit existing files, while their provenance and correctness remain the application owner's responsibility.

The generated Ability awaits real `BootCoordinator.begin`, refuses recovery and then initializes `SessionService` once with a fixed production environment before RN. Both native registration layers contain Boot/Session/HTTP/Security/Files exactly once. CMake uses NativeHTTP's public HAR `include/` directory for `FoundationHttpPackage.h`; the other native package headers use their own `src/main/cpp` directories. HTTP's fourth constructor argument delegates to the real native Session service; its Files adapter uses installed NativeFiles and only accepts staging handles. Harmony Candidate enrollment and schema3 remain unsupported. The template never fabricates capability flags or replaces failed native calls with a success result. It does not supply a Debug bridge or business credential/authentication provider.

### Mobile Resource Host V3 composition

New Android/iOS shells include `resource-host-v3.ts` and `foundation-site.ts`. They consume the public `@foundation/session/host-v3`, `@foundation/native-network/v3`, `@foundation/scoped-storage/v3` and Security digest APIs, and create a real empty TanStack QueryClient from the pinned app-tested `5.90.21` dependency. Lifecycle, storage and network implementations stay in installed packages.

The installed binary's read-only `FoundationSession.resourceProtocol` selects `2` or `3`. V2 keeps the existing attach flow. V3 never retries V2 after missing domains, incompatible authentication, recovery, or another error. Missing/invalid mobile constants are unavailable. Harmony retains its separate V2 template and does not claim Resource V3 support.

Supply the real site explicitly:

```sh
foundation-native-consumer --base foundation --name ResourceApp \
  --application-id com.example.resourceapp --platforms android,ios \
  --registry https://packages.example.com \
  --foundation-base-url https://your-reviewed-api.example/ \
  --foundation-environment production \
  --destination /absolute/outside-repository/ResourceApp
```

The URL is a required V3 runtime input, not a generated endpoint or credential. HTTPS, no embedded credentials/query/fragment, and a trailing `/` are required. With no URL, V2 retains its attach behavior and V3 explicitly reports an unconfigured site. Options do not enable Candidate, change a binary resource protocol, reset keys or generate a signing hash.

Default native configuration is Candidate-disabled/V2 and explicitly `anonymousOnly=true`; it has no business backend or placeholder native authentication provider. Existing business account state requires its actual matching provider and is never silently adopted or reset. Business integration changes the native authentication mode and supplies real JS validate/refresh in `foundation-site.ts`.

The generated native shell already composes the public Storage, Image, Network and Debug owners before Boot/RN, with one actual Session authority. Its installed-module authorizer and physical Debug ports delegate to SDK libraries. To explicitly produce a V3 binary, supply `--foundation-native-policy-directory /absolute/reviewed-policy` and follow `RESOURCE_HOST_V3.md`; no hand-written runtime ID is accepted. The default App creates no JS Debug controllers; adding one requires its real close/settle barrier. Native physical Debug cleanup remains mandatory. Generated `consumer.json` records the native composition as unverified; JS generation and typechecks are not OS acceptance.

The reviewed policy directory contains `host-policy.json`, the three fixed native policy resources, and one pre-reviewed CandidateSigningPolicy file per selected platform. `host-policy.json` has exact fields `schemaVersion:1`, `applicationId`, `resourceProtocol:3`, `authentication:"anonymous-only"`, and `candidateSigningPolicies`. Each platform entry is `{file,hash}`; `hash` must match the existing public canonical signing-policy hash. Android policies bind the actual app/certificate SHA; iOS policies bind app/prefix/access-group/team. The generator preserves reviewed source bytes separately from the three bundled policy resources and records raw SHA separately from the canonical hash. It does not invent signing material, establish a historical pin or verify a final signature. Do not use test certificate/prefix values for production.

Gradle and Xcode invoke the installed `@foundation/federation-build/runtime-identity` producer with actual variant/Xcode settings, installed RN/Hermes/SDK sources, dependency locks and native/codegen inputs. The signed binary embeds only the minimal `native-runtime-compatibility.json`; full immutable input reports remain under `build/runtime-identity`. Its scope is `build-inputs`, with no linked ABI or device qualification claim. Gradle uses a task-backed AGP generated-assets input and rejects a merged descriptor that differs from the producer before packaging. Node 24 must be available through `NODE_BINARY` (or Android `-PfoundationNodeBinary=...`).

Only the six native Debug lifecycle methods are generated; scanner UI and script execution are explicit application integrations. Default internal privileges and artifact keys remain absent, so empty remote declarations/keys deny remote modules. Generated composition is not a receipt for an independently linked, installed or OS-tested shell.

### Compose the Foundation base with Federation

Android and iOS support the combined mode directly:

```sh
foundation-native-consumer \
  --base foundation \
  --bundler federation \
  --name FoundationModules \
  --application-id com.example.foundationmodules \
  --platforms android,ios \
  --foundation-packages-dir /absolute/packages \
  --destination /absolute/outside-foundation/FoundationModules
```

Use `--registry https://npm.example.com` instead of the archive directory for exact public registry coordinates. Foundation mode selects `@foundation/federation-build@0.1.0-next.3` and `@foundation/core@0.1.0-next.0` itself; do not supply the default Connectivity profile's `--federation-package` / `--core-package` overrides. Archive mode requires those actual tarballs and follows the complete declared Foundation dependency closure. The build package is installed as a development dependency and Core as a runtime dependency. The existing peer versions remain Repack `5.4.2`, SWC helpers `0.5.23`, enhanced/rspack Federation `2.9.1` and Rspack `2.2.6`.

The normal `applyFederationFiles` glue selects the public factory and native Repack CLI, while the Foundation Android registration overrides are preserved. Boot, Session, HTTP, Security and Files are still registered once. iOS retains normal CocoaPods discovery. The Foundation App stays mounted as the host child and reports actual native state. Its successful Boot/Session attach, native host-ready confirmation and usable Session phase enable the remote button; unsupported, blocked, transitioning or cleanup-pending state does not. The load handler checks local readiness before importing the runtime loader and again before `loadRemote`, and requests no remote prefetch.

Use `npm start`, `bundle:android` / `bundle:ios`, `bundle:remote:android` / `bundle:remote:ios` and `serve:modules` as documented in the generated `federation/README.md`. The example still validates the remote's identity and shared public Core constructors. This readiness gate does not implement signed OTA admission, remote compatibility attestation, rollout, auth, rollback or the ability to unexecute a script after evaluation has started. A deployed origin needs its reviewed HTTPS transport policy. Harmony rejects Federation explicitly; it is never silently converted to Repack. Default Metro and default Connectivity output continue to use their existing paths.

Foundation Android/iOS also include the matching `@foundation/native-deeplink` coordinate selected by the installed profile and delivery BOM through normal dependencies. Android links the Gradle library explicitly and iOS discovers its static Pod. The public native facade supports explicit initialize/load/recovery/migration operations; generating or launching a shell does not initialize the Inbox or ingest URLs. Harmony does not include this package.

### Optional reusable DevTools

`--base foundation --bundler federation --devtools true` requires Android/iOS, a real HTTPS `--foundation-base-url`, and an explicit reviewed `--foundation-native-policy-directory`. Add the reviewed `native-devtools.json` schema documented by `@foundation/native-debug`; declare exactly `debug-host` as the internal module, real P256 artifact keys, and matching native module/expose/runtimeIdentity declarations. Existing Candidate policy format and canonical hash remain unchanged. iOS requires HTTPS; no generated fake server or signing credential is provided.

Debug explicitly links the installed SDK Bridge/Scanner, chooses index.devtools.js and supplies actual Host V3 resources. QR and pasted links use one SDK controller for signed download, verification, installation and native Federation evaluation. The remote confirms its declared identity through onFoundationReady. Release uses the ordinary index.js and lifecycle-only bridge, with no DevTools native/UI/camera dependency. Production OTA is a separate integration. Default V2/Metro/Connectivity profiles cannot silently enable this feature.

## Optional Production Release runtime

Use `--base foundation --bundler federation --release-runtime true` together with a reviewed `--foundation-native-policy-directory`. The policy must declare `host-release`, `controlServices.release`, trusted artifact keys and modules with `release` usage. Android/iOS are supported by this opt-in; it does not enable Harmony or Metro.

Generation adds the exact public ReleaseRuntime dependency and `release-native.ts`, which only binds actual NativeModules and ScriptManager to `@foundation/release-runtime/native-io-v3`. Native initialization passes the same Session authority and Network owner into the SDK Release host, uses the actual Repack synchronous evaluator and enables Boot's scoped failure journal before startup. There is no copied installation, authentication or release algorithm. Its source is included in native build-input identity collection.

After actual V3 Host restore, call `createReleaseIO` with its real resources, the reviewed scope key/origin, digest and owning signal. Register and await `io.network.dispose()` with the Host lifetime. Connect its file/downloader/execution ports to the public host-controller with real signed configuration, installed native runtime identity, module policy, credentials and health callbacks. The generated local remote example remains separate. This option does not invent credentials, signing keys, a release server or a successful OTA result; `consumer.json` keeps composition and full OTA unverified until actual native builds and end-to-end checks pass. Default profiles remain unchanged.

## Migrate existing Foundation/Federation hosts to the public main-chunk resolver

The public host exposed a lazy bootstrap gap: `consumer.ts` could request a main chunk before its resolver existed. The public profile registers a main-only resolver early and packages host extra chunks locally through its matching FederationBuild. Remote containers retain their controlled resolvers. Metro creates/imports no Federation bootstrap. This is a generator fix with static/actual bundle checks, not native startup, QR or module-run acceptance.

Generate a separate review directory using the installed new CLI and the same identity/policies. Compare and migrate these files while preserving business edits:

| Consumer file                           | Migration                                                                                                                                                                                                                          |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `federation/bootstrap.js`               | Add the main-only resolver. Dev uses the actual Re.Pack server/platform query; production uses embedded chunks with no HTTP fallback.                                                                                              |
| `index.js`                              | Import bootstrap before host/App dependencies.                                                                                                                                                                                     |
| `federation/host.js`                    | Import bootstrap before host dependencies.                                                                                                                                                                                         |
| `index.devtools.js`                     | DevTools only: import bootstrap before App/registry setup.                                                                                                                                                                         |
| `rspack.config.mjs`                     | Keep the real Re.Pack host public path; the declared module origin belongs only to the remote example. Use the matching FederationBuild coordinate selected by the generator/BOM; do not pass an unsupported `extraChunks` option. |
| `android/app/foundation-runtime.gradle` | Include the `federation` directory in actual `sourceInputs`.                                                                                                                                                                       |
| `scripts/foundation-runtime-ios.mjs`    | Include the same directory in actual iOS `sourceInputs`.                                                                                                                                                                           |
| `package.json` and lock                 | Install the matching exact FederationBuild coordinate normally; retain unrelated SDK coordinates and third-party pins.                                                                                                             |

No `consumer.ts` rewrite, eager Host import or chunk collapse is required. Do not copy Main implementations, broaden remote resolver grants or reuse an old descriptor. Rebuild the native host from actual new inputs, then rebuild/sign modules against its emitted identity. Preserve App identity, Candidate policy, data and OS keys.

The CLI tarball is not a self-contained offline installer. Supply the matching four first-party tool packages from the delivery BOM for a registry-free install: NativeConsumer, FederationBuild, Core and ModuleContracts. Retain the normal npm lock. A lone CLI tar with `--offline` depends on historical registry/cache state and does not establish clean offline installation.

## Migrate URL initialization and public error diagnostics

Actual RN `0.84.0` URL behavior rejected a valid custom Debug link before any session HTTP request. Generated Apps now depend exactly on `react-native-url-polyfill@4.0.0`. The auto import executes before host consumers, so both `URL` and `URLSearchParams` have the required behavior. This applies to Connectivity/Foundation and Metro/Federation/Harmony profiles after all entry replacements. It is an App runtime dependency, not a dependency of the Node CLI or the NativeDebug SDK.

Regenerate a separate review directory with the installed CLI from the selected delivery, the same identity and reviewed native policies, then migrate:

| Consumer file               | Required migration                                                                                                                                                                                                      |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json` and app lock | Add exact business dependency `react-native-url-polyfill: 4.0.0`; opt-in DevTools selects the exact NativeDebug coordinate from that profile and delivery BOM. Resolve normally, preserving other SDK/third-party pins. |
| `index.js`                  | Start with `import "react-native-url-polyfill/auto";`, including the final generated Harmony/Metro entry.                                                                                                               |
| `index.devtools.js`         | If generated, auto import first and use the generated finite-public-error display.                                                                                                                                      |
| `federation/bootstrap.js`   | If generated, auto import before main resolver registration.                                                                                                                                                            |
| `federation/host.js`        | If generated, auto import before host/App dependencies.                                                                                                                                                                 |

Do not add auto initialization to `federation/remote.js`: separately compiled remotes must not replace the current host URL class/instance bookkeeping. Keep the main-chunk resolver/build-input migration and the matching FederationBuild selected by the installed generator/BOM. Existing producer inputs already include the host entries, Federation directory and actual manifest/lock; no identity algorithm is changed. Rebuild the native host and bind signed modules to its new actual descriptor. Preserve App identity, Candidate policy, data and OS keys.

NativeDebug publishes only bounded public failure code, phase and cause diagnostics before failure cleanup, and retains them in the cleanup snapshot; reload-required still wins if cleanup fails. The generator renders only these finite fields, never a raw message/object, token or request URL. No budget is relaxed. RN source/polyfill comparison and host tests do not establish end-to-end device/QR/module execution.

The optional internal DevTools status displays public finite `errorCode`, `phase` and `causeCode` diagnostics when available. It never displays raw exceptions, URLs or credentials; a diagnostic label does not establish the underlying cause or successful module execution.
