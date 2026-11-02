# Config／Upgrade 公开 SDK 接入

R27 接入坐标以归档 [BOM](BOM.md) 为准；当前公开 API／可信初始化见[@foundation/app-upgrade README](../../packages/foundation-app-upgrade/README.md)。历史构建与运行段落只保留其原版本和资格，不自动作为 R27 全平台通过。

本批将现有配置与宿主升级逻辑改为版本依赖交付。`@foundation/config@0.1.0-next.0` 提供配置、校验与持久存储适配；`@foundation/app-upgrade@0.1.0-next.1` 精确依赖同一 Config，并提供升级控制、网络适配、原生发行渠道适配与引导组件。当前验收状态见[整改看板](remediation-status.md)，不能把 SDK 安装和测试通过当作系统升级完成。

## 安装与入口

将[冻结 R2 档案](../../artifacts/foundation-v2/config-upgrade/packages-candidate-r2.json)发布到团队包源后精确安装：

```sh
npm install --save-exact \
  @foundation/config@0.1.0-next.0 \
  @foundation/app-upgrade@0.1.0-next.1
```

这两个版本尚未承诺公共 npm 可用。长期包源和远端 runner 按用户要求暂不部署；临时本机发布与读取是单独的分发验证。

| 入口                                   | 用途                                                 |
| -------------------------------------- | ---------------------------------------------------- |
| `@foundation/config`                   | 配置客户端、可信注入接口、快照与 ConfigError         |
| `@foundation/config/schema`            | 唯一的配置作用域、声明、规范编码及 envelope 校验     |
| `@foundation/config/native-storage`    | 持久适配器与文件、完整性、enrollment／watermark 端口 |
| `@foundation/app-upgrade`              | 升级客户端、控制器、准入与 UpgradeError              |
| `@foundation/app-upgrade/schema`       | 唯一的升级目录、版本与策略校验                       |
| `@foundation/app-upgrade/native`       | 注入 NativeAppStore 的严格适配器                     |
| `@foundation/app-upgrade/transport`    | 固定 endpoint 与逐请求凭证的 HTTP transport          |
| `@foundation/app-upgrade/UpgradeGuide` | 可选 React Native 引导组件                           |

纯控制器入口不加载 React／RN。组件单独需要 React `19.2.3`、已验证的 RN／RNOH 组合及对应类型；真实 RN `0.84.0` 消费者已经单独验证组件声明和 React renderer。RN 控件在这项测试中使用显式端口，不能作为设备控件验收。

原生打开发行目标另按 [AppStore 指南](app-store-integration.md)集成 `@foundation/native-app-store@0.1.0-next.1`。JS catalog 不会改变原生默认空目录。没有原生 binding 时保留 unsupported，不用浏览器或 Linking 隐式回退。

## 可信宿主负责什么

配置客户端需要固定的 scope、编译声明、可信 key ID、真实 digest／签名验证、完整性密封、持久存储和 transport。完整初始化与停止示例见 [Config 包指南](../../packages/foundation-config/README.md)。`NativeConfigStore` 是 JS 适配器，安装它不会产生原生文件锁、密钥库或持久安全水位。

宿主须为文件锁、原子写、安装身份、enrollment 与安全 watermark 提供满足合同的实现。普通 KV、内存水位或测试 HMAC 不能自动代替这些端口。取消逻辑等待也不保证已派发的原生写已结束；故障后通过显式可信恢复处理，不能删除安全水位后重试。

升级客户端复用这些端口，但必须保留升级专属的完整性与安全存储 namespace；普通 Config 的 `foundation-config-v1` 与升级的 `foundation-app-upgrade-v1` 身份域不可混用。原记录格式、签名 canonical 编码和声明 digest 保持，不因包化清理旧数据。

`createAppUpgradeClient` 还需要编译 catalog、可信 expectedHostAppId 和真实 NativeAppInfo 版本／build。完整组合见 [Upgrade 包指南](../../packages/foundation-app-upgrade/README.md)。mandatory、unavailable 和 disposed 均不能放行模块；Recovery 必须独立于业务门禁可达。

## 旧工程迁移

将 Config 的 root／schema／native-storage、Upgrade 的五个入口一起迁移，去除跨包 `src` 导入。不要只改 Upgrade 而留下旧宿主 `NativeConfigStore`：同时存在 source 与 dist 会产生两份错误类，影响 `instanceof` 包装。应验证根入口与 schema 的 ConfigError／UpgradeError 是同一对象，并确认实际 bundle 只使用该公开实现。

新版 SDK 的源体与旧基线保持：Config 三个实现逐字节相同；Upgrade 只调整 Config 的公开导入与 React JSX 构建导入。宿主保留初始化、可信 policy、Boot／Session authority 和资源销毁顺序。服务、诊断工具与运维镜像也必须带上实际 dist／manifest 依赖闭包，不能在开发机依靠源码路径、到镜像里才缺模块。

Harmony 原生 ReleaseAdmission 继续使用其独立原生 authority 与错误协议。JS SDK 可供正确注入的消费者使用，但这次公开交付不等于 Harmony 原生准入被改为 JS，也不证明其主宿主已经运行这套移动端 HostControls。

构建输入继续绑定旧 authored schema 以保留 provenance，同时绑定实际编译 dist 与 package metadata。新图变化会使旧 runtime／模块收据失效，应正常重建并生成新身份；不要修改旧证据或宣称跨迁移身份保持不变。

## 本批证据与限制

独立检查覆盖 25 包及旧 23 档案不变、旧 21 API 基线不变；两个实体 SDK 消费者各 217 项、八入口严格类型检查通过。安装后还运行了原 Guide 四项组件测试，保留原断言；没有 `skipLibCheck` 掩盖组件自身声明问题。

- [冻结包与分发核验](../../artifacts/foundation-v2/config-upgrade/independent-candidate-distribution-r2.json)。
- [实体 SDK 消费者](../../artifacts/foundation-v2/config-upgrade/installed-sdk/verification-r2.json)、[安装后 Guide 组件](../../artifacts/foundation-v2/config-upgrade/installed-guide/verification-r1.json)。
- [宿主变更原始记录](../../artifacts/foundation-v2/config-upgrade/host-wiring-r1/verification-source-r1.json)：按当时范围保留失败与待验项；后续完整构建和修复另列。

源码测试、宿主类型检查、真实主构建和设备恢复分别验收。完整原生持久恢复、真实强制升级及商店流程、设备竞态、业务接入与整体整改尚未由本批 SDK 结果证明。
