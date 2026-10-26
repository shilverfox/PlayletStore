# `__APP_NAME__` Harmony thin shell

Application identity: `__APP_ID__`. This shell depends on the installed Connectivity HAR and RNOH HAR. It contains initialization, package registration and one RN page. The Connectivity implementation is not copied into the shell.

Tested native profile: RNOH 0.84.4, Harmony SDK 6.1.1(24), DevEco BiSheng, arm64-v8a and x86_64. The generated Harmony JS profile uses RN 0.84.1. Installation is unsigned until you configure your own signing identity; no keys or developer account are provided.

From the consumer root, install dependencies and bundle the RN application:

```sh
npm install
npm run bundle:harmony
```

The bundle must exist at `harmony/entry/src/main/resources/rawfile/bundle.harmony.js` before packaging. `oh-package.json5` records local absolute HAR inputs selected at generation. Preserve those input files and SHA256 receipts; replace the paths with your own artifact location when moving the project. The top-level RNOH override ensures the capability resolves the same RNOH version. The HAR's generated development lockfile is not a consumer lockfile; keep the independently generated consumer lock.

Use an installed DevEco environment to build (this example uses the standard macOS installation):

```sh
export DEVECO_CONTENTS=/Applications/DevEco-Studio.app/Contents
export DEVECO_SDK_HOME="$DEVECO_CONTENTS/sdk"
export JAVA_HOME="$DEVECO_CONTENTS/jbr/Contents/Home"
export NODE_HOME="$DEVECO_CONTENTS/tools/node"
export PATH="$JAVA_HOME/bin:$NODE_HOME/bin:$DEVECO_CONTENTS/tools/ohpm/bin:$PATH"
export RNOH_C_API_ARCH=1
cd harmony
ohpm install
node "$DEVECO_CONTENTS/tools/hvigor/bin/hvigorw.js" --mode module -p product=default -p module=entry@default -p buildMode=debug assembleHap --no-daemon
```

The HAP is `entry/build/default/outputs/default/entry-default-unsigned.hap`. Reuse SDK and dependency caches. Do not add another complete framework checkout or private node_modules copy to an evidence directory.

`PackageProvider.ets` registers the ETS factory; native `PackageProvider.cpp` registers the capability's C++ delegate. Both are required. The page passes its resource bundle directly to `RNApp.jsBundleProvider`; loading it inside `onSetUp` without a provider can finish before RNApp subscribes and leave the surface hidden. `RNOH_APP_DIR` must be explicit in CMake so the RNOH headers do not shadow the standard `assert.h`. No application-specific native module or code generator is required for this shell.

The host declares `GET_NETWORK_INFO`. The RN screen uses the installed JS observer and native state events. Building a HAP does not validate initial snapshot, disconnect/reconnect, event ordering, disposal or reload. Install and run with your own signing setup and record those checks separately. Unknown is a valid initial state; network availability does not establish server reachability.

When generated with `--lifecycle-har`, this shell also registers `FoundationLifecyclePackage` / `foundation::lifecycle::LifecyclePackage`. Ability callbacks, real window-stage events and page attachment all call the same HAR `HostLifecycle`. No owner maps or lifecycle state implementation are copied. Keep the top-level RNOH override and independent consumer lock when consuming this additional binary HAR. Without the option, the original Connectivity-only shell remains unchanged. The default JS page is still the Connectivity sample; a Lifecycle page requires its own exact installed SDK dependency.

Paired `--security-har` / `--files-har` inputs optionally add the public Security and Files packages to both native registration layers. The top-level NativeFiles override resolves Security's exact binary dependency. No implementation or Boot/Session/authority code is embedded. Security's independent default Error constructor is used; its factory is native-only. The bridge has eight methods, no release-realm claim. The Connectivity JS sample is unchanged; a Security page separately installs its SDK.
