# 模块与发布运行时接入

业务 App 通过公开版本包取得模块管理与发布能力，不再引用 `packages/*/src`。构建器、加载协议和发布服务各自保持边界；不同平台可使用不同产物格式，但共享身份、依赖、签名、兼容准入、安装事务和失败恢复语义。

## 包与运行环境

| 包                                          | 入口                                                                              | 用途                                                    |
| ------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `@foundation/module-contracts@0.1.0-next.0` | 根、`platform-policy`                                                             | Node 构建端 Manifest／平台产物／build-inputs 指纹与声明 |
| `@foundation/module-runtime@0.1.0-next.0`   | 根、`native-storage`、`portable-validator`、`repair-transactions`、`repack-local` | RN 模块下载、签名／兼容判定、事务安装、指针与恢复       |
| 同上                                        | `host-declarations`、`host-acceptance`                                            | 可信宿主模块声明与准入契约                              |
| 同上                                        | `node`                                                                            | Node 工具文件系统／加密适配，不能放进 RN bundle         |
| `@foundation/release-runtime@0.1.0-next.0`  | 根、`validator`、`native-installer`、`native-storage`                             | 组合发布票据、原生安装／存储装配                        |
| 同上                                        | `health-commit`、`health-outbox`                                                  | 启动健康确认、持久化回执与重试                          |
| `@foundation/federation-build@0.1.0-next.0` | 根与声明子入口                                                                    | Android／iOS Re.Pack Federation 宿主与 remote 构建      |

移动运行时仅从 ModuleContracts 引用类型，实际运行校验使用 portable validator，避免加载 Node crypto/fs。Node adapter 的独立子入口不由移动端根入口导出。包内依赖均固定版本，ESM 和类型声明显式发布；源文件与测试不进入 npm 包。

## 接入顺序

1. 安装精确依赖并保存应用自己的 lockfile。Root 使用 `npm run delivery:build` 编译全部公共 SDK，仓外 App 使用真正安装的 npm 包。
2. 在签名构建配置中声明 applicationId、平台、SDK 能力、宿主模块声明和可信签名公钥。运行时不接受下载模块自行声明宿主权限。
3. 原生初始化 Boot／Session／HTTP／Files／Security；Session 恢复与准入完成后才启动需要受控持久化或网络的模块服务。
4. 通过 NativeModuleStorage、portable validator 和模块运行时组合真实下载、摘要／签名验证、安装、原子指针、激活与失败恢复。依赖关系必须满足精确身份／平台兼容约束。
5. 通过 ReleaseRuntime 对接自部署 Release API；校验票据、作用域、代际、过期与全部模块签名。成功执行到规定健康点再提交健康确认；outbox 保持与实际安装身份一致。
6. 重启时恢复未完成事务，保留旧可用指针；失败时走已有回退路径，不删除旧安装来掩盖问题。

实际装配可参考移动主宿主的 `host-configuration.ts`、`host-control-runtime.ts` 和鸿蒙 `HarmonyReleasePreparation.ts`。这些是应用配置／端口示例，能力实现位于上述公开 SDK；接口细节见 `api/module-runtime.api.d.ts`、`api/release-runtime.api.d.ts`。

## 自部署边界

Release API 提供上传、不可变制品与发布组合、渠道代际 CAS、灰度／停止／回退、下载授权、健康回执和审计。它使用公开 ModuleContracts，数据落本地 SQLite／文件或私有 S3 兼容对象存储。部署说明见 [服务 README](../../services/release-api/README.md)。包源和 CI 模板分别见 [包源指南](package-registry.md)、`ci/Jenkinsfile.sdk-delivery`、`ci/Jenkinsfile.package-registry`；用户要求暂不实际部署。

本仓库的 build-inputs runtimeId 是构建输入绑定，不自动证明生产 ABI 或设备兼容。生成器已增加独立 Production profile，并由实际 Gradle/Xcode 资源 hook 生成最小 `native-runtime-compatibility.json`；旧 module-acceptance 接口与历史签名保留，不能将它的身份冒充 Production。完整输入日志与 `deviceGate:false` 边界见[正式构建](production-builds.md)。Production Federation 初始化、native link、正式签名、设备及完整 OTA 组合仍需另验。
