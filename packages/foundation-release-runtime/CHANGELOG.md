# Changelog

## 0.1.0-next.21

- Pin NativeSession17. Release runtime behavior is unchanged; no new device qualification is implied.

## 0.1.0-next.20

- Pin native Session16. Release behavior is unchanged; no new runtime qualification is implied.

## 0.1.0-next.19

- Pair the exact NativeSession .next.15 pure-envelope transformation optimization; preserve public protocol and native deadlines.


## 0.1.0-next.18

- Update exact native Session compatibility pins for the Android origin decode and ASCII validation optimization; runtime qualification remains separate.

## 0.1.0-next.17

Pair the exact NativeSession .next.13 dependency/optional peer. JavaScript implementation, declarations and lifecycle budgets remain unchanged; rebuild the consumed native dependency graph.

## 0.1.0-next.16

Add optional createReleaseNativeIOV3 controlTimeoutMs, captured once and restricted to safe integers 1..60000. Undefined omits timeout overrides and preserves the existing provider/client defaults; explicit values apply equally to the control-plane provider and request. Native transfer/download/upload60s, execution/NativeBoot15s, authorization and raw cancellation settlement are unchanged. This option does not qualify OTA success.

## 0.1.0-next.15

Pair the exact NativeSession .next.12 dependency. JavaScript implementation, declarations, execution clock placement and real-settlement disposal are unchanged. The independent NativeBoot 15-second deadline is unchanged; this dependency pairing is not OTA health qualification.

## 0.1.0-next.14

Pair the exact NativeSession .next.11 dependency. Retain the existing JS clock placement and real-settlement disposal behavior; JavaScript implementation and declarations are unchanged. The independent NativeBoot 15-second deadline is not extended or reset, and OTA health is not qualified by this dependency update.

## 0.1.0-next.13

Start the JS execution permit and health clock only after complete launch preparation, the actual native begin reply and fresh policy validation. Keep the independent native Boot 15-second deadline unchanged: it is not extended or reset. Disposal owns delayed native begin and real outcome/started/pending/installer/local settlement before finally closing shared NativeIO. Bounded phase diagnostics preserve the existing public DTO/declarations. System OTA health remains unqualified.

## 0.1.0-next.12

Pair the exact NativeSession .next.10 dependency. JavaScript implementation and declarations are unchanged; ModuleRuntime remains .next.3 and this metadata update is not an OTA qualification.

## 0.1.0-next.11

Pair the exact ModuleRuntime .next.3 dependency. Release implementation and declarations are unchanged; this dependency update does not establish OTA execution or health.

## 0.1.0-next.10

Pair the exact NativeSession .next.9 dependency after the quote branch withdrawal. JavaScript implementation and declarations are unchanged; no release or OTA qualification is implied.

## 0.1.0-next.9

Pair the exact NativeSession .next.8 dependency. JavaScript implementation and declarations are unchanged; no release or OTA qualification is implied.

## 0.1.0-next.8

Pair the exact NativeNetwork .next.5 dependency. Release orchestration, signatures, native health/ACK and public interfaces are unchanged; package pairing is not new OTA runtime qualification.

## 0.1.0-next.7

- Pair exact first-party dependencies/optional peers with the NativeStorage .next.3 Android parsing fix. This package changes dependency metadata rather than implementation; rebuild and verify the actual consumed graph. Independent Harmony HAR coordinates remain unchanged.

## 0.1.0-next.6

- Pair exact ModuleRuntime .next.2 while preserving existing Release interfaces and three-argument health consumers; no new native Release or OTA runtime qualification is claimed.

## 0.1.0-next.5

- Update exact first-party dependencies/optional peers for NativeHTTP .next.3 and its matching Session/network graph. This package does not add public API or alter platform behavior; native consumers must rebuild. Harmony HAR coordinates remain independent.

## 0.1.0-next.4

- Update exact first-party dependency/peer coordinates for the NativeFiles Android stage-publication fix. Public API and platform implementation are unchanged in this package; native consumers must rebuild the matching dependency graph. Harmony HAR coordinates remain independent.

## 0.1.0-next.3

- 精确依赖 NativeSession `0.1.0-next.4`；公开 Release JS、声明与协议不变。

## 0.1.0-next.2

- 精确依赖 NativeSession `0.1.0-next.3`；公开 Release JS 行为、声明与协议不变。

## 开发中（未发布）

- 原生脚本执行与 Debug 共用 ModuleRuntime 路由，保留文件 owner、当前启动和退役检查，拒绝未知受控文件默认执行。

- 将 V3 文件／受控下载／同步执行适配移入公开 native-io-v3 子入口；原生桥与 ScriptManager 显式注入，主工程保留薄委派，关闭等待真实原生 drain。

- 新增无 React 依赖的公开 host-controller：签名组合下载／安装、多模块加载、原生健康与失败 outbox、策略撤销和真实异步任务收尾复用既有 SDK。完整已验组合的版本图用于依赖安装，协议 3 缺实际生产端口或失败 authority 时拒绝，无旧桥回退。

- native-installer 增加显式受控下载工厂，与旧原生桥接线互斥；每文件独立 grant、取消及迟到工厂关闭沿用真实安装事务，无失败回退。

## 0.1.0-next.0

将现有完整实现改为公开版本依赖与显式子入口；保留原安装、恢复和发布算法。
