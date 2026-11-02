# 模块与发布运行时接入

业务 App 通过公开版本包取得模块管理与发布能力，不再引用 `packages/*/src`。构建器、加载协议和发布服务各自保持边界；不同平台可使用不同产物格式，但共享身份、依赖、签名、兼容准入、安装事务和失败恢复语义。

## 包与运行环境

| 包                             | 入口                                                                              | 用途                                                    |
| ------------------------------ | --------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `@foundation/module-contracts` | 根、`platform-policy`                                                             | Node 构建端 Manifest／平台产物／build-inputs 指纹与声明 |
| `@foundation/module-runtime`   | 根、`native-storage`、`portable-validator`、`repair-transactions`、`repack-local` | RN 模块下载、签名／兼容判定、事务安装、指针与恢复       |
| 同上                           | `host-declarations`、`host-acceptance`                                            | 可信宿主模块声明与准入契约                              |
| 同上                           | `node`                                                                            | Node 工具文件系统／加密适配，不能放进 RN bundle         |
| `@foundation/release-runtime`  | 根、`validator`、`native-installer`、`native-storage`                             | 组合发布票据、原生安装／存储装配                        |
| 同上                           | `health-commit`、`health-outbox`                                                  | 启动健康确认、持久化回执与重试                          |
| `@foundation/federation-build` | 根与声明子入口                                                                    | Android／iOS Re.Pack Federation 宿主与 remote 构建      |

精确版本以本次交付的 BOM 和 `packages.json` 为准；不要混用不同候选的包版本。当前源码、可下载候选和已运行安装包的范围分别见[整改状态](remediation-status.md)。

移动运行时仅从 ModuleContracts 引用类型，实际运行校验使用 portable validator，避免加载 Node crypto/fs。Node adapter 的独立子入口不由移动端根入口导出。包内依赖均固定版本，ESM 和类型声明显式发布；源文件与测试不进入 npm 包。

## 接入顺序

1. 安装精确依赖并保存应用自己的 lockfile。Root 使用 `npm run delivery:build` 编译全部公共 SDK，仓外 App 使用真正安装的 npm 包。
2. 在签名构建配置中声明 applicationId、平台、SDK 能力、宿主模块声明和可信签名公钥。运行时不接受下载模块自行声明宿主权限。
3. 原生初始化 Boot／Session／HTTP／Files／Security；Session 恢复与准入完成后才启动需要受控持久化或网络的模块服务。
4. 通过 NativeModuleStorage、portable validator 和模块运行时组合真实下载、摘要／签名验证、安装、原子指针、激活与失败恢复。依赖关系必须满足精确身份／平台兼容约束。
5. 通过 ReleaseRuntime 对接自部署 Release API；校验票据、作用域、代际、过期与全部模块签名。成功执行到规定健康点再提交健康确认；outbox 保持与实际安装身份一致。
6. 重启时恢复未完成事务，保留旧可用指针；失败时走已有回退路径，不删除旧安装来掩盖问题。

实际装配可参考移动主宿主的 `host-configuration.ts`、`host-control-runtime.ts` 和鸿蒙 `HarmonyReleasePreparation.ts`。这些是应用配置／端口示例，能力实现位于上述公开 SDK；接口细节见 `api/module-runtime.api.d.ts`、`api/release-runtime.api.d.ts`。

## 开发分支的 Production 消费入口（未封版）

移动双端已接 `ProductionApp → ModuleReleaseBoundary → @foundation/release-runtime/host-controller`。控制器复用已有组合发布、安装、策略门禁及原生账本；内部 `ReleaseHost` 只提供 fixture／故障观察器，Production 入口不导入这些测试配置。此路径已进入 2026-11-01 本地候选 SDK，原 RC3 不包含它；完整 OTA 系统验收仍在收口。

接入方通过编译配置 `productionHostConfiguration.release` 提供逻辑服务 scope、HTTPS origin、制品／发布公钥、预期模块身份及真实 `credentials(signal, get)`。scope 的 appId 是服务身份，不要求等于原生包名；environment 必须与宿主一致。还须在原生清单声明 `host-release`、`controlServices.release` 的 scope／origin／provisionOrigin 和可信制品公钥，并启用经过评审的资源协议 3。JS 配置不能代替原生准入，缺少原生端口时拒绝启动，不退回旧 Files／下载接口。

`release-host-preparation.ts` 读取安装包中的 runtime descriptor，组合公开 SDK 与平台 IO。可复用 IO 已进入 `@foundation/release-runtime/native-io-v3`，主工程的 `release-native-io-v3.ts` 只传入 NativeModules 和 ScriptManager。该 SDK 将外部控制面凭据与 Session bearer 分开，以原生 runtimeToken／sessionId 关联下载、借用文件句柄、stage 接收和同步脚本执行。每次下载向原生交付完整签名库存；脚本经真实 Boot launch、当前身份和原生文件校验后执行。关闭同时等待真实原生任务、借用句柄和执行引用排空；JS Promise 或逻辑取消回执不作为完成证明。

仓外 App 接入新入口时，按以下边界装配，无须复制主工程的 IO 实现：

1. 原生构建固定模块／控制面策略；Android 使用 `FoundationSessionReleaseHostV3.configure`，iOS 使用 `FoundationSessionConfigureReleaseV3`，传入与 Session 四域相同的 authority、Network owner、公开策略及真实同步脚本 evaluator。在首次 Boot 启动前显式启用 scoped failure journal；配置顺序不由 JS 控制。
2. `createReleaseNativeIOV3` 显式注入实际 Session／Network／Files 绑定、同一 Host 的 V3 资源和 ScriptManager。返回的 `files`、`network`、`createDownloader`、`executionFiles` 接入公共 host-controller 所需的存储、下载及加载端口；生命周期所有者必须等待其 `network.dispose()`。
   `controlTimeoutMs` 可显式指定控制面元数据请求预算，范围为1–60000毫秒的安全整数；省略保持 V3 provider／request 原5000毫秒默认。该值在打开原生运行时前读取一次，同时传给 provider 和 request。控制器的 `reportTimeoutMs` 是独立上报总预算，应容纳请求及重试；它不延长传输、JS执行或NativeBoot的截止。

3. 使用公共模块声明、实际安装包 descriptor 和真实控制面凭据建立 controller，渲染模块并提交规定健康点。缺少真实 bridge、provider 或能力时保持阻断；类型声明和 JS 端口模型不能证明原生实现已运行。

原生生成器现支持 `--base foundation --bundler federation --release-runtime true`，要求评审过的 V3 策略明确包含 `host-release`、Release 服务、公钥及 release 模块声明。它生成同一 authority／Network owner 的薄初始化、真实 Re.Pack evaluator、Boot failure journal 启动顺序及 `release-native.ts` 绑定，不自动激活 OTA。默认 profile 保持原行为；生成检查已通过，生成工程的实际原生编译、双端下载执行闭环及仓外升级仍须完成后才能封版。本地 Federation 示例与 Debug 扫码不能代替完整 OTA 消费者。

Source3 的配置／升级请求使用实际安装身份，不在编译源码中嵌入待计算的同一个 runtimeId。旧 Source2 fixture.runtimeIds 仅保留给明确的内部兼容分支。应用整体二进制固定版本的可选 pin 仍由 Production 配置独立校验。

## 自部署边界

Release API 提供上传、不可变制品与发布组合、渠道代际 CAS、灰度／停止／回退、下载授权、健康回执和审计。它使用公开 ModuleContracts，数据落本地 SQLite／文件或私有 S3 兼容对象存储。部署说明见 [服务 README](../../services/release-api/README.md)。包源和 CI 模板分别见 [包源指南](package-registry.md)、`ci/Jenkinsfile.sdk-delivery`、`ci/Jenkinsfile.package-registry`；用户要求暂不实际部署。

Build-inputs runtimeId binds authored, generated, lock and selected build inputs; it is not native ABI or device qualification. The independent Production profile is generated by actual Gradle/Xcode resource hooks into native-runtime-compatibility.json. Legacy module-acceptance APIs and historical signed envelopes remain unchanged. Production MF/shared-provider initialization now uses the public factory and passes actual bundle/bootstrap checks. Native linked artifact execution, health, signing, devices and complete OTA combinations remain separate gates; see [Production builds](production-builds.md).

内部 iOS Debug 资格构建将实际策略、Info 与 entitlements 的字节绑定到运行时身份。为该安装包构建模块时，将 `FOUNDATION_MODULE_NATIVE_BUILD_REPORT` 指向 Xcode 资源阶段产生的实际 `.inputs.json`，并让 `build-modules`、`generate-module-manifests`、`check-module-manifests` 及制品签名继承同一值。工具会按当前源码和报告中的原生构建设置重新计算完整 baseline；报告漂移或平台不匹配时拒绝，不能手填 runtimeId。签名环节仍须另核最终安装包内的实际 descriptor。未设置该变量时保留原模块构建路径，这个入口不代表生产签名或设备资格。
