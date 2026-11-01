# Changelog

## 0.1.0-next.4

- Pair exact first-party dependencies/optional peers with the NativeStorage .next.3 Android parsing fix. This package changes dependency metadata rather than implementation; rebuild and verify the actual consumed graph. Independent Harmony HAR coordinates remain unchanged.

## 0.1.0-next.3

- Update exact first-party dependency/peer coordinates for the NativeFiles Android stage-publication fix. Public API and platform implementation are unchanged in this package; native consumers must rebuild the matching dependency graph. Harmony HAR coordinates remain independent.

## 开发中（未发布）

- Android/iOS 增加原生显式启用的 scoped failure journal 与 prepare/read/ACK 桥；原有 V2 默认不写新增字段，不以计数猜测具体失败票。
- 增加原生-only release 启动 gate，复用既有 Boot 锁、真实票和截止时间；健康确认后允许当前启动继续加载懒加载分块，拒绝历史、被替代、取消及失败的启动。
- iOS 提供 Foundation-only C 配置入口，避免宿主策略头依赖 React/UIKit。

## 0.1.0-next.1

Add Harmony native-only atomic Session transaction gate on the authenticated Boot ledger and existing OS lock. RN bridge and Android/iOS storage identities are preserved.


## 0.1.0-next.0

- Extract the complete Android/iOS/Harmony Boot ledger and eleven-method bridge
  into an independent native source package.
- Preserve existing storage/crypto domains, recovery and release journal rules.
- Keep trusted enrollment preflight and host identity policy in native adapters;
  do not introduce a JS configuration setter or a replacement Session authority.
- Record source tests, native builds, external consumption and OS recovery as
  distinct verification scopes.
