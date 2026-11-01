# Changelog

## 0.1.0-next.6

- Pair exact first-party dependencies/optional peers with the NativeStorage .next.3 Android parsing fix. This package changes dependency metadata rather than implementation; rebuild and verify the actual consumed graph. Independent Harmony HAR coordinates remain unchanged.

## 0.1.0-next.5

- Update exact first-party dependency/peer coordinates for the NativeFiles Android stage-publication fix. Public API and platform implementation are unchanged in this package; native consumers must rebuild the matching dependency graph. Harmony HAR coordinates remain independent.

## 0.1.0-next.3

- Correct current installation coordinates and mark version-checked sections.
- Coordinate SDK/native exact peers at `.3`; Storage `.1` and Files `.0` stay pinned.
- Documentation and metadata only: implementation, protocol, stored bytes and
  public declarations are unchanged from `.2`. Actual OS behavior evidence
  remains the explicitly recorded `.2` runs; no additional `.3` OS run is claimed.

## 0.1.0-next.2

- Require native Security `.2` for the iOS leading-BOM preservation repair.
- Keep the `.1` SDK implementation, wire protocol and public declarations unchanged.
- Preserve `.1` archives and actual operating-system failure evidence.

## 0.1.0-next.1

- Prefer the optional native `executeEncoded` transport for all eight common
  operations. Printable-ASCII JSON crosses the RN bridge; native JSON restores
  original Unicode/NUL text before the existing operation executes.
- Validate bounded, exact-version responses and retain existing result checks.
  A failed or malformed encoded response never retries through the legacy bridge.
- Require native Security `.1` when that optional peer is installed. Other
  injected bindings and Harmony `.1` retain their correct legacy transport path.
- Preserve store causes, integrity error redaction and in-flight operation
  semantics. Native code and SDK must be upgraded together for the mobile fix.

## 0.1.0-next.0

- Publish the complete existing SDK as compiled ESM and TypeScript declarations.
- Add the separate mobile-only NativeReleaseRealmBinding declaration; existing
  adapter behavior and eight-method common binding stay unchanged.
- Preserve UTF-8 limits, namespace policy delegation, native error behavior,
  trusted-key copying, canonical integrity tags and in-flight promise semantics.
