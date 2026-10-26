# Changelog

## 0.1.0-next.1

- Move the unique Android no-replace rename JNI primitive into this library and its own foundation_storage shared library; retain original syscall/error semantics.
- Existing iOS storage/crypto implementation is unchanged.

## 0.1.0-next.0

- Extract shared Android commit/file primitives and iOS commit/crypto primitives
  into a versioned native implementation dependency.
- Preserve existing persistent formats, cryptographic ABI and caller-owned locks.
- Native build, installed consumer and device verification are recorded separately.
