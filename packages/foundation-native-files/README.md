# @foundation/native-files

Native-only FoundationFiles bridge for bounded small files, installation
metadata/directory transactions and process locks. It retains each platform's
existing filesystem, handle grammar and durability behavior. No JS root entry.

Internal debug namespace deletion is disabled by default and can only be enabled
through trusted native configuration before use. JavaScript cannot change it.
Android depends on the exact native Storage package for its shared commit/JNI
primitives. iOS and Harmony preserve their native OS implementations.

Root, file handles, size limits, lifecycle and failure semantics are documented
in the platform guides. Build acceptance and real-device acceptance are separate.

The current Android/iOS development version also exposes the native-only
`FoundationDebugModuleStoreV3`, `FoundationModuleLockLeaseV3` and
`FoundationDebugModuleFilesGuardV3`. They provide the actual module lock/borrow,
bounded stage copy/hash/fsync/rename and physical cleanup used by Session V3's
Debug domain. The host supplies the real protected Session owner; a path or JS
boolean never grants access. A borrowed module lease pins its actual lock until
the copy finishes, avoiding recursive flock acquisition during installation.
Once a protected V3 Debug namespace is managed, generic Files rejects its raw
paths, including case aliases and queued late writes. Private lease/guard
headers are not public CocoaPods interfaces. Complete Debug device qualification
and the next versioned SDK are still pending; Harmony keeps its existing path.
