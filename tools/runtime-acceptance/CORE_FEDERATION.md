# Core Federation RN/Hermes acceptance

This is an internal test bundle, separate from the product application entry,
signed module admission, ReleaseHost and remote health acknowledgement. It uses
the same `createFederationShared({remote,context})` function as production.

Build with Node 24 available on PATH:

```sh
python3 tools/runtime-acceptance/build-core-federation.py \
  --out artifacts/foundation-v2/core-federation/build-NEW \
  --port 48361
```

Use a fresh output directory. The builder creates Android/iOS good and
incompatible remotes, and good, incompatible and no-provider host test entries.
The incompatible remote changes only Core's requiredVersion to `0.2.0`.
The no-provider host removes Core from the shared provider table. Neither
negative invents a rejection or replaces the native ScriptManager.

Run platforms sequentially because both use the recorded loopback port:

```sh
python3 tools/runtime-acceptance/core-federation-runtime.py \
  --platform android \
  --build artifacts/foundation-v2/core-federation/build-NEW \
  --out artifacts/foundation-v2/core-federation/runtime/android-NEW

python3 tools/runtime-acceptance/core-federation-runtime.py \
  --platform ios \
  --build artifacts/foundation-v2/core-federation/build-NEW \
  --out artifacts/foundation-v2/core-federation/runtime/ios-NEW
```

The runner deliberately accepts only the pinned archived native products and
owned test devices in its source. Android uses the unchanged Debug APK with a
temporary debug-server preference. iOS extracts the archived internal Release
App, skips AppleDouble tar metadata, and creates explicit test App copies with
only the JS bundle and outer signing metadata changed. The signing inspection
requires unchanged native `__text`, embedded simulator identity, Info.plist and
framework files. This does not claim a production or device release signature.

Each platform runs compatible first launch and process cold start, followed by
incompatible-version and absent-provider cases in separate processes/realms.
The compatible cases require actual remote evaluation, Hermes, constructor and
ScopeError identity in both directions, cancellation, aborted producer signal,
idempotent disposal and one resource release. Negative cases require a real
Core-specific Federation diagnostic and zero remote module-body evaluations.
The installed Federation version can return undefined after reporting the error;
an undefined result alone never passes the test.

Direct incompatible loading can enter RN's global error path and stop bridge
callbacks. Native console evidence is retained alongside HTTP records. The test
does not suppress ErrorUtils, claim graceful recovery or require a completed
negative UI. A fresh process is used for the next case. Product signed-manifest
runtime/base admission is a separate earlier boundary and is not bypassed in a
production configuration by this test.

Cleanup restores only the recorded development preference and precisely
observed native ScriptManager cache IDs, removes owned reverse forwarding,
stops its HTTP server, removes temporary App copies and normally shuts down its
owned device. App data, Session, credentials and signing-authority state are not
cleared. Native Boot readiness uses only its ordinary getState/markHostReady
interface; a recovery refusal is reported rather than reset.
