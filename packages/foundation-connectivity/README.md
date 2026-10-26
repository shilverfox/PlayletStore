# @foundation/connectivity

版本 `0.1.0-next.1`。网络状态快照与事件观察，附独立平台绑定。原生抽取正在验收；包存在不代表三端设备已通过。

## 公开接口

从包根导入 `ConnectivityObserver`、`validateConnectivity`、`permitsPrefetch` 与公开类型。导出构建后的 ESM 和 TypeScript 声明，消费者不读取仓库 `src/`。

```ts
import { ConnectivityObserver } from '@foundation/connectivity';

const observer = new ConnectivityObserver(nativeBinding, eventSource);
const unsubscribe = observer.subscribe(observation => {
  // observation.kind 为 state 或 closed。
});
await observer.start();
unsubscribe();
observer.dispose();
```

`nativeBinding.getSnapshot({protocolVersion: 1})` 返回 Promise；`eventSource.addListener('FoundationConnectivity', listener)` 返回含 `remove()` 的订阅。绑定由应用使用其 RN／RNOH 实例注入，JS 包不导入宿主全局对象，也不自动创建原生实例。

## 状态与生命周期

状态字段精确为 `schemaVersion`、`realmId`、`sequence`、`connection`、`type`、`validated`、`expensive`、`constrained`。schemaVersion 为 1；realmId 标识当前绑定，sequence 为非负安全整数。

- connection：`connected`、`disconnected`、`unknown`。
- type：`wifi`、`cellular`、`ethernet`、`vpn`、`other`、`none`、`unknown`。
- validated：`yes`、`no`、`unknown`；expensive／constrained 为布尔或 null。
- disconnected 必须为 type=none，validated 不能为 yes。

`start()` 先订阅再读取快照，缓存快照竞争期间的事件；只接受同一 realm 中递增的序号。重复 start 复用同一次启动；dispose 幂等，结束订阅，后续 start 拒绝。终态为 `closed`，原因为 `disposed`、`unavailable` 或 `invalid`。监听器异常隔离；原生读取失败使 start 拒绝并结束观察。

原生模块／事件名均为 `FoundationConnectivity`。原生请求协议错误为 `E_UNSUPPORTED`，已关闭请求为 `E_DISPOSED`；各端错误传输形式由 RN／RNOH 桥接决定，JS observer 对启动失败统一发布 unavailable。

网络状态是提示。它不证明目标服务器可达，不自动重放请求。`permitsPrefetch` 仅在 connected、validated=yes、expensive=false、constrained=false 时返回 true。

## 平台配置与限制

| 平台 | 依赖及宿主职责 | 保留的差异 |
|---|---|---|
| Android | RN、系统 ConnectivityManager、ACCESS_NETWORK_STATE；注册库 ReactPackage | constrained=null，查询失败为 unknown |
| iOS | RN、Network.framework；通过 Pod 编译一份实现 | validated=unknown，回调与方法在主队列 |
| HarmonyOS | RNOH、系统网络 API、GET_NETWORK_INFO；接入 ArkTS 与 C++ 两层工厂 | constrained=null，销毁后拒绝旧异步刷新 |

Android 使用宿主 Android Context，iOS 使用系统 path monitor，Harmony 使用当前 RNOH TurboModule Context；没有安装身份或磁盘数据。框架版本、架构与设备通过范围以实际验收记录为准，不能从 peer 版本要求推导整个版本区间均已验证。

JS 接口在无 RN 的环境也可通过显式绑定使用，因此 RN peer 可选。注入测试只能证明 JS 逻辑。原生安装、系统事件、冷启动、关闭与重建需要分别在平台验收。

## 安装与升级

本地验证使用实际 npm tarball；组织发布后使用可自部署私有源的精确版本。Android、iOS、Harmony 的原生接线随包版本一同更新，再重新构建应用；只更新 JS bundle 不能替换原生库。

iOS 当前通过 npm 包中的 podspec 使用本地 `:path` 或 RN autolink，不提供独立远程 CocoaPods 源。podspec 的 `example.invalid` 是保留域占位，不是可下载仓库；发布独立 Pod 前必须配置真实来源并重新验证。

本版本不修改既有协议字段、安装身份、密钥或持久化格式。迁移时去掉旧实现的编译与重复注册，保留兼容入口，先通过旧宿主和独立消费者回归再删除兼容层。

本补丁修复同步适配器重入时的状态通知顺序；公开方法、状态字段与原生实现不变。原生 HAR 仍为已验收的 0.1.0-next.0，JS 补丁与原生制品版本分别追踪。新增私有投递字段不改变公开构造器或方法。
