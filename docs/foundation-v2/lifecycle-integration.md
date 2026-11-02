# Lifecycle 接入

R27 接入坐标以归档 [BOM](BOM.md) 为准；当前公开 API／可信初始化见[@foundation/lifecycle README](../../packages/foundation-lifecycle/README.md)。历史构建与运行段落只保留其原版本和资格，不自动作为 R27 全平台通过。

`@foundation/lifecycle@0.1.0-next.1` 提供编译 ESM／TypeScript 声明，精确依赖 `@foundation/core@0.1.0-next.0`。`@foundation/native-lifecycle@0.1.0-next.1` 提供完整 Android、iOS、Harmony 原生实现，没有 JS 根入口，也不依赖宿主、Storage、Session 或 Debug。两者分别版本化，更新原生库需要重建 App。

## RN 接入

在应用中安装精确版本和已有 RN 依赖，执行常规原生依赖安装及重建。桥的注册和事件名都为 `FoundationLifecycle`：

```ts
import { NativeModules, NativeEventEmitter } from "react-native";
import { LifecycleCoordinator } from "@foundation/lifecycle";

const native = NativeModules.FoundationLifecycle;
if (!native) throw Error("FoundationLifecycle native module is missing");
const lifecycle = new LifecycleCoordinator(
  native,
  new NativeEventEmitter(native),
);
const unsubscribe = lifecycle.subscribe((observation) => {
  // state / terminal；观察者异常不会中断其他观察者或资源清理。
});
await lifecycle.start();
const page = lifecycle.createScope(
  { moduleId: "feed", sessionId: "s" },
  "home",
);
page.register(stopPreview, { background: true, hidden: true });
page.setVisible(false); // 页面隐藏由业务路由实际回调驱动。
page.dispose();
unsubscribe();
lifecycle.dispose();
```

`start()` 先订阅后取快照，可重复调用；快照请求严格为 `{protocolVersion:1}`。原生返回 schemaVersion、processId、realmId、sequence、appState、event、timestamp 七个字段。相同进程内的原生模块实例共享 processId，各自拥有 realmId；读取快照不增加序号。协调器严格校验信封，忽略不同进程／realm 和过旧序号，非法事件终止观察。

资源策略是显式选择的 `background`、`lowMemory`、`hidden`。页面隐藏和 App 后台分别处理；`scope` 身份由模块、会话、页面组成，重复注册拒绝。进入后台的事件投递及资源清理作为同一串行步骤完成，重入事件排在当前步骤之后。初始化缓冲、待处理队列及单次同步重入处理均有 256 上限，超限以 `buffer-overflow` 终止，避免无限重入。不同异步事件不共用该单次预算。

关闭先建立 terminal 状态，再移除原生订阅并清理资源。释放与取消订阅幂等，关闭期间新订阅只收到 terminal；关闭后不接收晚到事件，也不能创建新 scope。`current` 保留最后状态供诊断，不能用于判断协调器是否仍存活。生命周期观察不能替代原生 Session／窗口／页面准入，也不授予后台执行权。

## 三端原生安装

Android 使用标准 RN CLI autolinking，导入 `org.foundation.lifecycle.FoundationLifecyclePackage`。已启用 autolinking 时不能再次手工注册。库不增加权限、Activity、Service、JNI 或网络配置。详见[Android 说明](../../packages/foundation-native-lifecycle/ANDROID.md)。

iOS 使用标准 `pod install`，由 `FoundationNativeLifecycle.podspec` 提供唯一实现。旧宿主源码和编译引用须移除，不能同时构建两个同名模块。它使用 UIApplication 进程通知，不负责 UIScene 窗口／链接路由，也不应由宿主重复合成通知。详见[iOS 说明](../../packages/foundation-native-lifecycle/IOS.md)。

Harmony `.3` 薄壳生成器通过 `--platforms harmony --lifecycle-har /absolute/lifecycle.har` 接入，同时提供既有 RNOH／Connectivity HAR 参数；具体安装和命令见[原生生成器说明](../../tools/native-consumer/README.md)。生成器保留 Connectivity 示例页面，业务或测试入口需另行接入公开 Lifecycle SDK。

Harmony 将实际安装包内的 authored Harmony 源构建为 HAR，由消费应用正常 OHPM 安装，并显式 override 到匹配的 RNOH HAR。ETS／C++ 各注册一次专用 Lifecycle package；Ability、window stage、page 的实际回调由薄壳适配到 HAR 导出的 `HostLifecycle`。`FoundationLifecycle` 与原生能力准入必须使用同一个 owner registry，不能复制类实现或安装两个版本。旧主工程 `FoundationHostServices.ets` 只转发此库和 AppInfo 的导出。详见[Harmony 说明](../../packages/foundation-native-lifecycle/harmony/README.md)。

Harmony 的 lease 同时绑定真实上下文、owner、stage、page 和 generation；代际变化在通知观察者之前同步撤销旧准入。不要用来自 JS 的对象或前台断言替代这些原生对象。OHPM 构建生成的 HAR 内锁文件可能含构建期相对路径；npm authored 发布白名单不包含该锁文件，二者应分别审查，消费必须以实际 OHPM 解析和外部构建证明。

## 平台差异和排障

SDK 资源清理依赖 JS 执行及原生事件投递，不能保证系统挂起 JS 时立即运行回调。原生窗口／页面／Session 准入须独立同步撤销；恢复后投递后台事件与后台期间即时执行，是两个不同的验收结论。

| 项目               | Android                       | iOS                         | Harmony                             |
| ------------------ | ----------------------------- | --------------------------- | ----------------------------------- |
| 状态来源           | React／Activity／进程状态回调 | UIApplication 通知          | Ability／stage／page 回调           |
| 销毁时 reload 事件 | 保留原有最终事件              | 不承诺该事件                | 不承诺该事件                        |
| 关闭边界           | 同步关闭并注销回调            | 原子关闭先于主队列清理      | 关闭桥监听；原生 owner 准入独立维护 |
| 错误               | 原有 RN reject code/message   | 原有 RN reject code/message | 保留 plain Error 文本               |

`E_UNSUPPORTED` 先检查请求是否严格只有 protocolVersion=1；`E_DISPOSED` 应创建新 realm 的绑定而不是复用已销毁对象。Harmony `E_BACKGROUND` 需核查真实 Ability／stage／page 接线和准入，不能在 JS 伪造前台。重复事件或序号回退需检查是否注册两个同名桥、是否混用了旧宿主实现与新库，以及观察的 processId／realmId 是否一致。

## 当前验证范围

- 严格 SDK 编译、完整 API 基线与真实 npm 白名单打包通过；原有 14 个 API 基线字节不变。
- 两个仓库外消费者安装真实 tarball，各自通过同一套 128 项回归和公开类型检查，Core 物理包身份唯一。它们使用明确的 native ports，不代替系统运行验收。
- 新库的 Android 实现仅改变 namespace，iOS h/mm 保留字节，Harmony 仅新增类型导出并保留原有完整状态与准入实现。原始源码哈希和差异分别归档。
- Android AAR、iOS Pod 双架构、Harmony HAR／主 HAP／三端仓库外薄壳均已实际构建。Android、iOS26.5、Harmony API23 真实 RN/Hermes 前后台、显式资源释放与关闭后晚到事件隔离通过；鸿蒙同安装进程冷启更换 processId／realmId。实际模块销毁与低内存仍按各自源码／ports 范围记录。
- 没有宣称真机、OS 内存压力、任意 RN／RNOH 组合、正式签名、长期包源或远程 runner 验收完成。

最终十八包经严格重建逐字节保持、SDK 两消费者各128项；本机临时包源完成十八包发布／读取与双完整消费者安装，测试状态已清理。鸿蒙 HTTP 后台记录恢复前台后才到达，但 JS 自身记录时间更早，不能用 HTTP 接收时间推断 JS 回调执行时间。主 base 的其他 legacy 仍用 Core/src，不声明主 App 所有 Core 类身份已统一。

本轮[主控验收](../../artifacts/foundation-v2/native-lifecycle/verification.json)、[移动运行](../../artifacts/foundation-v2/native-lifecycle/mobile/verification.json)、[鸿蒙运行](../../artifacts/foundation-v2/native-lifecycle/harmony/runtime-r3c/verification.json)及[可复跑工具](../../tools/runtime-acceptance/LIFECYCLE.md)分别记录。节点、源码 ports、实际编译、原生系统运行分别报告，重叠用例不累计。
