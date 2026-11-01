# @foundation/files

Versioned small-file service and native binding adapter. The root entry exports
FileService, namespace/path validation and quota errors; `/native` exports the
base64 adapter and NativeFileBinding contract. Both are pure JavaScript ESM with
published declarations; bindings are injected without importing React Native.

For the native backend install `@foundation/native-files@0.1.0-next.3` and its
Android Storage dependency and follow the platform guides. The native peer is
optional because custom FileAdapter implementations are supported. This SDK does
not install a provider, create Session credentials or enable internal cleanup.

FileService preserves per-instance namespace serialization, temporary write then
commit, quota accounting and protected release-artifact rules. These JS rules are
not an OS quota or a sandbox for untrusted scripts. Native file operations retain
their own path, symlink, size and commit checks. Native installation metadata/OS
locks expose a broader separate bridge contract and are not silently added to
the small-file interface.

The native adapter bounds individual data at 1 MiB. Use the native HTTP controlled
staging APIs for large transfers; the complete native Files bridge owns install
metadata/directory transactions and locks. Module lifecycle must release resources
and retain each platform's durability/locking differences.

`NativeInstallationFileBinding` describes the 16 common bridge methods, separately
from the six-method adapter. `NativeFileInspectionBinding` is a separate contract:
Harmony exposes inspection on Files, Android/iOS currently expose it on Security.
Compose the actual inspector when building an installer; do not assume every
platform's FoundationFiles module owns `inspectFile`.
