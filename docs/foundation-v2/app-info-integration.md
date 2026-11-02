# AppInfo／Environment 接入

R27 接入坐标以归档 [BOM](BOM.md) 为准；当前公开 API／可信初始化见[@foundation/app-info README](../../packages/foundation-app-info/README.md)。历史构建与运行段落只保留其原版本和资格，不自动作为 R27 全平台通过。

更新：2026-10-31。应用信息与安装身份已有三端独立原生库及 Environment／AppInfo JS SDK；当前开发版本增加 Android／iOS 安装包构建身份读取。旧归档和新源码的能力、验证分开记录，整体整改仍在推进。

## 安装与职责

旧归档三包版本均为 `0.1.0-next.0`。NativeAppInfo 的 Android 实现精确依赖 `@foundation/native-storage@0.1.0-next.3`；当前开发版本的 iOS Pod 也精确依赖 Storage，以复用严格 JSON 解析；Harmony HAR 只依赖 RNOH。R27 坐标／BOM 已封存，旧归档不能视为包含新增方法。与其他首方包一同按经过验证的精确版本图安装，禁止保留第二份不同版本 Environment。

```sh
npm install --save-exact @foundation/environment@0.1.0-next.0 @foundation/app-info@0.1.0-next.2 @foundation/native-app-info@0.1.0-next.2
```

| 包                            | 责任                                                   | 入口                           |
| ----------------------------- | ------------------------------------------------------ | ------------------------------ |
| `@foundation/environment`     | 环境与端点白名单、公开 AppInfo 校验、namespace 编码    | 纯 JS 根入口                   |
| `@foundation/app-info`        | 原生信息严格校验、宿主可信 runtime／能力组合、错误映射 | 纯 JS 根入口，注入绑定         |
| `@foundation/native-app-info` | 各端系统信息、安装身份文件与锁                         | 无 JS 根入口，Gradle／Pod／HAR |

```ts
import { createAppInfoProvider } from "@foundation/app-info";
import { validateEnvironmentConfig, namespace } from "@foundation/environment";
const provider = createAppInfoProvider(nativeAppInfoBinding, {
  runtimeId: hostBuildRuntimeId,
  capabilities: negotiatedNativeCapabilities,
});
const { appInfo, installationId } = await provider.getInfo();
const config = validateEnvironmentConfig(publicConfig, trustedHostPolicy);
const storageKey = namespace(config.environmentId, "feed", null);
```

`nativeAppInfoBinding` 必须来自已注册的真实 `FoundationAppInfo`。`runtimeId` 来自对应宿主构建，`capabilities` 来自实际能力协商；SDK 校验结构，不会验证这些声明本身可信。不要将业务 RN 模块自报的信息当成宿主身份。安装 JS 包不能替代原生注册，更新原生包需要重建并升级 App。

Environment 的 release 模式固定环境与完整端点集合，规范化后的 URL 必须与宿主白名单相同；禁止凭证、query、fragment，release 要求 HTTPS。internal 也只接纳明确列出的 HTTP／HTTPS 地址。namespace 是 JSON 身份编码，不是路径或授权机制。

## 安装身份及平台边界

原生请求保持 `{protocolVersion:1}`，返回 schemaVersion=1 的固定字段。安装身份为32位小写 hex，SDK 将它与冻结的公开 AppInfo 分开返回。版本／构建号、语言、时区、屏幕和系统版本来自正在运行的应用及各端系统 API，不来自基座示例包名。

| 平台    | 目录                                            | 备份                           | 保留的提交和锁行为                                                  |
| ------- | ----------------------------------------------- | ------------------------------ | ------------------------------------------------------------------- |
| Android | `noBackupFilesDir/foundation-app-info`          | 使用既有 noBackup 根           | FileChannel 锁、临时文件／sync、Storage replace、目录 fsync         |
| iOS     | `ApplicationSupport/foundation-app-info`        | 显式排除备份                   | O_NOFOLLOW、flock、O_EXCL 临时文件／fsync、link／unlink、目录 fsync |
| Harmony | `UIAbilityContext.filesDir/foundation-app-info` | 保留原平台策略，未新增备份排除 | 单调时钟3秒锁预算、单次32字节写／fsync、rename、目录 fsync          |

各端均保留 `identity.lock`、`installation.id` 与已有格式；读取合法旧身份不重写。损坏、符号链接或系统错误不能通过“重新生成一个ID”自行修复。锁、错误和提交原语没有被重写成同一实现，也不承诺任意设备崩溃后的新保证。

安装身份不是硬件ID、跨应用ID、账户ID或认证令牌；重装、清除应用数据和备份恢复可能影响它。业务存储与清理不能任意修改此目录。三端屏幕单位和系统字符串采用既有平台定义，不伪造等价值。

## 三端接线

Android 使用包内标准 RN CLI 元数据或显式 `FoundationAppInfoPackage`，二选一且只注册一次。显式 Gradle 接线必须包含 NativeStorage `.1`；独立库 namespace 为 `org.foundation.appinfo`。详见 [Android 包说明](../../packages/foundation-native-app-info/ANDROID.md)。

iOS 引用 `FoundationNativeAppInfo` Pod，移除宿主 Sources 中旧 `.mm`，保留一份 bridge class。当前依赖 React-Core／Foundation／UIKit 及精确 NativeStorage；界面相关系统信息仍在主队列读取。标准 RN 薄壳保留 Objective-C++／Codegen 的 C++ 运行时。详见 [iOS 包说明](../../packages/foundation-native-app-info/IOS.md)。

Harmony 安装独立二进制 HAR，ArkTS Package 与 C++ 方法表委托都接入；桥名保持 `FoundationAppInfo`，仅公开 getInfo 一个方法。HostServices 对旧导入转发，Lifecycle 等宿主服务没有搬进 AppInfo HAR。详见 [Harmony 包说明](../../packages/foundation-native-app-info/harmony/README.md)。

## 失败处理与修复

JS SDK 公开 `AppInfoError.code`：`unsupported`、`native-unavailable`、`invalid-native-info`。原生返回 `code=E_UNSUPPORTED` 才映射为 unsupported；Harmony 原实现仅通过 Error message 传递该标识时，保留旧 native-unavailable 映射，不将任意 message 当作可信错误码。

本轮真实 SDK／OS 测试发现旧 iOS 在身份文件为 FIFO 时，`open(O_RDONLY)` 会在 `fstat` 类型检查前阻塞。修复只为该读取添加 `O_NONBLOCK`，使原有常规文件检查快速拒绝；保留普通文件数据、目录、编码和提交原语。失败样本、修复后拒绝及文件未改写证据见 [修复记录](../../artifacts/foundation-v2/native-app-info/ios/fifo-minimal-fix.json)。这是单独确认的缺陷修复，不能描述成全部源码逐字节等价。

## 构建与验证

从干净 checkout 先执行根目录 `npm ci`、`npm run delivery:build` 和 `npm run delivery:check`。AppInfo 通过精确版本导入 Environment 编译入口，不能只构建原生 Pod／AAR 后省略 SDK 编译。主宿主尚有其他能力的源码兼容入口，完整仓库迁移未结束。

移动双端的旧 module-acceptance 构建指纹已纳入实际 SDK dist 和包 metadata，不能只修改输出再复用原构建身份。当前另有真实 Production 构建输入 profile，由 Gradle／Xcode 资源 hook 生成固定八字段 `native-runtime-compatibility.json`。新增 `readNativeRuntimeCompatibility(nativeBinding, platform)` 读取安装包内资源并冻结结果，不读写安装身份；Production App 使用该值，可额外配置相同 runtimeId 作为 pin。资源缺失、平台／profile／pin 不符直接拒绝。两个 profile 均只有 `build-inputs` 身份，不证明 ABI 或设备兼容；完整动态模块准入、加载和健康回退另行验证。Harmony 暂无此新增读取接口。

仓库外消费、原生构建、真实 OS 测试及设备修复升级范围见 [本轮验收](../../artifacts/foundation-v2/app-info-sdk/verification.json)。有端口替代的测试不能代替 RN／设备运行，也不能把本机 registry 结果描述成长期服务或远端 CI 部署。

AppInfo 初批运行增量：Android 实际 RN／Hermes 验证初始信息、realm 重载、进程冷启动、损坏／FIFO 拒绝及恢复原身份；iOS 26.5 使用相同 JS 以旧源码原生实现对照最终安装库，覆盖安装后身份保留，FIFO 旧超时／新快速拒绝。没有把它描述成两个已发布 NativeAppInfo 版本间升级；当时鸿蒙只有编译与明确端口测试。正式工具和前置条件见[运行回归说明](../../tools/runtime-acceptance/README.md)。

后续已补齐鸿蒙 API23 模拟器真实运行：原始独立消费者 HAP 使用最终 `.0` HAR，未替换 JS 或修改发布包。通过真实 RN 桥返回系统及应用信息，初启／进程冷启 PID3017→3220，安装身份保持一致。HAP 内 native／ABC／bundle 注册与调用、HAR 对冻结 npm 源的对应、执行起止 SHA 及实际 UI 树已独立复核。仅诊断输出，不是 UI 视觉验收；JS realm 单独重载、损坏／FIFO 设备故障、原生版本升级与真机未验证。[运行证据](../../artifacts/foundation-v2/native-app-info-harmony/runtime/original-r1/verification.json) · [独立复核](../../artifacts/foundation-v2/harmony-app-info-runtime-review.json)。
