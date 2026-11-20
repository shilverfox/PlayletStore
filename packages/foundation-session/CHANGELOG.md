# Changelog

## Unreleased (Session Lite P3b)

- Unlock tri-platform (`android`, `ios`, `harmony`) Session Lite protocol 4 capability admission in `LiteCoordinator.open`, while continuing to reject unknown/empty platforms, non-4 protocol/storeSchema, or `singleProcess !== true`.
- Add the portable host Session snapshot/realm lifecycle and preserve the old exports. Lite requests expose only actual response headers; realm activation notifies subscribers after native completion.

## Unreleased (Session Lite P3a foundation)

- Add portable HostResources and identity ticket types for the staged Session Lite replacement; no durable Session receipt or fence guarantee.

## Unreleased (local Session Lite P2a)

- Add explicitly selected Android protocol-4 Lite integration; existing default V3 exports and production selection remain unchanged. No release coordinate is published in P2.

## 0.1.0-next.20

- Pin NativeNetwork6 / NativeSession17. JavaScript session behavior is unchanged; native cleanup runtime verification is pending.

## 0.1.0-next.19

- Pin the native Session diagnostic candidate16. JavaScript behavior is unchanged; Android GUI reload qualification remains open.

## 0.1.0-next.18

- Pair the exact NativeSession .next.15 pure-envelope transformation optimization; preserve public protocol and native deadlines.

## 0.1.0-next.17

- Update exact native Session compatibility pins for the Android origin decode and ASCII validation optimization; runtime qualification remains separate.

## 0.1.0-next.16

Pair the exact NativeSession .next.13 dependency/optional peer. JavaScript implementation, declarations and lifecycle budgets remain unchanged; rebuild the consumed native dependency graph.

## 0.1.0-next.15

Pair the exact optional NativeSession .next.12 peer. JavaScript implementation, declarations, sequencing and lifecycle budgets are unchanged.

## 0.1.0-next.14

Pair the exact optional NativeSession .next.11 peer. JavaScript implementation, declarations, real-settlement sequencing and existing lifecycle budgets are unchanged.

## 0.1.0-next.13

Pair the exact optional NativeSession .next.10 peer. JavaScript implementation, declarations and lifecycle budgets are unchanged.

## 0.1.0-next.12

Pair the exact optional NativeSession .next.9 peer after the quote branch withdrawal. JavaScript implementation and declarations are unchanged.

## 0.1.0-next.11

Pair the exact optional NativeSession .next.8 peer. JavaScript implementation and declarations are unchanged; rebuild the actual native consumer for the new native dependency.

## 0.1.0-next.10

Pair the exact NativeNetwork .next.5 dependency for retained raw-request settlement. Session implementation, public APIs, budgets, native tickets and ACK checks are unchanged.

## 0.1.0-next.9

- Dispatch native cleanup begin/complete and candidate admission domains sequentially under the shared native authority. Preserve tickets, current checks, budgets, all non-cancelled attempts and failure aggregation. Await raw native settlement after an observed timeout before dispatching another domain; a late reply cannot turn the original failure into a success or ACK. Public signatures remain unchanged.

## 0.1.0-next.8

- Pair exact first-party dependencies/optional peers with the NativeStorage .next.3 Android parsing fix. This package changes dependency metadata rather than implementation; rebuild and verify the actual consumed graph. Independent Harmony HAR coordinates remain unchanged.

## 0.1.0-next.7

- Update exact first-party dependencies/optional peers for NativeHTTP .next.3 and its matching Session/network graph. This package does not add public API or alter platform behavior; native consumers must rebuild. Harmony HAR coordinates remain independent.

## 0.1.0-next.6

- Update exact first-party dependency/peer coordinates for the NativeFiles Android stage-publication fix. Public API and platform implementation are unchanged in this package; native consumers must rebuild the matching dependency graph. Harmony HAR coordinates remain independent.

## 0.1.0-next.5

- optional NativeSession peer 精确配对 `0.1.0-next.4`；公开协调器 JS、声明与协议不变。

## 0.1.0-next.4

- 将 optional NativeSession peer 精确配对到 `0.1.0-next.3`；公开 JS 行为、声明与协议不变。

## 开发中（未发布）

- 原生 anonymous-only 模式允许无账号／无到期凭据的中断游客状态完成真实恢复；仍校验 cleanupPrevious，认证状态不得降为游客成功。
- V3 普通事务失回包时使用原 UUID 完整持久回复查询，保留 cleanupPrevious；未知不重发，持久查询拒绝恢复秘密。
- V3 增加独立有界 bootstrapTimeoutMs，覆盖能力协商、初始 attach、ensure、第一次恢复事务及原 UUID 查询；普通操作超时和 V2 行为不变。
- 新增公开 host-v3 内核，持有身份隔离的 Query／Network／Storage 与控制面子客户端；实际 Query 清理后才继续原生 ACK。
- ownDisposable 将发布 controller 等实际任务纳入 Host 退役，等待真实 drain；失败不会注销任务或产生清理确认。
- V3 ready 状态在本地凭据安装并退出 busy 后通知，订阅方可立即获取 Current；恢复已知失败保留显式登录入口。
- 增加显式 createV3：单次 attach 后 ensure、四域原生清理确认、Query settlement、候选 prepare/admit 与原有 commit。
- currentV3 返回完整的本地身份/fence 分派快照；unknown 仅查询原操作，不自动重放；缺恢复凭据要求显式重新认证。
- V3 刷新仅对原生规定的写入前认证拒绝走正常撤销；其他异常继续查询原 UUID，结果不明时保持阻塞。
- V2 create 保持原流程。四域实际 Host 接线、旧数据迁移与新版 SDK 封版仍在进行。

## 0.1.0-next.2

Pin optional NativeSession .1 for the Harmony lock-resource fix; JavaScript behavior and public wire types are unchanged.

## 0.1.0-next.1

Declare the optional native-session .0 implementation and Image .1 dependency. Session coordinators retain their public protocol and cleanup contract.

## 0.1.0-next.0

- 将原有 SessionManager、single-process 恢复器、完整 fenced-v2 协调器及存储／图片清理五个入口交付为 ESM 与 TypeScript 声明。
- 使用精确版本公开 Core、ScopedStorage 与 Image identity 依赖；保留原有协议、错误代码、持久化格式与协调器行为。
- 明确 JS SDK 与原生 Boot／Session authority 的交付边界，鸿蒙缺失原生围栏时保持不可用。
