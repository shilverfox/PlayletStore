# Federation 构建工具与独立薄壳

R27 接入坐标以归档 [BOM](BOM.md) 为准；当前公开 API／可信初始化见[@foundation/federation-build README](../../packages/foundation-federation-build/README.md)。历史构建与运行段落只保留其原版本和资格，不自动作为 R27 全平台通过。

`@foundation/federation-build@0.1.0-next.3` 提供 Android／iOS Repack 配置工厂、Core 共享策略和运行插件。`@foundation/native-consumer@0.1.0-next.37` 可生成通过公开依赖消费它的薄壳；默认 Metro 模式保留，Harmony 继续使用原 Metro／RNOH 路径。它们不包含完整 OTA 授权、原生兼容身份、健康确认或回退服务。

## 公开入口与依赖

| 入口                                          | 内容                                                                     |
| --------------------------------------------- | ------------------------------------------------------------------------ |
| `@foundation/federation-build`                | `createFederationConfig` 和共享策略导出                                  |
| `@foundation/federation-build/shared`         | `createFederationShared`、`readCoreShareIdentity`、`CORE_SHARED_VERSION` |
| `@foundation/federation-build/config`         | 通用配置工厂与选项声明                                                   |
| `@foundation/federation-build/runtime-plugin` | CommonJS 远程加载回退插件及对应声明                                      |
| `@foundation/federation-build/package.json`   | 公开版本与发布成员                                                       |

纯入口导入不加载移动构建工具链。工厂调用时，从显式 `context` 解析消费者的 Core，并检查消费者及实际 Repack → MF → Rspack 加载闭包。支持组合为 Repack `5.4.2`、Rspack `2.2.6`、MF enhanced／Rspack `2.9.1`、React `19.2.3`、RN `0.84.0`、Core `0.1.0-next.0`，Node 为 24。生成器还显式声明实际转译需要的 `@swc/helpers@0.5.23`。

React／RN 使用真实运行插件的 optional peers；四个由消费者上下文加载的构建工具使用显式 `foundationBuildPeers` 版本表，由工厂严格校验。这样普通 Node 安装及 npm ci 不会自动引入移动工具链；这不代表工厂可在缺少工具链时工作。移动构建必须安装这些精确开发依赖并保留消费者自己的锁文件，不能通过忽略 peer 冲突来宣称组合受支持。

工厂显式接收 `context`、`mode`、`platform`、`role`、`name`、`entry`、`output`，以及 `exposes`／`remotes`、插件和 resolver 选项。它不读取主仓库私有模块清单、Boot 或 acceptance 配置。主工程保留自己的准入与模块声明 adapter，通用部分委托给公开包。

## 仓库外生成

在独立 launcher 目录正常安装已发布 CLI，或使用对应真实 `.tgz`，然后运行：

```sh
npx --no-install foundation-native-consumer \
  --destination /absolute/outside-repository/FederationA \
  --name FederationA \
  --application-id org.example.federationa \
  --package /absolute/archives/foundation-connectivity-0.1.0-next.2.tgz \
  --bundler federation \
  --federation-package /absolute/archives/foundation-federation-build-0.1.0-next.3.tgz \
  --core-package /absolute/archives/foundation-core-0.1.0-next.0.tgz
```

三个依赖选项也可填写精确版本并指定 `--registry`。范围、相对归档路径和被忽略的 Federation 选项会被拒绝。换一个名称、目录和应用标识可生成第二个消费者。随后在生成目录运行：

```sh
npm install
npm run typecheck
npm run test:contract
npm run bundle:android
npm run bundle:remote:android
npm run bundle:ios
npm run bundle:remote:ios
```

薄壳只包含应用入口、示例模块和本地声明，公共共享策略与回退实现来自已安装包。Repack 是应用的直接依赖，ScriptManager 使用正常 autolinking；Android Gradle 与 iOS 标准 RN bundle 环境选择 Repack。两个外部身份已完成六项实际原生构建与八项原入口首次／冷启运行，精确范围见[原生消费者历史验收](../history/foundation-federation-native-consumers-20261026.md)，不能由模板存在推出其他平台或生产发布已通过。

本地调试另开终端执行 `npm start` 和 `npm run serve:modules`；后者需要 Python3。Android 需要转发 8081 与 9100。默认 localhost HTTP 仅为开发示例，部署远端模块需要明确的 HTTPS 传输策略。示例页面校验远程模块身份及 Core 构造器，fallback 页面不能冒充加载成功。

## 版本与身份

Core 的唯一 provider、严格精确版本与禁止本地 fallback 规则见[共享合同](federation-core.md)。更换构建工具或共享实现后，应重建宿主和模块，执行匹配组合的构建、运行与升级验证。

主仓库 module-acceptance 的身份／收据已绑定实际解析工具包的 manifest、四个运行实现、消费端配置及有效锁文件；不再只依赖兼容转发文件或版本字符串。旧收据失效时不会被自动重写。该计算还依赖主宿主的原生／codegen 库存，不能直接用于给任意外部薄壳签发 runtimeId，也不代表 Production ABI／设备资格。Production 的独立 build-inputs profile 与 binary descriptor 见[正式构建](production-builds.md)，不改变这里旧 module-acceptance 接口或历史签名。

旧 `packages/tooling/federation-shared.mjs` 和宿主 fallback 路径保留兼容转发，维护新实现时应修改公开包。工具包的四份声明和全部公开运行文件纳入独立 API／发布边界检查；不要将验收脚本加入其发布文件。

## 可复跑验收

仓库内的外部消费者验证工具读取冻结归档清单，输出目录必须为新的绝对路径，且位于已封存批次之外。下面的输出目录若已存在，应换一个新名称：

```sh
node tests/consumers/native-consumer/verify-federation.mjs \
  --ledger "$PWD/artifacts/foundation-v2/federation-delivery/pack-ledger-r3.json" \
  --output "$PWD/artifacts/foundation-v2/federation-consumers-rerun-001"
```

该工具的 Node 容器测试与真实 RN／Hermes 是不同范围。CLI 返回 0 还不够，必须检查实际 compiler stats 中的错误、产物和 source map。首个候选的缺失转译依赖失败保留，新候选不覆盖旧档案。当前资格范围见[整改看板](remediation-status.md)，完整证据见[本批验收](../../artifacts/foundation-v2/federation-delivery/verification.json)。长期 registry 和远端 CI 按用户要求暂不部署。

Production uses the same public factory with a fixed production entry, empty remotes and runtimePlugins, and one eager/strict Core provider. Actual Android/iOS bundles and emitted MF/Core bootstrap passed. Remote registration still requires the verified native-artifact flow; native execution and health qualification remain independent.
