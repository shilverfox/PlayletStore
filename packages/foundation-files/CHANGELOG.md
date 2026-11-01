# Changelog

## 0.1.0-next.3

- Pair exact first-party dependencies/optional peers with the NativeStorage .next.3 Android parsing fix. This package changes dependency metadata rather than implementation; rebuild and verify the actual consumed graph. Independent Harmony HAR coordinates remain unchanged.

## 0.1.0-next.2

- Update exact first-party dependency/peer coordinates for the NativeFiles Android stage-publication fix. Public API and platform implementation are unchanged in this package; native consumers must rebuild the matching dependency graph. Harmony HAR coordinates remain independent.

## 0.1.0-next.0

- First public version of existing FileService and `/native` adapter as compiled
  ESM/declarations, without copying implementations into business apps.
- Preserve namespace, protected release-artifact, quota, bounded base64 and
  temporary-file cleanup behavior. Native implementation is separately versioned.
