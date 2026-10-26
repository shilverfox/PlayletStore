# Harmony Connectivity capability

OH package `@foundation/connectivity`, version `0.1.0-next.0`. Source HAR: the ETS module and header-only C++ TurboModule delegate are distributed together. No Boot, release rendering, host classes or persistence implementation is included.

## Host wiring

- Use the tested RNOH `0.84.4` HAR. The host can override `@rnoh/react-native-openharmony` to that local HAR; the library manifest uses a version dependency rather than a repository path.
- Add this source directory as a `har` module in the application build profile, and add an OH dependency on it. Alternatively install the built HAR with `ohpm`.
- Add `new FoundationConnectivityPackage(ctx)` from `@foundation/connectivity` to the ETS package provider.
- Include `src/main/cpp/FoundationConnectivityPackage.h` from the installed OH package in the native package provider and add `std::make_shared<foundation::connectivity::ConnectivityPackage>(ctx)`. Add that header directory to the host target include paths and link the existing `rnoh` target. This header intentionally has no separate shared library.
- Remove any former host-local Connectivity module/delegate registration to prevent duplicate names.
- The host declares `ohos.permission.GET_NETWORK_INFO` in its module manifest. Connectivity observes network state, not server reachability.

The existing `getSnapshot({protocolVersion:1})`, `FoundationConnectivity` event, listener counting and destruction behavior are retained. The asynchronous initial monitor may return unknown until its first refresh. A missing permission or system query failure can yield unknown; this extraction does not redefine error behavior.

## Build and validation boundary

The current repository application registers the source module and builds it with API24, BiSheng and RNOH0.84.4. From its Harmony project, run hvigor with `--mode module -p product=default -p module=foundation_connectivity@default -p buildMode=debug assembleHar --no-daemon`, using the DevEco bundled Node, JBR and SDK environment. Build logs and distributable HAR/HAP copies are under `artifacts/foundation-v2/connectivity-harmony/`.

A compiled unsigned HAP verifies ArkTS and both native ABI integrations. It does not verify event delivery, network transitions, teardown, or two independent consumers on a device. Those remain separate acceptance gates. No signing material or system image is bundled.
