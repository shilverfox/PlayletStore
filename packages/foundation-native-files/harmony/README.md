# Harmony native Files HAR

`@foundation/native-files@0.1.0-next.0` contains the existing Harmony Files implementation as an independent native-only HAR. Tested build dependency is RNOH0.84.4 / Harmony SDK API24. It imports OHOS filesystem/statvfs/crypto/util and RNOH; it has no dependency on the HTTP library, host application classes, Debug loader, Boot or Session stores.

## Host integration and trusted policy

Declare this HAR/source module in OHPM with the host's locked RNOH version/override. Add `FoundationFilesPackage` from `Index.ets` to the ETS package provider. Its native constructor is `(RNPackageContext, FilesBuildPolicy?)`; policy is `{production,debug,internal}` copied from compiled host configuration. Default initialization is production with both debug switches false. `clearDebugNamespace` permits cleanup only when production=false, debug=true and internal=true. No bridge method changes this policy. Internal native callers that instantiate the class directly for debug cleanup must explicitly pass their compiled policy; normal filesystem callers can use strict defaults.

Add `foundation::files::FilesPackage` from installed `src/main/cpp/FoundationFilesPackage.h` to the C++ package provider and include that installed directory in the rnoh_app target. Link the existing RNOH target; no Files-specific shared library is necessary. Remove the old host ETS factory/C++ method table. The compatibility host FoundationFiles file may re-export this class; it must not copy/subclass it or provide a second bridge registration.

## Existing contract

The bridge remains `FoundationFiles` with 17 methods: clearDebugNamespace, listChildren, acquireModuleLock, releaseModuleLock, writeBase64, readBase64, remove, commit, list, freeBytes, mkdir, removeTree, moveDirectory, readText, writeTextAtomic, fileUrl, inspectFile. The existing parameters/results and error codes/messages remain. The class also exposes native-only root/target/syncParent; these helpers are deliberately absent from the C++ RN method table.

The implementation retains private `filesDir/foundation`, `filesDir/foundation-locks`, path component/ancestor checks, symlink rejection, NOFOLLOW opens, bounded base64/text/files, staged install/move rules, metadata allowed paths, temporary-file cleanup and fsync ordering. Module locks retain native tryLock/unlock, timeout/contention codes, owner tokens and disposal behavior including attempting every held descriptor when an earlier unlock/close fails. FoundationFileError owns code/message independently of HTTP.

Packaging does not add stronger cross-process filesystem transactions, lock ownership to every file operation, write-generation fencing, file-URI revocation, or blanket rejection of every file operation after module disposal. Existing lifecycle and commit semantics are preserved. Host tests using explicit lock ports do not prove kernel locking; separate real-host flock regressions do not constitute Harmony device acceptance.

## HTTP and internal callers

The existing host HTTP adapter imports this canonical library class and keeps its staging-only restriction and private upload snapshot root. The library does not import TransferFilesAccess or HTTP errors. Internal BundleRuntime explicitly supplies compiled policy to retain its debug cleanup path; the production host has no such authority.

## Source build and verification

Add the source module as foundation_native_files, apply target default to the workspace's required products, then use the existing official DevEco SDK/JBR/bundled Node and shared OHPM cache:

```sh
ohpm install
RNOH_C_API_ARCH=1 node "$DEVECO_CONTENTS/tools/hvigor/bin/hvigorw.js" \
  --mode module -p product=default -p module=foundation_native_files@default \
  -p buildMode=release assembleHar --no-daemon
```

Validation includes a real HAR, existing production/default HAPs, a separate new-identity HAP installed from the binary HAR, actual-source file/lock/lifecycle regressions and build-input inventory coverage. Evidence is under artifacts/foundation-v2/native-files-harmony. No device, signing, deployment or formal publication is performed by these build checks.
