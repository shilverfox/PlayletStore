# @foundation/app-info

版本 `0.1.0-next.0`。精确依赖 `@foundation/environment@0.1.0-next.0`，将真实原生 AppInfo 数据映射为公开信息与单独安装身份。纯 JS 根入口不导入 RN。

```ts
import { createAppInfoProvider } from "@foundation/app-info";
const provider = createAppInfoProvider(nativeBinding, {
  runtimeId: trustedRuntimeId,
  capabilities: trustedCapabilities,
});
const { appInfo, installationId } = await provider.getInfo();
```

当前开发版本另提供 Android／iOS 安装包内构建身份读取：

```ts
import { readNativeRuntimeCompatibility } from "@foundation/app-info";
const installed = await readNativeRuntimeCompatibility(nativeBinding, "ios");
```

原生 `getRuntimeCompatibility({protocolVersion:1})` 只读固定的 `native-runtime-compatibility.json`，不创建安装身份或密钥。返回精确八字段：`schemaVersion/platform/engineId/bundleFormat/runtimeId/basePackageFingerprint/profile/runtimeScope`。`runtimeScope` 固定 `build-inputs`，`profile` 为 `production` 或 `module-acceptance`；这是构建输入绑定，不是 ABI 或设备兼容证明。Production 消费实际安装包身份，源码配置可以额外固定期望值；缺失或不匹配不回退到手填身份。Harmony 暂无此方法，调用返回 `unsupported`。旧归档 SDK 不包含这个新增接口。

宿主注入 `FoundationAppInfo` 绑定及真实构建/能力清单。`getInfo({protocolVersion:1})` 返回严格固定字段；安装身份只接受32位小写hex，metadata、屏幕上限与语言控制字符校验保留。结果及嵌套 AppInfo 冻结，安装身份不混入公开 AppInfo。

公开 `AppInfoError.code` 为 `unsupported`／`native-unavailable`／`invalid-native-info`。原生 `code=E_UNSUPPORTED` 映射为 unsupported，其余原生故障隐去错误详情。Harmony 旧桥若仅通过 message 表达 E_UNSUPPORTED，保持原有 native-unavailable 映射，不推测 message 为可信code。

原生实现由可选 peer `@foundation/native-app-info@0.1.0-next.0` 提供；安装 JS 包不等于已安装原生桥。原生版本更新须重建 App。安装身份是当前应用沙箱中的随机安装标识，不是硬件ID、登录账户、跨应用ID或认证令牌；重装、清除数据与系统备份行为取决于平台。

Android使用noBackup目录；iOS ApplicationSupport并排除备份；Harmony保留原filesDir路径。存储根、格式、锁和提交语义没有因抽取统一重写。不要把它作为业务文件任意写入或在读取失败时自行重置身份。
