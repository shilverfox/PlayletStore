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

- Preserve leading U+FEFF in all iOS wire JSON string tokens and credential reads.
  Actual Foundation JSON/UTF-8 decoding stripped this character in `.1`.
- Apply a temporary ASCII prefix during standard decoding, then remove exactly
  that prefix before strict field validation and the existing operation.
- Keep protocol version 1, encrypted bytes, keys, services and queue semantics.
  Android and Harmony native implementation sources remain unchanged from `.1`.

## 0.1.0-next.1

- Add a bounded, strictly validated `executeEncoded` ASCII-JSON transport on
  Android/iOS. Actual RN direct/map strings truncated NUL-bearing inputs; native
  decoding restores the text before invoking the existing operation once.
- Retain the original nine mobile methods, algorithms and operation queues.
  Claim/release authority is not exposed through the new generic transport.
- Repair Harmony credential plaintext decoding with `decodeToString`. Actual
  API23 `decodeWithStream` changed embedded NUL characters into spaces.
- Preserve existing ciphertext layout, version marker, aliases, AAD and keys.
  Harmony's complete old ciphertext can be read without rewriting or rotation.
  Text already truncated before an old mobile write cannot be reconstructed.
- Older binaries retain their original bridge/decoder limitations after downgrade;
  this repair does not change those binaries or claim the defects are fixed there.

## 0.1.0-next.0

- Extract complete Android/iOS/Harmony Security implementations into versioned
  native libraries; Android namespace changes and iOS source bodies preserved.
- Preserve application-derived key domains, paths, encrypted record formats,
  reserved namespace differences and mobile-only claimReleaseRealm behavior.
- Keep one exported Harmony helper identity and serial queues for reverse native
  callers; use explicit trusted error factories to retain old host error identity.
- Consume public NativeStorage/NativeFiles dependencies without host source links.
