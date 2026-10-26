# Harmony native HTTP HAR

`@foundation/native-http@0.1.0-next.1` is a native-only package. Harmony bridge name remains `FoundationNetwork`. Tested dependency: RNOH0.84.4, API24 build; request/download require runtime API23 redirect control. No host application, Debug, Boot, Files implementation or Session store is copied into this HAR.

## Integration

Use this HAR as an OHPM dependency, with the application's locked RNOH dependency/override. Register `FoundationHttpPackage` from `Index.ets` in the ETS package provider and `foundation::http::HttpPackage` from `include/FoundationHttpPackage.h` in the C++ provider. Add that installed header directory to the host rnoh_app includes; the native upload NAPI library is packaged inside the HAR for arm64-v8a and x86_64. Remove the old host Network factory/method table/upload target and NAPI type dependency. Every RN instance must obtain one canonical provider; existing native Debug/Boot/release cleanup must continue calling `FoundationNetwork.cancelScope` on that instance.

The native package constructor accepts `(RNPackageContext, filesFactory?, compiledPolicy?, nativeSession?)`. It snapshots the build booleans. Compiled policy is `{production,debug,internal}`, defaulting to `{true,false,false}`. Production permits HTTPS only, even with debug/internal true. Existing nonproduction request/download HTTP(S) grammar is preserved; curl upload permits HTTP only to localhost/127.0.0.1/[::1] when both internal switches are true and production is false. No RN method accepts build configuration.

A native-only `TransferFilesFactory` receives each UI module context and returns `TransferFilesAccess`: `target(handle,makeParent?)`, `syncParent(path)`, `uploadSnapshotRoot()`. The implementation must validate every relative path component and ancestor, reject symlinks, keep staging paths in the application's private foundation root, and provide a private non-symlink upload directory. A handle supplied by JS must never become an unrestricted filesystem path. The existing host adapter calls the existing FoundationFiles implementation; installation/module locks remain there. Omission permits request-only usage and fails transfers with E_FILE; it does not substitute a permissive filesystem adapter.

## Preserved v1 protocol

`request`, `download`, `upload`, `cancel`, `cancelScope` and `FoundationNetworkProgress` retain their owner IDs, request/task IDs, terminal settlement, cancellation, bounded ID history and limits. Downloads use staging handles, no redirects, bounded writes/hash/expected size, fsync/rename and parent sync. Upload uses a private immutable body snapshot with expected size/hash, bounded multipart fields, TLS verification with a pinned CA snapshot, no redirects/proxy, cancellation and cleanup. Error objects preserve code/message; `FoundationHttpError` is independent of the host Network/Files classes.

The library preserves existing behavior and limitations. It does not add process-wide transfer destination locks, durable task recovery, cross-process filesystem transactions or stronger revocation of previously published bytes. Finish destroys the OHOS client and cleans snapshot/temp resources; native curl cancellation remains asynchronous and must not be described as physical transport drain.

## Native Session fencing

Fenced2 is optional and available only when trusted native initialization supplies `NativeSessionAccess` as the fourth constructor argument. Without that service, `getCapabilities`, `requestFenced` and `retireIdentity` reject with `E_SESSION_UNAVAILABLE`. `getCapabilities` first asks the actual native service to check protected-store availability; no JS flag enables this path.

`NativeSessionAccess.withFence` must authenticate exact identity/fence and the current Boot under the canonical Boot→Session lock, validate expiry and durable retirement, and invoke its native callback while locked. The HTTP module calls it at dispatch and again before publishing the response. It starts transport inside the first callback and waits outside the Session lock. Native Session tokens are injected as Authorization headers only in native code; fenced requests reject JS authorization, proxy-authorization and cookie headers. `retireIdentity` must persist retirement before invoking cancellation. The host adapter delegates all three operations to the single `SessionService` supplied by `@foundation/native-session`; this HAR does not import or instantiate a second Session store.

Every v1 request/download/upload continues to reject `nativeSession`, `identity`, `fence` or `authentication` markers, including false/undefined values. There is no silent downgrade or JS credential fallback. Upload/download keep the v1 contract and do not advertise fenced transfer support. The production HTTPS constraint is unchanged.

## Offline source builds and binary distribution

The npm version includes sibling `vendor/archives`, `vendor/cacert.pem`, `vendor/licenses`, and `vendor/sources.json`. It does not depend on apps/harmony/native-deps. CMake checks the fixed archive and CA SHA256 values, then extracts the archives without network access into the stable shared `$HOME/.cache/foundation-native-http/vendor/<curlSHA>-<mbedTLS_SHA>/src`. `FOUNDATION_HTTP_SOURCE_CACHE` may select another persistent shared cache; do not use per-validation caches. No configure-time download or license acceptance occurs. Third-party attribution remains in vendor/licenses and sources.json; THIRD_PARTY_NOTICES.txt is also included directly in the binary HAR.

For a source-HAR workspace, declare this harmony module in its build-profile and run official shared-cache OHPM install followed by:

```sh
RNOH_C_API_ARCH=1 node "$DEVECO_CONTENTS/tools/hvigor/bin/hvigorw.js" \
  --mode module -p product=default -p module=foundation_native_http@default \
  -p buildMode=release assembleHar --no-daemon
```

Use the DevEco bundled Node/JBR/SDK environment. A binary HAR consumer does not need vendor sources or a host upload target. Actual independent binary-HAR HAP compilation, both existing host targets and contract regressions are required acceptance; OHPM installation alone is insufficient. This extraction does not constitute device, signed-release or deployment validation.
