# Changelog

## Unreleased (Session Lite P3a)

- Use the same encrypted identity root and atomic writer for Lite KV and scoped CAS, with authority-owned stream drain.

## Unreleased (local Session Lite P2a)

- Add explicitly selected Android protocol-4 Lite integration; existing default V3 exports and production selection remain unchanged. No release coordinate is published in P2.

## 0.1.0-next.3

- Optimize Android recoverable-commit canonical Base64 pure parsing while retaining exact accepted/rejected input semantics, budgets, fresh crypto/key access and recovery checks. Differential17072095 inputs and42 recovery cases cover the source fix; no public signature or iOS/Harmony implementation change is claimed.

## 0.1.0-next.1

- Move the unique Android no-replace rename JNI primitive into this library and its own foundation_storage shared library; retain original syscall/error semantics.
- Existing iOS storage/crypto implementation is unchanged.

## 0.1.0-next.0

- Extract shared Android commit/file primitives and iOS commit/crypto primitives
  into a versioned native implementation dependency.
- Preserve existing persistent formats, cryptographic ABI and caller-owned locks.
- Native build, installed consumer and device verification are recorded separately.
