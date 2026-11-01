# Changelog

## 0.1.0-next.4

- Pair exact first-party dependencies/optional peers with the NativeStorage .next.3 Android parsing fix. This package changes dependency metadata rather than implementation; rebuild and verify the actual consumed graph. Independent Harmony HAR coordinates remain unchanged.

## 0.1.0-next.3

- Update exact first-party dependency/peer coordinates for the NativeFiles Android stage-publication fix. Public API and platform implementation are unchanged in this package; native consumers must rebuild the matching dependency graph. Harmony HAR coordinates remain independent.

## 开发中（未发布）

- 增加 failureAuthority(scopeKey)，严格校验原生 exact failed tuple 与 ACK；缺少新原生桥时拒绝，不用布尔值或失败计数替代证明。

## 0.1.0-next.1

Pin the NativeBoot .1 optional peer for hosts using the native Session gate; JavaScript API is unchanged.


## 0.1.0-next.0

First versioned public delivery of the complete existing Boot JS coordinator: all eleven binding methods, eight factory entries, scoped cancellation and durable health acknowledgement. Move release journal types/validation to the exact public release-contracts dependency while retaining original function behavior and error identities. No native code, persistent record format or OS compatibility change.
