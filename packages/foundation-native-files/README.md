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
