# @foundation/app-upgrade

可信宿主升级策略、模块准入、原生发行渠道适配与 React Native 引导。完整升级能力依赖宿主注入真实身份、签名验证、安全存储、网络和原生发行目录；安装此 JS 包不会自动赋予打开发行渠道、下载、安装或升级完成确认能力。

<!-- foundation-current-packages:start -->

当前坐标：`@foundation/app-upgrade@0.1.0-next.1`。精确依赖 `@foundation/config@0.1.0-next.0`，共用其唯一的 scope、规范编码和声明校验实现，不在此包复制配置校验器。

```sh
npm install @foundation/app-upgrade@0.1.0-next.1
# 使用 React Native 引导时，由应用提供这一已验证组合
npm install react@19.2.3 react-native@0.84.0
# 使用已交付原生适配器时，还需按平台指南集成原生库
npm install @foundation/native-app-store@0.1.0-next.1
```

React `19.2.3`、React Native `0.84.0 || 0.84.1` 和 NativeAppStore `0.1.0-next.0` 是可选 peer。控制器和 schema 根入口不会加载 React Native；只有 `UpgradeGuide` 入口使用 React/RN。Harmony 应用按其已验证的 RN0.84.1/RNOH 工具链接入，不能仅凭 peer 版本范围宣称系统兼容。

<!-- foundation-current-packages:end -->

## 公开入口

| 入口                                   | 内容                                                                                                     |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `@foundation/app-upgrade`              | `createAppUpgradeClient`、`createUpgradeController`、状态/控制器类型、`UpgradeError`、catalog 与升级声明 |
| `@foundation/app-upgrade/schema`       | 版本/build、可信目录与升级策略校验、策略 feature 编解码及类型                                            |
| `@foundation/app-upgrade/native`       | `createNativeAppStoreOpener` 与被注入的 `NativeAppStoreBinding` 类型                                     |
| `@foundation/app-upgrade/transport`    | 凭证注入、固定 endpoint 与升级 HTTP transport                                                            |
| `@foundation/app-upgrade/UpgradeGuide` | 受控内联 `UpgradeGuide` 组件                                                                             |

以上入口均交付编译 ESM 与声明。发布包只包含十个 `dist` 文件及使用文档，不包含测试、源码副本、宿主工程或签名凭据。未列出的源码深路径不是公开契约。

## 创建可信升级客户端

`createAppUpgradeClient(options)` 接收 ConfigOptions 的 `scope/trustedKeyIds/digest/verifier/integrity/store/transport/now/timeoutMs/signal`，以及编译 catalog、`expectedHostAppId`、真实 NativeAppInfo 的 host `{appId,platform,hostVersion,buildId}`，可选的 `openAppStore/deferMs/openTimeoutMs/entryTimeoutMs`。固定声明由包生成，不能从服务动态学习允许字段。

```ts
import { createAppUpgradeClient } from "@foundation/app-upgrade";
import { createNativeAppStoreOpener } from "@foundation/app-upgrade/native";
import { UpgradeGuide } from "@foundation/app-upgrade/UpgradeGuide";

// compiledCatalog / host / expectedHostAppId 由可信原生与编译配置确定。
// trustedConfigOptions 包含真实签名验证、持久安全底座和 transport 注入。
const openAppStore = createNativeAppStoreOpener(
  nativeAppStoreBinding,
  compiledCatalog,
);
const client = await createAppUpgradeClient({
  ...trustedConfigOptions,
  catalog: compiledCatalog,
  expectedHostAppId,
  host,
  ...(openAppStore ? { openAppStore } : {}),
});
// UI owner 复用唯一 client；退出 owner 时调用 client.dispose()。
// <UpgradeGuide client={client} onRecovery={hostBuiltInRecovery} />
```

示例中的宿主注入值不是默认实现。`createUpgradeController` 接收 `TrustedSource`，适用于已有可信 Config 客户端的宿主组合；普通未验证 JSON 不能作为生产可信源。客户端提供 `scopeKey/snapshot/subscribe/refresh/recoverTrusted/canEnterModules/runModuleEntry/open/cancelOpening/defer/dismiss/dispose`。

逻辑 `scope.appId` 与实际 package/bundle ID 可以不同。`expectedHostAppId` 必须是宿主编译值，不能从远端补全。`hostVersion` 接收合法的 `1`／`1.0`／`1.0.0` 并规范化；`buildId` 必须是规范十进制安全整数字符串。身份或版本信息不可用时由宿主显示稳定失败 UI 与内置恢复入口，不能忽略 build 后继续业务。

持久 `scopeKey` 是 SHA256(canonical `{domain:'foundation-app-upgrade-v1',scope,declarationSha256}`)，与普通 Config 的 `foundation-config-v1` 域隔离；签名声明 digest 与 P256 协议保持不变。复用 Config 安全存储适配器时必须使用独立实例及升级专属 `app-upgrade-enrollment-v1`／`app-upgrade-watermark-v1` provider namespace，记录仍绑定完整 scopeKey 与安装身份。升级 integrity seal 同样隔离 namespace；不要复用或清除普通 Config 的安全记录。测试 HMAC 或内存存储不构成原生持久安全验收。

## 准入、取消与恢复

| 状态          | 准入与引导                                                     |
| ------------- | -------------------------------------------------------------- |
| `current`     | 当前宿主满足最低与建议版本/build，允许模块准入                 |
| `optional`    | 满足最低要求，允许准入；可以延期或仅本会话隐藏提醒             |
| `mandatory`   | 低于最低版本或 build，阻断模块准入；不能取消强制策略           |
| `unavailable` | 策略缺失、失效、存储错误或信任验证失败，阻断准入并保留恢复入口 |
| `disposed`    | owner 已结束，阻断准入并取消逻辑等待                           |

同 revision 的策略变化、revision 回退、scope 或发行目标不匹配不能放宽准入。推荐延期默认一小时，范围 1ms～24h，只在当前客户端会话与当前 revision 有效；较高 revision 重新展示。没有持久化的未签名“已升级”标记。

`runModuleEntry(work, signal?)` 在派发前后检查完整信任状态，最多八个尚未物理 settle 的任务，默认超时 15 秒（1～60 秒）。expiry、新 revision 或 dispose 会中止 signal 并拒绝迟到结果；逻辑超时不提前释放物理 quota。宿主仍负责实际下载票据、资源、render/onReady/healthy 同步复核，以及运行中政策变化后的真实 unmount。该函数不能撤销已执行的顶层 JS，也不是完整 React mount gate。

`dispose`、`cancelOpening`、延期或 revision 变化可以结束逻辑等待，但不能撤回已经发生的 OS 副作用。宿主必须按账户／环境／会话 owner 结束旧客户端，再创建新 owner；异步 setState、业务模块健康确认与已有模块策略门禁仍由宿主把关。恢复、安全页面应独立于业务模块门禁，离线或策略失败时也可达。

## 网络与原生发行渠道

`createUpgradeTransport` 只接受固定 HTTPS endpoint；明确的内部选项才允许 loopback HTTP。凭证必须符合约束并在每次请求时获取，Bearer 仅出现在 header，不放入 URI、返回值、UI 或日志。transport 的响应仍须由 Config 客户端校验签名与完整策略；网络层不成为可信策略源。

`createNativeAppStoreOpener(binding?, compiledCatalog)` 精确固定已批准目标和完整 receipt。缺桥返回 undefined，控制器进入明确的 unsupported 提示，没有 `Linking` 隐式回退。宿主还必须原生集成 `@foundation/native-app-store` 并初始化同一份批准目录；JS catalog 不能提升默认原生空目录的权限。

原生请求包含 `protocolVersion:1/appId/binaryAppId/environment/platform/channel/targetId/uri`；成功 receipt 必须精确包含 `schemaVersion:1/opened:true/platform/channel/targetId`。`opened:true` 仅表示 OS 接受打开请求，不代表网络可达、完成安装或宿主已满足最低版本。打开默认超时十秒（1～60秒），同时只允许一个未物理 settle 的打开操作；迟到 ack 不得显示为成功或重新放行业务。

NativeAppStore 当前默认空目录在 Android 返回 `E_UNAVAILABLE`、iOS/Harmony 返回 `E_UNSUPPORTED`。适配器仅将明确的 `E_UNSUPPORTED` 映射为 `upgrade-native-unsupported`，其余原生异常脱敏为 `upgrade-opening-failed`，保留现有跨端差异。可信目录中的内部测试 URL 或构建成功不能算真实市场验收；公开发行渠道和实际版本升级仍需各平台独立验证。

## React Native 引导

`UpgradeGuide` 使用稳定 external-store snapshot，提供打开、取消逻辑等待、延期、重试和内置恢复按钮。mandatory 不显示取消策略按钮；打开能力缺失有明确文案。组件不自动外跳、不下载、不 markHealthy；`onRecovery` 由宿主提供。保留唯一 client，不能每次 render 都创建新的安全 owner。

## 开发验证

```sh
node --test packages/foundation-app-upgrade/upgrade.test.ts
node apps/mobile/node_modules/jest/bin/jest.js --config packages/foundation-app-upgrade/jest.config.cjs --runInBand
node apps/mobile/node_modules/typescript/bin/tsc -p packages/foundation-app-upgrade/tsconfig.tests.json
node apps/mobile/node_modules/typescript/bin/tsc -p packages/foundation-app-upgrade/tsconfig.react.json
```

使用 Node24，先通过工作区安装和交付构建得到精确依赖 Config 的公开入口。Node 回归与 renderer 使用显式测试端口，不能替代原生签名/持久化、实际 OS 发行渠道、干净 runner 或真实安装升级验证。
