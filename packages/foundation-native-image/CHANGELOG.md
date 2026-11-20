# Changelog

## Unreleased (Session Lite P3b)

- Allow trusted native composition to install the portable Image producer and native view while preserving explicit legacy lifecycle delegation.

## 0.1.0-next.5

- Pair exact first-party dependencies/optional peers with the NativeStorage .next.3 Android parsing fix. This package changes dependency metadata rather than implementation; rebuild and verify the actual consumed graph. Independent Harmony HAR coordinates remain unchanged.

## 0.1.0-next.4

- Update exact first-party dependency/peer coordinates for the NativeFiles Android stage-publication fix. Public API and platform implementation are unchanged in this package; native consumers must rebuild the matching dependency graph. Harmony HAR coordinates remain independent.

## 0.1.0-next.2

Add Harmony durable identity cleanup and trusted native Session provider; native-security supplies protected metadata. Existing Android/iOS formats are retained.


## 0.1.0-next.1

- Update exact shared Storage dependency to 0.1.0-next.1 for the independent native file primitive; Image native implementation remains unchanged.
- Harmony Image HAR retains its independently recorded 0.1.0-next.0 version.

## 0.1.0-next.0

- Extract existing image implementations into independent Android/iOS/Harmony
  libraries; keep each platform's existing bridge protocol and persistence format.
- Separate shared mobile storage primitives into an exact versioned dependency.
- Add trusted native host configuration with a default HTTPS transport policy.
- Harmony does not gain mobile token/identity cleanup parity through extraction.
