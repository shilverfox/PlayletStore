# 公开契约与升级规则

## 当前公开交付

`foundation.packages.json` 当前登记二十五个预发布包：Core、Network、SDK、CLI、Connectivity、native-consumer、native-image／native-storage／native-http／native-files／native-app-info／native-lifecycle／native-security／native-permissions／native-app-store，以及 Image／Files／NativeNetwork／Environment／AppInfo／Lifecycle／Security／Permissions／Config／AppUpgrade JS SDK。其他包尚未承诺新的公开依赖接口。

- Core、Network、SDK、Connectivity 只从包根导入；JS 和声明分别来自 `dist/index.js`、`dist/index.d.ts`。Connectivity 的原生入口及平台配置见[接入指南](connectivity-integration.md)。
- API 声明基线在 `api/*.api.d.ts`。`delivery:check` 对照构建后的声明；修改必须说明兼容性、调整版本及 CHANGELOG，再显式执行 `node tools/delivery/check-packages.mjs --update-api`。
- Config 使用根入口、`/schema`、`/native-storage`；Upgrade 使用根入口、`/schema`、`/native`、`/transport`、`/UpgradeGuide`。两包共用唯一 Config schema 和错误类；控制器根入口不加载 React／RN，Guide 独立要求对应 peer。可信注入、存储与迁移边界见[接入指南](config-upgrade-integration.md)。
- 九个 native-only 包不提供 JS 根入口，不生成占位 JS。原生 API 基线在 `api/*.native-api.txt`，发布源文件逐项登记；具体接线和 Harmony 协议差异见[Image／Storage 指南](native-image-integration.md)与[HTTP 指南](native-http-integration.md)。原生 API 快照包含内联 primitive／推导类型所需源体，不能当作纯声明差异或运行验收。
- Image SDK 根入口为纯 JS，另有 `/native`、`/identity`、`/FoundationImage` 子入口；声明基线覆盖完整多文件依赖图。React／RN／native-image 为可选 peer，消费原生／组件入口须显式安装对应依赖。构建仅接受登记源图，禁止引用未交付内部文件或仓库源码。
- 声明一致只是契约的一部分，错误语义、取消、资源释放和请求信封还由原回归和已安装消费者验证。
- `0.1.0-next.0` 是首批预发布版本，不承诺任意版本混用。catalog 的逐包 `version` 可显式登记经过验证的修复版，避免无关包被迫升版；未登记的版本仍拒绝。SDK 的 Core 依赖精确锁定，避免独立类身份与协议漂移。
- 未来稳定版按语义化版本管理，行为破坏、持久化格式变化和权限变化均需迁移说明。

## 保留的行为

| 能力         | 本轮必须保留                                                                                                                |
| ------------ | --------------------------------------------------------------------------------------------------------------------------- |
| Core         | DAG 效果前验证、依赖执行顺序、取消、幂等释放、监听错误隔离                                                                  |
| Network      | 请求关联、超时、取消、有限重试、认证与传输注入边界                                                                          |
| SDK          | protocolVersion=1、模块／会话身份、共享 scope 请求 ID 不重复、不支持能力禁止调用                                            |
| Connectivity | 原生模块／事件名、protocolVersion=1、严格字段、realm／递增序号、先订阅后快照、取消和释放；平台差异保留                      |
| 原生与数据   | Connectivity／Image／HTTP 实现与共享 Storage 原语抽取；原路径、密钥、AAD 与恢复格式保留；Image 缺可信原生材料时私有准入失败 |

## 支持范围

当前 SDK 交付验证环境为 Node 24。这不推导三端 RN 宿主、字节码、原生 ABI 或设备兼容性。
三端原生迁移需分别记录 RN／RNOH、引擎、系统/API、构建工具和架构的实际测试组合；不同版本字符串不直接等同不兼容。
Connectivity 已验证组合和限制见[平台矩阵](connectivity-integration.md#已验证的组合)。

公开发布需要配置组织私有源与权限。默认构建／打包命令不自动 publish、上传、签名或推广；本机测试发布由独立验证命令显式执行。

第三批已在一次性 loopback Verdaccio 中验证真实发布／认证安装，详见[自部署包源](package-registry.md)。这是本机测试发布，不是外部生产发布。Connectivity `0.1.0-next.1` 修复同步事件重入导致的倒序投递；公开构造器、方法和原生文件不变，原生 HAR 仍为已验收的 `0.1.0-next.0`。升级、回退和运行环境结论以对应验证记录为准，不推导任意组合兼容。

原生 Storage `.1` 将 Android 文件提交 JNI 移入独立库；native-image `.1` 精确依赖它，Image 原生实现不变。原生库变化需要重建 App，不能使用 JS 热更新代替。HTTP 可信 Session callback 范围和三端 v1/v2 差异见其指南；注册同名桥不等于能力等价。

Files 与 NativeNetwork SDK 也是编译 JS／声明交付：Files 的 `/native` 绑定和 Network 的 `/fenced` 接入不依赖宿主源码。Files 的 16 个共通方法与检查器平台差异见[接入指南](native-files-integration.md)。Zod 4.3.6 保留严格校验并作为显式第三方运行依赖；catalog／manifest／实际安装版本须一致。NativeNetwork 精确依赖 Network，升级须处理完整依赖图，已安装消费者拒绝首方包物理重复。合成版本升降级仅在独立 Network-only 消费者中证明安装机制。

Environment／AppInfo SDK 根入口交付编译 ESM 和完整声明，AppInfo 精确依赖 Environment，不保留跨包源码导入。宿主可信 runtime／capabilities 与实际原生信息分开校验。NativeAppInfo 保留三端原身份数据与 OS 差异，iOS FIFO 阻塞修复单独列出；接入和升级范围见[指南](app-info-integration.md)。

Lifecycle SDK 精确依赖 Core，完整独立三端原生库作为可选 peer，公开入口和平台生命周期差异见[接入指南](lifecycle-integration.md)。订阅、初始化快照、事件重入、资源策略和关闭的语义属于兼容范围；原生 HostLifecycle 的可信上下文与 owner 准入不由 JS 状态替代。

Security SDK 提供编译 ESM／完整声明，显式注入真实原生绑定；完整三端原生库是可选 peer，Android 的 Storage 依赖与 Harmony 的 Files 依赖分别声明。共通八方法与移动双端 claimReleaseRealm 的差异保留；凭证路径、密钥别名、AAD、HMAC 域、错误身份及在途操作语义属于兼容范围。Generic 安全能力不替代 Session／Boot／ReleaseAuthority 的可信准入。接入与实际旧数据验证范围见[Security 指南](security-integration.md)。
