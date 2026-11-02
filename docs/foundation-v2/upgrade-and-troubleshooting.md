# 升级、回退与故障定位

本指南面向接入团队和接手维护者。本页版本表对应已封存的 R27：43 个精确版本包；其他 SDK cohort 使用其自身 BOM；完整清单和范围见[当前测试报告](testing-report.md)。下表列出主要升级边界，未逐项列出的包以 catalog 为准。先看[公开契约](public-contracts.md)、[Connectivity 接入](connectivity-integration.md)、[Image／Storage 原生接入](native-image-integration.md)和[支持矩阵及补丁](support-and-patches.md)，再选择与应用一致的工具链。

长期包源和独立 runner 按用户要求暂缓部署。一次性本机 registry 已完成真实发布、认证下载与 JS 修复升级验证；这些记录不等于生产包源上线、干净机器复现、第三方团队接入或原生二进制升级验收。

## 1. 确认升级的是哪一层

| 包／制品                                                                                      | 当前版本与职责                                     | 变化后的交付动作                                                                                 |
| --------------------------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `@foundation/core`                                                                            | `0.1.0-next.0`；作用域、事件、初始化 | 更新精确 npm 依赖和 lock；回归作用域与取消行为                                                   |
| `@foundation/network`                                                                         | `0.1.0-next.0`；请求策略，传输与认证由应用注入 | 更新依赖，核对错误、重试和认证契约；不自动获得新的原生 HTTP 实现                                 |
| `@foundation/sdk`                                                                             | `0.1.0-next.0`；能力与请求信封，精确依赖 Core | 将 SDK 与其声明的 Core 版本一起审查，避免重复类身份                                              |
| `@foundation/connectivity`                                                                    | `0.1.0-next.2`；JS 观察器和已登记的三端原生源码 | `.1` 的 JS 重入修复见历史回归；原生是否变化以归档与 lock 差异为准，HAR 身份独立核对              |
| `@foundation/cli`                                                                             | `0.1.0-next.2`；`foundation create-consumer` | 只生成 SDK 消费者；升级工具不会修改已生成的应用                                                  |
| `@foundation/native-consumer`                                                                 | `0.1.0-next.37`；`foundation-native-consumer` | 生成独立原生薄壳；模板修复须对既有宿主做明确迁移，不会随能力包安装自动回填                       |
| `@foundation/native-image`                                                                    | `0.1.0-next.5`；三端图片原生实现，协议差异保留 | 更新精确依赖和 Storage，重建原生包；Android 显式接入 Storage project；私有材料配置不可由 JS 替代 |
| `@foundation/native-storage`                                                                  | `0.1.0-next.3`；移动双端共享提交／crypto primitive | 与调用方一起验证锁、持久数据和恢复；无 JS 或独立账号 API                                         |
| `@foundation/native-http`                                                                     | `0.1.0-next.5`；HTTP／transfer 原生实现 | 修改原生后重建；Session provider 仍由可信宿主提供                                                |
| `@foundation/native-files`                                                                    | `0.1.0-next.3`；文件／installer／OS 锁原生实现 | 修改原生后重建；默认内部清理关闭                                                                 |
| `@foundation/image`                                                                           | `0.1.0-next.4`；图片 JS／React SDK | 对照原生 peer、能力与 API，不能假设鸿蒙 token 等价                                               |
| `@foundation/files`                                                                           | `0.1.0-next.3`；文件 JS SDK | `/native` 小文件绑定；installer 与 inspection 合同分开                                           |
| `@foundation/native-network`                                                                  | `0.1.0-next.6`；v1／fenced JS SDK | 与精确 Network 依赖一起升级，避免两份错误／client 身份                                           |
| `@foundation/environment`                                                                     | `0.1.0-next.0`；环境／公开metadata校验 | 与AppInfo精确依赖图一起升级，重编译JS并核对端点白名单                                            |
| `@foundation/app-info`                                                                        | `0.1.0-next.2`；原生应用信息严格映射 | 注入真实原生桥和可信构建配置，保留安装身份单独字段                                               |
| `@foundation/native-app-info`                                                                 | `0.1.0-next.2`；三端信息／持久安装身份 | 重建App；原路径和格式保留，iOS FIFO修复单独验收                                                  |
| `@foundation/native-session`                                                                  | `0.1.0-next.17`；三端原生会话 owner | 保留数据、密钥、锁与宿主可信配置；必须重建原生应用并验证冷启动恢复                               |
| `@foundation/session`                                                                         | `0.1.0-next.20`；协调与恢复／清理 | 与精确原生 peer 配对；不能仅用 JS 包替代原生能力                                                 |
| `@foundation/native-boot` / `@foundation/boot`                                                | 均 `0.1.0-next.4`；原生 Boot 与 JS 协调 | 区分原生恢复账本和 JS 规则；原生变化重建并验证启动恢复                                           |
| `@foundation/module-contracts` / `@foundation/module-runtime` / `@foundation/release-runtime` | `0.1.0-next.0` / `0.1.0-next.3` / `0.1.0-next.21`；合同、模块与组合发布 | 按实际产物格式、构建身份、签名和健康回执验收，不以包安装代替 OTA 准入                            |
| Harmony Connectivity HAR                                                                      | `0.1.0-next.1`；ArkTS 与 C++ 接线 | 独立追踪 HAR 的版本、SHA 和 ohpm lock，不能用 npm 版本替代其身份                                 |

版本清单以 [catalog](../../foundation.packages.json)、各包 CHANGELOG、应用 lock 和实际制品 SHA 为准。不要用 `latest`、浮动 range 或工作区链接代替可复现依赖。生成器版本和它的 `--package` 能力版本相互独立。

判断是否需要重新构建原生应用：

- 只改 JS，且原生源码、Pod／Gradle／HAR 依赖、权限、注册、引擎和宿主接口均不变：仍需生成包含新 JS 的交付产物。Android Release 和 iOS／Harmony 内嵌 bundle 的应用需重打包；Debug Metro 刷新只说明调试生效。只有已接入并验收的签名模块更新链路，才可承担独立 JS 下发。
- 改原生文件、系统权限、Pod／Gradle／HAR、RN／RNOH／引擎／ABI、原生接口或工厂注册：重新安装依赖并构建对应原生应用，再验收设备行为。替换 JS bundle 不能更新已安装的原生实现。
- 改生成模板：对照新旧入口和配置迁移现有宿主，并重新构建受影响平台。重新运行生成器会拒绝覆盖既有目录；它不是自动升级器。
- 改持久化格式、密钥、安装身份或恢复规则：先评审旧数据读取、迁移中断和允许回退的版本范围；本轮 Connectivity JS 修复不涉及这些变化。

## 2. 从本地制品建立可追溯消费者

以下命令在基座 checkout 根目录执行，使用 Node 24、npm。路径均由当前 checkout 和临时目录产生，不依赖原开发者的机器目录。它生成新的示例应用，不修改已有业务工程。

```sh
node --version
npm ci --ignore-scripts
npm run delivery:pack
export FOUNDATION_ARCHIVES="$(pwd -P)/artifacts/foundation-v2/packages"
export FOUNDATION_LAUNCHER="$(mktemp -d)"
cd "$FOUNDATION_LAUNCHER"
printf '{"name":"foundation-launcher","private":true}\n' > package.json
npm install --offline --ignore-scripts --save-dev --save-exact \
  "$FOUNDATION_ARCHIVES/foundation-native-consumer-0.1.0-next.37.tgz" \
  "$FOUNDATION_ARCHIVES/foundation-federation-build-0.1.0-next.3.tgz" \
  "$FOUNDATION_ARCHIVES/foundation-core-0.1.0-next.0.tgz" \
  "$FOUNDATION_ARCHIVES/foundation-module-contracts-0.1.0-next.0.tgz"
./node_modules/.bin/foundation-native-consumer \
  --destination "$FOUNDATION_LAUNCHER/ConsumerA" \
  --name ConsumerA --application-id org.example.consumera \
  --base foundation \
  --foundation-packages-dir "$FOUNDATION_ARCHIVES"
cd ConsumerA
npm install --ignore-scripts
npm run typecheck
```

检查安装来源，而不只看 `npm install` 退出码：

```sh
npm ls @foundation/core @foundation/native-session react-native
node --input-type=module -e 'import fs from "node:fs"; const lock=JSON.parse(fs.readFileSync("package-lock.json","utf8")); console.log(lock.packages["node_modules/@foundation/native-session"]); console.log("symlink:", fs.lstatSync("node_modules/@foundation/native-session").isSymbolicLink());'
```

期望是精确版本、对应 tarball／registry 来源和 integrity，且不是源码 symlink。保留应用 `package.json`、lock、宿主源码提交、依赖及 APK／APP／HAP 哈希；不要把临时 `node_modules` 或构建缓存当作验收证据。这个 Foundation 示例需要原生构建才能运行，不提供 Connectivity 示例的 `test:contract`。如只验证网络状态能力，按生成器指南使用默认 Connectivity profile；其 mock 合同同样不证明平台网络事件已经运行。

私有源可用后，由管理员提供受控 HTTPS 地址和账户；按[自部署包源](package-registry.md)配置 scope 与独立凭证，再执行：

```sh
# 替换为管理员提供的实际地址；本指南不会启动或部署服务。
export FOUNDATION_NPM_REGISTRY='https://packages.your-company.example/'
npm install --save-exact @foundation/connectivity@0.1.0-next.2 \
  --registry "$FOUNDATION_NPM_REGISTRY"
```

精确版本不可覆盖。不要重打包已发布版本、把同版本新字节上传为“修复”，或将测试 registry 的临时端口写入长期应用 lock。公共依赖与内部 scope 的代理策略见包源指南。

## 3. 对已有应用升级和回退

以下命令演示默认 Connectivity 示例的依赖升级，不是 Foundation 原生 Session 的数据迁移脚本。Foundation 宿主需要按[NativeSession 接入](native-session-integration.md)迁移可信初始化、原生依赖和宿主配置，再构建并运行对应业务回归。

在应用的评审分支操作，先保存升级前提交、lock、制品和故障基线。以下路径通过环境变量传入，须指向归档中已核对 SHA 的真实包；不要为了回退临时重建旧版本。

```sh
# 先由操作者设置 FOUNDATION_PATCH_TARBALL 为所选 SDK 中已验 SHA 的修复包绝对路径。
: "${FOUNDATION_PATCH_TARBALL:?请先设置已核对 SHA 的修复包绝对路径}"
npm install --ignore-scripts --save-exact "$FOUNDATION_PATCH_TARBALL"
npm run typecheck
npm run test:contract
npm ls @foundation/connectivity
```

审查 `package.json` 和 lock 的差异；若只升级 Connectivity，其他包意外变化需要解释。重跑业务取消、订阅释放和网络状态相关回归；`test:contract` 本身没有覆盖本次全部重入缺陷。维护者可在 checkout 用 `node --test packages/foundation-connectivity/upgrade-regression.test.ts` 运行三条专项用例；验证已安装版本时应将测试 import 改为公开包名，不能仍读取仓库源码。已有[升级验证工具](../../tests/consumers/registry/upgrade.mjs)正是以已安装包运行这些用例。

精确依赖图一起升级时，先检查全部 direct／peer 坐标。若 npm 在旧 virtualTree 上仍解析旧版本，可在相同深度的空 sibling 目录用完全相同的新 manifest 正常生成 lock，逐项核对第三方版本／resolved／integrity，再将该 npm 生成的 lock 用于原应用 `npm ci`。保存原 lock 基线，不手编 lock 坐标，不用 force 或 legacy-peer-deps。本轮 R27 已按此路径保留全部 814 条第三方 lock 记录。

决定回退前，核对旧版本是否仍兼容当前宿主、原生依赖和数据，以及是否重新引入已知缺陷。核对通过后的依赖恢复命令形式为：

```sh
# FOUNDATION_PREVIOUS_TARBALL 必须是经过核对的归档旧版本。
: "${FOUNDATION_PREVIOUS_TARBALL:?请先设置已核对旧包的绝对路径}"
npm install --ignore-scripts --save-exact "$FOUNDATION_PREVIOUS_TARBALL"
npm run typecheck
npm run test:contract
```

也可从已审核的旧提交恢复成套应用源码与 lock，再执行 `npm ci`；不能只恢复一份旧 JS 与不匹配的原生／lock 组合。不要删除用户数据、重置密钥或降低校验来让回退“通过”。回退后仍要构建受影响平台和验证业务行为。

**本次 `.1 → .0` 回退确实重现重入缺陷，因此 `.0` 不应作为这个缺陷场景的安全生产回退版本。** 本轮实际演练是 `.0` 失败 → `.1` 通过 → `.0` 再失败 → `.1` 恢复通过，使用同一完整生成应用的 npm 依赖树；业务／原生源码不变。结论见[升级收据](../../artifacts/foundation-v2/package-registry-upgrade/verification.json)和[无关依赖对照](../../artifacts/foundation-v2/package-registry-upgrade/unrelated-dependencies-audit.json)。没有重新构建或安装原生二进制，不能据此宣布三端原生升级、OTA 或任意旧版安全回退通过。

## 4. 三端重新构建时的区别

| 平台    | 当前独立 profile                                  | 构建与启动要点                                                                                                                                                             |
| ------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Android | RN 0.84.0、JDK17、Gradle9.0.0、SDK／build tools36 | `gradle -p android assembleDebug`；默认共享 `~/.gradle`。Debug 先 `npm start`，并对自己的设备执行 `adb -s SERIAL reverse tcp:8081 tcp:8081`；运行身份和 Metro 注册名须一致 |
| iOS     | RN 0.84.0，标准 CocoaPods／Xcode                  | 应用中执行 `(cd ios && pod install)`；使用 `.xcworkspace` 和对应 scheme；Release 应有非空 `main.jsbundle`，新工程用 Xcode 默认 DerivedData                                 |
| Harmony | 独立 RN 0.84.1、RNOH／CLI0.84.4 profile           | 更新 npm JS 与所需 HAR 后，独立 `ohpm install`，`npm run bundle:harmony`，再按生成的 `harmony/README.md` 构建 HAP；ArkTS 和 C++ 工厂都要接入                               |

鸿蒙不能与移动双端强拼一个 npm 依赖树。HAR 版本、编译 API、设备 API、架构和实际验证范围分别记录；peer 允许并不等于所有版本组合都测试过。完整命令与已验边界见[接入指南](connectivity-integration.md#已验证的组合)。正式签名、真机、独立环境、完整网络切换与销毁恢复仍按各自证据判断。

## 5. 用公开契约定位错误

只从包的公开 `exports` 入口导入 SDK，包括明确公开的子入口，例如 `@foundation/session/fenced-v2`；不直接引用包内 `src`、`dist` 或私有文件。完整声明在 [Core](api/core.api.d.ts)、[Network](api/network.api.d.ts)、[SDK](api/sdk.api.d.ts)、[Connectivity](api/connectivity.api.d.ts)及各包 API 文件。声明没有覆盖全部运行语义，需结合对应包 README 与回归。

| 现象／公开错误                                          | 首先检查                                                           | 处理边界                                                                                                                    |
| ------------------------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `ScopeError.code` 为 `cancelled`／`timeout`／`disposed` | 调用 signal、超时值和 scope 生命周期                               | disposed scope 不再继续发请求；释放要幂等，不吞掉取消来无限重试                                                             |
| `NetworkError.code`                                     | `requestId`、status、注入 transport／auth 的脱敏错误上下文         | code 有 cancelled、timeout、tls、connection、http、parse、auth、invalid-request；不能将所有错误映射成“无网”                 |
| `Unsupported capability or protocol`                    | `FoundationClient.supports()`、声明 capability 与 protocolVersion  | 缺能力不得继续调用；Core／SDK 是否按精确依赖保持单一身份                                                                    |
| `invalid-connectivity` 或 `closed: invalid`             | 精确字段、schemaVersion、realmId、sequence、disconnected/type 组合 | 校验失败不能改原始数据硬凑“成功”；保存脱敏样例与版本，调查上游绑定                                                          |
| `closed: unavailable`／start 拒绝                       | 原生模块是否注册、getSnapshot 拒绝、事件源是否支持订阅             | 原生 `E_UNSUPPORTED` 表示请求协议不支持，`E_DISPOSED` 表示绑定已关闭；JS 启动错误统一关闭为 unavailable，保留原始拒绝作诊断 |
| `closed: disposed`                                      | 页面是否卸载、调用方是否主动 dispose                               | 终态是正常生命周期边界，后续 start 拒绝；新生命周期创建新 observer                                                          |
| 网络连接但 `permitsPrefetch=false`                      | validated／expensive／constrained 的未知值                         | iOS validated=unknown、Android／Harmony constrained=null 是保留差异；不要伪造 yes/false。它不是服务器探活结果               |
| npm 401／403／内部版本不存在                            | 实际 scope registry、凭证位置、账号权限、精确版本                  | 内部源缺包应失败，不回落公网或源码；token 不进日志／仓库                                                                    |
| 原生 `FoundationConnectivity` 缺失／重复类              | autolink、Pod、两层鸿蒙工厂、旧宿主残留编译项                      | 删除旧重复注册的迁移须评审，不是复制一份实现；用实际平台重建验证                                                            |

收集最小诊断包：应用与能力版本、Git 提交、npm／Pod／ohpm lock、平台组合、制品 SHA、操作顺序、错误码／requestId、脱敏日志。不要采集 token、凭证或未脱敏深链。当前没有覆盖所有模块／release 原生错误的统一对外错误表；不能臆造全局错误码。

## 6. 两个真实故障的只读定位路径

**已安装 `foundation` 命令退出成功但没生成文件。** npm bin 通常是符号链接；历史入口只比较调用路径与模块文件地址，未归一化 symlink，导致命令分支未执行。维护者检查安装版本和输出目录，再只读查看 [CLI 入口](../../tools/cli/src/index.mjs)的 `fs.realpath(process.argv[1])` 判断和[别名回归](../../tools/cli/test/create-consumer.test.mjs)。不要用复制 bin 文件绕过问题或覆盖已有消费者目录。当前源码修复有回归依据，但不能由此证明任意旧 tarball 已含修复；核对实际安装包 SHA。

**Connectivity 第二个监听者收到 `[1, 0]`。** 同步事件源允许监听者在收到快照 0 时触发事件 1；历史逐监听者直接投递让后面的监听者先收到新事件，再收到旧快照。这不是系统网络切换延迟。检查实际安装版本、同 realm 序号和回调是否重入，再查看 [`.1` 变更](../../packages/foundation-connectivity/CHANGELOG.md)、[观察器实现](../../packages/foundation-connectivity/src/index.ts)和[三条专项回归](../../packages/foundation-connectivity/upgrade-regression.test.ts)。修复按批次排队投递，并保留取消／终态围栏。不要在业务中忽略所有低序号来掩盖上游顺序问题。

鸿蒙页面白屏还需区分模板加载时序与能力包错误：[已修复模板](../../tools/native-consumer/templates/harmony/entry/src/main/ets/pages/Index.ets)让 `RNApp.jsBundleProvider` 持有资源 provider，避免在 `onSetUp` 提前运行 bundle、错过完成事件。既有宿主需同步模板入口，单独升级 Connectivity `.1` 不会修复它。设备和失败记录见[鸿蒙验收](../../artifacts/foundation-v2/connectivity-harmony/device/verification.json)。以上是可追溯定位路径；尚未组织第三方维护者脱离原作者的独立演练。

## 7. 模块签名与安装恢复不能随 npm 升级改写

npm tarball 的 integrity、制品 manifest 的 artifactId／签名和 release 授权是不同边界。按[模块协议规范与差异](module-protocol-parity.md)，artifactId 绑定 canonical manifest 内容，文件清单绑定路径、大小和 SHA；artifact 验签不等于通过 release／decision 的 scope、generation、TTL 和 grant 校验。

遇到签名、依赖、路径或兼容判定失败，保留原始制品与错误，先检查宿主组合和发布输入。禁止下载后改 manifest、删除能力要求、重命名资源、替换签名字段或修改 artifactId 来绕过门禁。需修复内容时，由构建／发布链重新生成库存和不可变身份、重新签名并发布新制品；不要手工复用旧签名。

module-only 的 candidate／健康确认／回退不能代替全局 release 的 Boot／realm／outbox 恢复。不能手改 current pointer、清空恢复状态、降低代际或重放过期授权；使用已经支持的发布回退路径，并独立验证其平台恢复与数据兼容。Harmony 发布路径预检已实现；旧 candidate 的原生早诊断及其他平台协议差异仍待收敛，详见规范文档，不能声称三端全部同向量已通过。

## 8. 本轮可执行门禁与尚待工作

维护者从 checkout 可运行 `npm run delivery:verify`、`npm run delivery:format` 和 `npm run protocol:test`。这些命令包含构建、公开声明、已安装消费者及协议用例；不是设备／签名门禁，也不会部署长期源或 runner。API 基线差异应先审查行为、版本和 CHANGELOG，不在 CI 自动刷新基线。

已完成的 registry 下载与 JS 修复演练见[包源指南](package-registry.md)。长期 HTTPS 包源、独立 runner、干净机器、真实原生修复的二进制升级、全生命周期及第三方接手演练仍单独列为待验。本指南不将只读文档、模拟绑定或一次本机验证替代这些工作。

新文件／网络 SDK 的接入与当前平台差异见[完整指南](native-files-integration.md)。若 npm 为某个 SDK 安装了嵌套的另一个首方版本，先修正整个依赖图和 lock，禁止以复制源码或强制忽略依赖来“修复”运行时身份差异。单个 Network 合成版本升降级的本机测试不证明这样的混版受支持。

AppInfo／Environment 接入与故障说明见[指南](app-info-integration.md)。安装身份失败不得用删除文件或自动生成新身份绕过；原生 FIFO 修复和新库迁移要以原生构建及相应升级运行证据验证，不能用 JS bundle 替换代替。

iOS 宿主的 UIScene 迁移随生成器 `.1` 交付；既有 App 仍需显式合并 Swift、plist 和 target Sources，重新构建。步骤与 Boot／Recovery 约束见[场景迁移指南](ios-scene-migration.md)，不会由 JS 热更新或只升级能力依赖自动完成。

Lifecycle SDK／原生库的安装、严格信封、事件有序投递、资源释放和三端差异见[接入指南](lifecycle-integration.md)。原生抽取需要重建安装包；JS 协调器修复可以按已验证的模块发布流程更新，但不得假设 JS 替换同时更新原生库。
