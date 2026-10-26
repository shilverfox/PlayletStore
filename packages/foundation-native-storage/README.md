# @foundation/native-storage

Native-only implementation dependency for Foundation Android and iOS libraries.
There is no JavaScript root entry and no RN module registration. Applications
install the exact npm version and link its Android library / local iOS Pod.

This package owns the shared recoverable metadata commit implementation. It does
not create Session identities, select accounts, or provide credential access.
Callers continue to hold the domain lock, validate payloads, and supply protected
anchors and crypto adapters. Existing persistent paths and formats are preserved.

Platform integration and acceptance boundaries are recorded in the Foundation
native image integration guide. Harmony Image currently uses its existing cache
policy and does not consume an empty storage HAR.

## Platform integration

- [Android](ANDROID.md)
- [iOS](IOS.md)
