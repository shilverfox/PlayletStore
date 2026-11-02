# @foundation/native-deeplink

`0.1.0-next.11` 提供 DeepLink/Inbox 的原生存储、恢复、迁移与进程内所有权实现。主 App 已改为显式 Gradle／静态 Pod 依赖，原宿主 25 份 Android、47 份 iOS 核心副本已移除；禁止同时链接两份实现。

| 平台             | 范围                                                                  |
| ---------------- | --------------------------------------------------------------------- |
| Android          | 原生 Kotlin 库，namespace `org.foundation.deeplink`；显式 Gradle 接线 |
| iOS              | 原生 Objective-C facade，Swift/ObjC++ 私有核心；静态 Pods 链接        |
| HarmonyOS / 鸿蒙 | **不支持**，没有 HAR、harmony 目录或替代实现                          |

不提供 JS 入口、RN 桥、TurboModule、codegen spec 或 ReactPackage。它不会接收 URL、注册路由、自动初始化或实现完整的 JS Inbox provider。`nativeOnly` 也不意味着依赖树没有 RN：Android Session 的现行依赖闭包仍包含 RN。

## 依赖与接入边界

本候选精确依赖 `@foundation/native-session@0.1.0-next.13` 和 `@foundation/native-storage@0.1.0-next.3`。Android Gradle 依赖对应的 Session/Storage 项目；iOS Pod 依赖 `FoundationNativeStorage = 0.1.0-next.2`。

主 App 的 settings.gradle/app 依赖与 Podfile 显式引用本库，iOS App 导入公开模块。Android autolinking 为 null；独立消费者需显式接 Gradle 项目，或使用包含本库的 Foundation 薄壳生成器。不要再将核心源码加入 App 的 Xcode Sources。

iOS 支持现有宿主默认的静态 Pods 方式。Storage 的既有内部 `FSSessionCrypto` ObjC ABI 不能从独立动态库导出，因此 **动态 `USE_FRAMEWORKS` 不支持**；不能靠扩大 Storage 可见性或复制其实现绕过这一限制。独立 host 测试将 Storage 与 DeepLink 分别编译成静态归档后链接外部 consumer；这不替代 P3 的 iOS App 构建与同安装升级验收。

## 原生 facade

所有操作都是显式调用。构造 facade 不触碰存储；宿主应根据已有状态机选择操作，以下语句不是每次启动都应执行的序列。

```kotlin
import org.foundation.deeplink.NativeInbox

val inbox = NativeInbox.forApplication(application)
// 仅在业务明确要求初始化/恢复引导时调用：
val receipt = inbox.initializeOrResume()
// 需要建立初始 head 时单独调用，不被 initialize/load 自动触发：
inbox.seedInitialHeadOrResume()
val snapshot = inbox.loadExisting()
// 原生调用方按当前格式/恢复阶段选择以下一个操作：
val legacy = inbox.recoverExistingV1()
val migrated = inbox.migrateExistingV2()
val recovered = inbox.recoverExistingV2()
```

Android 原生异常不被重写，原 E\_\* 错误消息继续传出。新增不可变 DTO 只提供完成元数据/版本/摘要/状态，不暴露 key、lease、owner、任意目录或 raw candidate 写入。

```objc
#import <FoundationNativeDeepLink/FoundationNativeDeepLink.h>

FDINativeInbox *inbox = [FDINativeInbox forCurrentApp];
NSError *error = nil;
FDINativeInboxSnapshot *snapshot = [inbox loadExisting:&error];
if (!snapshot) {
  // error.domain 与 localizedDescription 保留原 E_* 字符串。
  // 由宿主按原错误处理，不能清空存储或重新建库掩盖失败。
}
```

iOS 对应操作为 `initializeOrResume:`、`seedInitialHeadOrResume:`、`loadExisting:`、`recoverExistingV1:`、`migrateExistingV2:`、`recoverExistingV2:`。返回不可变 receipt/snapshot/observation；snapshot 只包含当前接口能提供的版本，不伪造 Android 才暴露的 frameHash。

新的 ObjC facade 将内部 C++/ObjC 异常映射到 NSError：原错误字符串保留为 domain 和 localizedDescription，数值 code 为 0；ObjC 异常名另存 `originalExceptionName`。私有核心中已有 NSError domain、异常语义和格式完全不变。除 facade 外的 24 个头均为 Pod 私有头；源码包可被阅读，不应将私有头当成公开契约。

## 兼容与验证

Android 核心类全名从 `com.boilerplate.*` 改为 `org.foundation.deeplink.*`，异常类名和堆栈随之变化。Context.packageName 仍取宿主应用身份；文件/目录、锁、AAD、密钥 alias、Keychain 标识、V1/V2 格式和显式错误码不变。iOS 类名、selector、C++ namespace 与 `@objc` 标识不变。旧格式支持没有删除。

源码仓库中的 `tests/parity.test.mjs` 比较宿主退出前提交 `70feedb` 的固定 SHA 清单：Android 仅允许 package/import 前缀变化，iOS 要求逐字节一致；并检查宿主核心副本不存在。`tests/android-module.test.mjs` 和 `tests/ios.test.mjs` 验证独立模块、外部 consumer 和私有边界，分别由 `FOUNDATION_NATIVE_DEEPLINK_ANDROID_TESTS=1`、`FOUNDATION_NATIVE_DEEPLINK_IOS_TESTS=1` 开启；通过仓库 `delivery:native` 入口运行。测试、向量和证据不进入 npm 包。

独立编译不宣称完成设备 KeyStore/Keychain、主工程、同安装数据升级或业务深链接入验证。这些仍属于后续切换阶段。
