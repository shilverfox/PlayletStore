# Changelog

## 0.1.0-next.3

- Update exact first-party dependencies/optional peers for NativeHTTP .next.3 and its matching Session/network graph. This package does not add public API or alter platform behavior; native consumers must rebuild. Harmony HAR coordinates remain independent.

## 0.1.0-next.1

Pin the NativeHTTP .1 optional peer; publish the fenced transport through versioned public package imports.


## 0.1.0-next.0

- Publish existing request/download/upload adapters as compiled ESM and types,
  with an exact dependency on the shared Network SDK.
- Extract the complete native fenced Session provider from the host into the
  explicit `/fenced` entry, preserving Zod validation and identity serialization.
- Public Session metadata/provider types do not depend on host source files.
- Preserve v1/v2 differences, cancellation and durable retirement semantics.
