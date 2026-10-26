# Native Boot for Harmony

独立 HAR 提供同一个 `BootCoordinator`、`FoundationBoot`、完整 BootPolicy 与 RNOH ETS／C++ 注册。宿主旧文件只重导出此实现，不持有另一份静态状态、队列、密钥或 ledger。

<!-- foundation-current-packages:start -->

当前原生包：`@foundation/native-boot@0.1.0-next.1`。

OHPM 依赖：`@foundation/native-security@0.1.0-next.3`。

<!-- foundation-current-packages:end -->

RNOH 依赖固定为 `@rnoh/react-native-openharmony@0.84.4`。先配置团队可访问的 OHPM 源，或使用已核验的二进制 HAR 及顶层显式 overrides；不要把开发机生成的私有 oh-package-lock 当成消费者依赖配置。当前源码接线不等于 HAR／HAP 构建或设备验收完成。

原生 Ability 在 RN 创建前调用：

```ts
import {
  BootCoordinator,
  FoundationBootPackage,
} from "@foundation/native-boot";

const state = await BootCoordinator.begin(this.context);
```

`begin` 的可选第二参数是可信原生 `SecurityErrorFactory`。缺省使用 NativeSecurity 的原错误工厂；原宿主明确传原 `hostSecurityErrorFactory` 保持既有错误对象身份。仅第一次初始化捕获，后续调用复用已建立的协调器，不替换安全实现。该参数没有 JS 桥方法。不要从 JS 模块、链接、远程配置或本地普通 KV 决定密钥域／工厂。

ETS `FoundationBootPackage` 只注册 `FoundationBoot`。C++ 使用导出的 `src/main/cpp/FoundationBootPackage.h`，注册 `foundation::boot::BootPackage`；两层各一次，移除宿主聚合包的同名模块。Ability、RN 模块、ReleaseRealm 和原生恢复入口必须引用同一 HAR。

完整 11 个异步方法保留：`getState`、`markHostReady`、`beginRelease`、`markRelease`、`beginReleaseScoped`、`cancelRelease`、`getPolicyCancellation`、`ackPolicyCancellation`、`prepareReleaseHealth`、`getReleaseHealth`、`ackReleaseHealth`。后七项不能省略为只支持最初四个方法的接口。

存储继续使用 `context.filesDir/foundation-boot/ledger.json` 与 `ledger.lock`；schemaVersion1、封装 payload/tag、revision、二进制身份、host/release 失败计数、pending health/cancellation journal、锁超时、NOFOLLOW、fsync/rename 和启动时钟检查保持原实现。NativeSecurity 的同一个 `HuksStateSeal(bundleId, true, factory)` 使用 Boot 专属 alias 和 AAD；不能换成 generic JS seal。错误、缺失密钥、损坏记录或不确定恢复保持不可用，不清空历史或重新铸造身份。

此 HAR 不提供 Session。鸿蒙当前没有原生 Session fence 服务，HTTP 的 `E_SESSION_UNAVAILABLE` 仍成立。ReleaseAuthority 的安装身份／水位／HUKS 域和具体 RNInstance／HostLifecycle 准入仍由现有宿主模块拥有，不能用本包替代它们。

当前主工程 SDK 配置为 compile／target API24，最低系统设置不代表已验证的 OS 支持范围。源码回归执行实际 ETS，OHOS／HUKS／锁端口有明确替身；HAR 编译、外部二进制消费、真实 HUKS、同安装旧数据恢复和设备运行须分别记录，不能由源码测试推断。
