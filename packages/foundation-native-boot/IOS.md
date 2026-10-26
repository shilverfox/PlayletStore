# iOS NativeBoot 接入

<!-- foundation-current-packages:start -->

```sh
npm install --save-exact @foundation/native-boot@0.1.0-next.0
```

<!-- foundation-current-packages:end -->

使用团队私有源或冻结 tarball，再正常执行 CocoaPods 安装。`FoundationNativeBoot.podspec` 编译完整 `ios/FoundationBoot.mm`，公开 `FoundationBoot.h` 和 `FoundationBootConfiguration.h`；系统依赖为 Foundation/UIKit/Security 与 React-Core。npm 的其他平台依赖不应被虚构为本 Pod 的代码依赖。

标准 RN autolink 只注册 `FoundationBoot` 桥。宿主须在创建 RN/首个 realm 前配置可信原生 preflight，接着执行原来的 early `beginHostBoot`。示例原生适配器：

```objc
#import <FoundationNativeBoot/FoundationBoot.h>
#import "YourExistingEnrollmentGate.h"

FoundationConfigureNativeBootPreflight(^{
  YourExistingEnrollmentPreBootCheck();
});
NSDictionary *snapshot = [FoundationBootLedger beginHostBoot];
```

回调代表宿主原有准入服务，不是空的默认实现。配置只能由可信原生初始化；无 JS setter。相同 block 可幂等提交，不同 block 拒绝；首次使用时缺配置会冻结不可用。每次进入原 Boot 锁边界时，仍在 NSRecursiveLock → `state.lock` OS 锁之后、任何 BootRead/Keychain/安装 marker 工作之前调用该回调。必须同步完成，不得重入 Boot、异步放行或反转 Boot → Session 锁顺序。Session authority 和 CandidateEnrollment 实现仍由宿主持有，不随此包复制或重新实现。

ObjC `FoundationBootLedger`、`FoundationBoot` 类名保持，进程中只有一套 static memory/mutex/realm 状态。旧宿主头可只转发公共头，旧 `.mm` 必须从宿主 Sources 中移除。保留全部 11 个桥方法与原生 `withSessionGate`、`prepareReload`、`retryHostBoot:error:`、两种恢复控制器入口。恢复按钮授权仍取真实 BootMemory；文案输入不能授权重试。`getState` 的 realm 附着、串行 RN method queue、健康/取消日志与 ACK、15 秒 deadline、原 `E_BOOT` 和错误屏蔽行为保持。

状态继续位于 Application Support 的 `foundation-boot`（排除备份），以及同父目录 `foundation-boot-installation.id`。Keychain service 继续由 `foundation.native.boot.hmac.v1.<mainBundleId>` 和原 marker/受限旧 key 发现规则决定，account 为 `state`，使用 `WhenUnlockedThisDeviceOnly`。HMAC 输入仍为 `foundation-native-boot-v1\0mainBundleId\0payload`，binary ID 仍读取主 bundle 版本与真实可执行文件属性，不使用 Pod bundle 身份。

保留原 payload/tag envelope、schema1、修订号、水位/补字段规则、文件权限、fsync/rename 与 3 秒 OS 锁。不通过清理、删除 Keychain、重新安装或伪造历史回退。当前源码/受控 native ports 的结果与独立 Pod/完整宿主构建、同 App 身份旧数据升级及真实 OS 验收分别记录；安装本包不等于已通过这些运行验证。
