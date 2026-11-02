# Native Debug

Version: `0.1.0-next.18`; optional NativeSession peer and Bridge Pod require `0.1.0-next.13`.

The default entry exports `createNativeDebug`, the JS owner/cancellation adapter for an existing host bridge. Installing this package does not autolink native code or add camera permissions.

The optional `@foundation/native-debug/devtools` entry exports `createDevtoolsController`. It is a React-free controller for an explicitly internal **Android/iOS, Session V3, Re.Pack Federation** host. It reuses the public DebugSessionController, NativeModuleStorage, ModuleInstaller, RepackLocalRuntime, NativeNetwork V3 and native Security verifier. It does not contain a second installer, Session ledger, signing implementation or test service.

The facade separates verified local preparation, actual execution/ready, and durable health confirmation. Begin-launch and final healthy inventory checks remain complete; only actual execution/ready uses the existing execution budget. Every real begin/health result is awaited, and a late begin receipt is retained only to cancel that exact selection, never to start loading. Cancellation/close/dispose drains tracked work and awaits its real cancellation result before settling; signal, task and Current guards are checked again before remote load and health publication. A completed installation alone is not successful execution or health.

Cancellation does not grant permission to reuse an identity binding for a different Debug namespace. The existing conservative binding/realm boundary remains: a failed rebind or reload can still require an explicit application restart. This patch does not authorize arbitrary binding reuse or unloading executed JavaScript.

The controller retains its finite public failure code when failure cleanup succeeds; a cleanup failure still requires reload. This changes no public shape or authorization. RN hosts must initialize a standards-capable URL implementation before parsing custom Debug links. NativeConsumer `.16` adds exact `react-native-url-polyfill@4.0.0` to generated App dependencies and imports its auto entry before host consumers; installing this SDK alone does not patch global URL.

## Native composition

Android explicitly includes `android/scanner` and `android` as `:foundation-native-debug-scanner` and `:foundation-native-debug-bridge`. Only the Debug application configuration declares `debugImplementation` and registers `org.foundation.debugtools.FoundationDebugPackage`. Configure `FoundationDebugHost` once from compiled native host code with the real `FoundationInstalledModulePolicyV3` instance and a Boot-snapshot update callback. Configure the existing Permissions broker with its actual camera availability before first use. The Scanner library alone has no RN module and can also serve an existing internal host bridge.

On iOS explicitly add `FoundationNativeDebug/Bridge` only to Debug configurations. `FoundationNativeDebug/Scanner` is independently selectable for an existing bridge. Use `FoundationNativePermissions/HostVariants` and its published configuration helper, selecting camera only in intended configurations. The Bridge uses `FoundationDebugConfigureHost` and the same installed-module policy as Session. A distributable production configuration must not link Bridge/Scanner or add `NSCameraUsageDescription`. The generated shell configures these variants explicitly.

All task admission, full Current fences, protected Debug metadata, controlled files and script execution use NativeSession V3. The bridge refuses V2. The retained metadata command grammar internally returns protocol 2 receipts; `commandV3` is an adapter into a **verified V3 native domain**, not a fallback to a V2 Session. Lifecycle/file/transfer ports remain wire 3. Native tasks cannot be minted from JS booleans.

## Public API review

The JavaScript declarations and native host API are reviewed separately. `docs/foundation-v2/api/native-debug.native-api.txt` records the published Android host configuration, explicit Package registration and Scanner entry, plus the three public iOS Host, Module and Scanner headers. These are the interfaces consumed by the generator and thin host facades. The shared delivery check validates both snapshots for this hybrid package; a native API file must also be explicitly published and cannot be a symbolic link. Internal implementation files do not become public API merely because they ship in the package.

## Reviewed binary inputs

The bundle contains the existing native-host-manifest.json, host-modules.json, module-host-acceptance.json and the actual native-runtime-compatibility.json produced by the public runtime identity producer. Remote artifacts must be signed by a compiled P256 key and match native declarations. Runtime identity has `runtimeScope: build-inputs`; it does not certify device ABI or linked Federation execution.

Debug builds additionally embed `native-devtools.json`:

```json
{
  "schemaVersion": 1,
  "appId": "org.example.actualapp",
  "sdkVersion": "1.0.0",
  "sdkCapabilities": [],
  "trustedSessionOrigins": ["https://debug.example.com"],
  "trustedArtifactOrigins": ["https://modules.example.com"],
  "artifactBaseUrls": { "example": "https://modules.example.com/example/" },
  "identities": { "example": { "expose": "./App", "identity": "example:v1" } },
  "allowLoopbackHttp": false
}
```

These are schema examples, not running services or signing credentials. `identities` must agree with the installed host-modules declarations, and `native-host-manifest.internalModules` must explicitly contain `debug-host`. Origins and keys are native build inputs; JS cannot change them. Reusable iOS DevTools currently requires HTTPS. Android can additionally permit explicit reviewed loopback origins; arbitrary cleartext hosts remain rejected.

## Controller integration

Pass the real ready `HostSessionV3.resources()` snapshot, native bindings, the actual ScriptManager singleton, public Federation registration functions and loadRemote. No React or React Native import is required by the controller itself.

```ts
import { createDevtoolsController } from "@foundation/native-debug/devtools";
const controller = await createDevtoolsController({
  resources: host.resources(),
  native: NativeModules.FoundationDebug,
  network: NativeModules.FoundationNetwork,
  security: NativeModules.FoundationSecurity,
  files: NativeModules.FoundationFiles,
  scriptManager: ScriptManager.shared,
  federation: { registerPlugins, registerRemotes },
  loadRemote,
});
const unsubscribe = controller.subscribe(() => render(controller.snapshot()));
await controller.scan(); // Or controller.open(untrustedQrText).
```

Render `snapshot.component` only while `controller.canRender()` is true. A mounted remote must call the provided `onFoundationReady` callback with its compiled declared identity; forward it to `controller.ready(identity)`. Forward render errors to `controller.fail()`. `close()` exits and requests a real native RN reload after execution. `dispose()` participates in the host's actual owned-resource barrier and waits outstanding work. Keep the unsubscribe function with the owning UI.

The full identity, boot and realm are pinned. Every bridge RPC captures a fresh complete fence; identity/realm changes reject the old controller. Download handles stay opaque, and native transfer receive copies under the actual module lock, checks inventory and fsyncs. Managed script URLs are registered for the exact native evaluator and cannot silently use the default Re.Pack evaluator.

Only signed **bundle** QR sessions are supported. Dev-server mode is refused by the existing DebugSessionController. QR contents and session URL tokens never enter public status snapshots. Executed JS cannot be unloaded: changing modules requires a fresh native RN realm. Retirement or failed reload can require an explicit application restart; a failed barrier is not reported as successful cleanup. Native physical identity cleanup remains owned by the Session V3 Debug domain.

## Generated application

Use `@foundation/native-consumer` with `--base foundation --bundler federation --devtools true`, a real HTTPS `--foundation-base-url` and an explicit reviewed `--foundation-native-policy-directory`. The directory must include the existing platform Candidate signing policies and the Debug file above. The generator does not create signing hashes from device output, enable Candidate implicitly or reset data. Debug selects `index.devtools.js`; Release selects the ordinary camera-free App entry. Normal V2 and non-opted applications retain the six-method lifecycle adapter.

## Verification boundary

Library compilation and JS/controller/generator tests do not establish that a particular generated binary scanned a physical QR or executed a module. Device qualification must use the same installed binary descriptor, signed artifact, real Session bootstrap and final native build inputs. Preserve that distinction when reporting acceptance.

DevTools snapshots and failures retain the controller's optional finite `phase` and `causeCode`. Use these alongside `errorCode` to locate a failed step without exposing underlying exceptions or credentials. This is diagnostic context, not an authorization or health receipt.

Metadata fetches explicitly share the existing Core 15-second request budget; the outer budget is not increased, and provider/capability defaults and native deadlines remain unchanged. Close waits retained raw request replies plus cancellation acknowledgement through runtime disposal. A subsequent open waits successful close before creating another origin runtime; this does not bypass identity/namespace/reload rules or claim physical worker/FD settlement.

The installing status is published only after the native before-install registration receipt is validated and cancellation is rechecked. It means installation has begun, not that download, execution or healthy confirmation succeeded. Failure uses the same actual close barrier.

Each launch prepares controlled native file URIs before the actual execution/ready phase. Execution uses that launch's private read-only URI map; every native evaluation still checks its real task, Current, ownership and artifact. URI preparation does not cache authorization, skip validation or increase the existing execution budget. Internal Android diagnostics emit only a fixed operation category, allowlisted error code, exception class and first SDK class/method/line; raw messages, filenames, input, credentials and full stacks are excluded. Unknown code-like text is not logged, while the original JS rejection semantics are preserved. These changes require a rebuilt native Debug host; installed files or an auto reload still do not constitute healthy execution.
