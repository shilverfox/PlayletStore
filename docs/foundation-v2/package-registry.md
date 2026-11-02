# 自部署 npm 发布源

状态：采用成熟开源 Verdaccio，不自研 npm registry。此入口覆盖 JS、原生源码依赖包和生成器的分发；Android/iOS/Harmony 的实际编译与设备验收仍走各端门禁。

## 可复现运行

2026-10-24 从 npm 官方 registry 核实并固定 **Verdaccio 6.10.7**（上游 engines >=22），本项目运行环境固定 Node 24。`services/package-registry/package-lock.json` 锁定全部依赖；`bcryptjs@3.0.3` 用于离线预置 bcrypt 密码哈希。本机 Docker daemon 不在线，所以本轮选择 Node 运行，未声称 Docker 部署通过。

```sh
npm ci --prefix services/package-registry --ignore-scripts --no-audit --no-fund
export FOUNDATION_REGISTRY_STATE=/absolute/persistent/foundation-registry
# 从密码管理器读取 >=20字符随机密码，以 stdin 传入，不能作为命令行参数。
your-secret-manager-read-command | node tools/registry/provision.mjs
npm start --prefix services/package-registry
```

`FOUNDATION_REGISTRY_STATE` 必须是仓库外的持久目录。首次 provision 以排他方式创建 `htpasswd`，再次执行会拒绝覆盖；请使用权限受控的管理流程轮换已有账户，不要删除线上密码文件。默认端口 4873，通过 `FOUNDATION_REGISTRY_PORT` 可更改；服务始终只监听 `127.0.0.1`。生产网络访问应通过由运维配置的 HTTPS 反向代理和访问控制，本仓库未部署公网入口或证书。

配置来自 `services/package-registry/config.yaml`，启动器仅替换持久路径和端口，写入 state/config.yaml。`state/storage` 保存包与 Verdaccio token 签名秘密，`htpasswd` 保存账户哈希；整个目录须限制访问并备份。备份和恢复应在停止服务或一致性快照条件下进行，同时恢复 storage 与账户文件。本轮尚未进行故障恢复演练。

权限：只有预置 `foundation-publisher` 可发布 `@foundation/*`；已认证用户可读取内部包；禁止自注册，禁止匿名写入，禁止普通公共 scope 写入和撤包。内部 scope 不配置 npm uplink，内部版本缺失直接失败，避免落到公网同名包。公共 npm 依赖只读代理到官方 registry。若需要独立只读账户，应由管理员增加 htpasswd 记录；它不获得 publisher 身份。

## 发布与消费者

首次连接（本机）可以交互登录；服务关闭注册，必须使用现有账号：

```sh
npm login --auth-type=legacy --registry http://127.0.0.1:4873/
npm publish /absolute/package.tgz --ignore-scripts --tag next --registry http://127.0.0.1:4873/
npm install --save-exact @foundation/native-consumer@0.1.0-next.37 --registry http://127.0.0.1:4873/
```

token 放在个人/CI 临时 npm userconfig，chmod 600，不提交源码或归档；CI 使用凭证管理。消费者推荐在项目 `.npmrc` 只配置 `@foundation:registry=https://your-registry/`，凭证单独注入，公共依赖仍使用官方 registry。发布不允许覆盖版本；修复发新版本，消费者更新精确版本并保留 lock。发布前执行打包边界与契约检查，发布后验证真实下载字节；版本号变化本身不能证明原生修复。

## 本地自动化验证

```sh
npm run delivery:pack
node tests/consumers/registry/verify.mjs artifacts/foundation-v2/packages artifacts/foundation-v2/package-registry
```

脚本只启动随机 loopback 端口；密码随机生成，预置哈希，使用真实 HTTP 登录，所有请求和 npm 输出不记录凭证。它执行匿名 PUT 拒绝、自注册拒绝、当轮目录登记包实际 npm publish（该历史截点16包；首轮6包；当前 R27 为43包，不能据此声称全部43包已重新registry发布），认证读取 Manifest 与 tarball SHA 校验、从 registry 安装真实生成器 bin、生成两个不同身份的 Android/iOS 薄壳、完整 npm 依赖安装和 mock 契约测试。lock 中的内部依赖必须指向当前 registry，拒绝 workspace links。完成后停止 registry、删除临时消费者及 token、删除本批测试状态。旧六包与升级历史批次曾保留受限 `~/.cache/foundation-registry-*` 包缓存，其具体路径记录在历史报告中；本轮不会操作这些历史目录。

报告位于 `artifacts/foundation-v2/package-registry/verification.json`，日志包含原始 HTTP 状态及 npm publish/install/test 输出。首次认证失败 red 证据单独保存，修复的是登录客户端使用方式，并没有放开注册或发布策略。消费者 lock 证据中的临时端口用于溯源，不能直接作为生产项目 lock 使用。

`ci/Jenkinsfile.package-registry` 将同一流程放入独立 Node24 runner；本轮只有本机实跑，Jenkins job/runner 未部署。脚本不是发布生产版本的流水线。完整三端设备、真实原生修复版本升级、正式 TLS、发布审批与灾备恢复仍须独立验收。

## 官方依据

- [Verdaccio 配置、存储与默认权限](https://www.verdaccio.org/docs/configuration/)
- [认证、htpasswd 与禁用注册](https://www.verdaccio.org/docs/authentication/)
- [npm 官方 Verdaccio 元数据](https://registry.npmjs.org/verdaccio/6.10.7)

## 真实修复版本升级验证

`tests/consumers/registry/upgrade.mjs` 使用**完整生成 App 的同一个 package.json 与依赖树**验证升级。它通过 registry 安装生成器与基线 `.0`；应用 ID 和原生/React 源码保持不变，安装真实 FIFO 重入修复 `.1`，再退回 `.0` 重现缺陷，最终恢复 `.1`。每阶段运行安装包中的公开接口回归，保留 npm 输出、测试输出和 lock。回退阶段预期重现旧错误，不宣称业务回退后安全。修复只涉及 JS Connectivity 观察器，原生实现和 HAR 不变；本轮不重新编译原生，不能据此证明原生二进制升级。

```sh
# 可复用已停止的本机测试 registry 的持久缓存；勿对运行中的服务并发操作此目录。
FOUNDATION_REGISTRY_STATE=/absolute/retained/test-registry \
node tests/consumers/registry/upgrade.mjs \
  artifacts/foundation-v2/registry-delivery/packages \
  artifacts/foundation-v2/registry-delivery/patch-packages/foundation-connectivity-0.1.0-next.1.tgz \
  packages/foundation-connectivity/upgrade-regression.test.ts \
  artifacts/foundation-v2/package-registry-upgrade
```

这里的 `.0`/`.1` 是本轮不可变发布输入，重放时使用归档的对应 tarball，不用当前源代码重新打包并覆盖旧版本。报告声明同一 App 的版本、源码哈希和精确安装来源。升级脚本只允许一次性本机测试状态，不是管理线上账户的工具。`verify` 创建带本机 uid 和真实目录身份 marker 的测试状态；`upgrade` 复用目录必须 marker 匹配且 `htpasswd` 不存在，普通服务目录和活跃测试状态均在写入之前拒绝。三条边界测试覆盖拒绝时旧账户内容不变及复制 marker 拒绝。

本轮结果：六包发布和原字节读回、两个完整消费者依赖安装均通过。独立完整 App 的 `.0` 对最终三条重入/取消回归全部失败；`.1` 全部通过，回退 `.0` 再次全部失败，最终 `.1` 全部通过。对比四阶段 lock，除根声明和 Connectivity 自身条目外，所有依赖条目均保持不变；生成 App 业务和原生源码哈希不变。验收器初版误把 manifest 键顺序差异判为变化，失败记录保留，现以结构深比较验收。

## 13 包与运行依赖发布验收（2026-10-25）

新增 NativeFiles、Files SDK 和 NativeNetwork SDK 后，发布输入扩至当前目录中的 13 个冻结 tarball，按 delivery catalog 的精确身份检查。旧六包批次记录保留。

Native HTTP 包携带已审查的 curl/mbedTLS 离线源归档，压缩后约 8.56 MB；npm publish 将归档按 base64 放入 JSON 请求，传输约 11.4 MB。默认请求上限实际导致 `E413`，失败原始日志见 `artifacts/foundation-v2/files-network-sdk/registry-body-limit-red/`。配置只增加显式 **`max_body_size: 20mb`**，没有无限放宽。正式代理若另设请求上限，须与此有界策略协调。验证同时发出大于 21 MiB 的已认证请求，要求继续返回 413。

```sh
node tests/consumers/registry/verify.mjs \
  artifacts/foundation-v2/files-network-sdk/packages-final \
  artifacts/foundation-v2/files-network-sdk/registry
```

两个生成消费者在完整 RN 依赖树中精确安装全部 13 包。`@foundation/native-network` 的 `zod@4.3.6` 是第三方运行依赖，走既有公共 npmjs uplink，既不把 Zod 源码复制进 SDK，也不把它作为内部包发布。消费者 lock 必须记录 Zod 精确版本与本机 registry 下载地址；Verdaccio 原始日志记录官方 npmjs 上游请求。内部 `@foundation/*` 仍不代理公网，缺失包必须返回 404。

本批验收使用新建、带 marker 的测试状态；完成后清理临时消费者、registry 进程以及本批临时 state。旧历史六包/升级批次保存的缓存不受影响。这里只证明本机隔离发布、读取与安装；用户暂不部署长期包源及远端 CI，此项没有改变。原生构建、HAR/Pod/Gradle 集成与设备运行需引用各自独立验收记录。

## AppInfo 批次

第九批截点的十六个登记包（含 NativeAppInfo／Environment／AppInfo）已再次在全新一次性本机 Verdaccio 实际发布、认证读取并逐包匹配冻结 SHA；两个完整应用身份均精确安装全部十六包和 Zod 4.3.6。证据见[本轮包源验证](../../artifacts/foundation-v2/app-info-sdk/registry/verification.json)。本批沿用已验证的有界 20 MB 请求策略与内部 scope 无公网回退策略，没有修改长期服务；测试进程、状态与消费者已清理。此处不推导远端 CI、长期可用性或原生运行通过。

## UIScene 模板批次

生成器独立升级 `.1` 后，最终十六包再次用新建的临时 registry 完成真实发布／下载 SHA 核验及两个完整消费者精确安装。[本批报告](../../artifacts/foundation-v2/ios-scene/registry/verification.json)保留版本和安装来源，测试服务与临时状态均已清理；另外十五包与 AppInfo 批次字节相同。既有原生工程仍需按[迁移步骤](ios-scene-migration.md)更新宿主并重新构建。长期包源与远端 CI 继续暂不部署。

Security 抽取版 `.0`（R1）已在全新一次性 loopback 包源发布并认证读取全部二十包，逐包 SHA 与冻结归档相同；两个完整消费工程精确安装二十包及公共运行依赖。见[本轮记录](../../artifacts/foundation-v2/native-security/registry-final-r1/verification.json)。测试服务、发布账号、状态目录和消费工程已清理；长期包源与独立远端 runner 仍按用户要求暂不部署。

Security 传输修复版 `.1`（R2）另以全新一次性包源完成二十包认证发布／下载 SHA 与两个完整消费者精确安装，服务和临时状态已清理，见[独立 R2 记录](../../artifacts/foundation-v2/native-security/registry-final-r2/verification.json)。该结果仅证明 `.1` 分发，不能覆盖之后发现的 iOS BOM 缺陷，也不能充作 `.2` 候选验收。

最终 BOM 修复候选 `.2`（R3）也已独立完成二十包发布／认证下载 SHA 和两个完整消费者精确安装，见[最终 R3 记录](../../artifacts/foundation-v2/native-security/registry-final-r3/verification.json)。本次使用新的临时服务与状态，完成后均删除；另十八个归档与 R2 字节相同。SDK 行为和真实原生运行见各自报告，不从包源验证推导。

安装文档修复 `.3` 新批次完成二十包真实发布／读取、两个完整消费者精确安装，见[`.3` 包源验收](../../artifacts/foundation-v2/security-documentation/registry/verification.json)。只有 Security 两包的文档和版本元数据变化，其他 18 档不变；临时服务／状态已清理，仍无长期或远端部署。原 `.2` 发布记录保留，其文档缺口没有被新包覆盖。

Permissions 完整交付新增 SDK／原生两个 .0 包，当前二十二包已在新的临时 loopback 包源实际发布、认证读取，逐包匹配冻结归档；两个完整消费者精确安装并核验物理身份和锁。见[二十二包分发记录](../../artifacts/foundation-v2/permissions-delivery/registry-candidate-r1/verification.json)及[独立复核](../../artifacts/foundation-v2/permissions-delivery/independent-candidate-registry-r1.json)。原二十包字节不变。服务、状态和临时 SDK 消费者已清理；仓库外原生构建消费者及实际 OS 验收分别记录，不从 npm 安装推导。长期部署继续按用户要求暂缓。

## 普通 Node 消费者与 Session 最小闭包

已有冻结包可通过同一个正式验证工具检查普通 Node 接入，无需生成移动宿主：

```sh
node tests/consumers/registry/verify.mjs /absolute/frozen-packages /absolute/new-evidence --node-consumers
node tests/consumers/registry/verify.mjs /absolute/frozen-packages /absolute/new-minimal-evidence --minimal-session-consumers
```

第一个 profile 的两独立消费者精确依赖全部候选包；第二个 profile 只执行普通 `npm install --save-exact @foundation/session@0.1.0-next.0 @foundation/scoped-storage@0.1.0-next.0 --registry <loopback>`，仅允许 Session、ScopedStorage、Core、Image 四包安装闭包。两个 profile 均正常运行 `npm install` 和 `npm ci`，没有 force、legacy-peer-deps、omit、ignore-scripts 或关闭 lock 的绕行。逐包检查 registry URL、精确版本、tarball SRI 和非 workspace 链接，`npm ci` 后锁文件必须字节不变。

Session profile 对真实安装包检查单份 Core/Storage 解析和 Core 类身份，并实际导入 Session 五个公开入口与 ScopedStorage 根入口。npm 解析可查询可选 peer 的元数据，但最小闭包不能安装 React、RN 或构建工具。此项只证明普通 Node 依赖交付，不等价于原生会话持久化或系统密钥库运行验收。每次均使用新建 loopback 测试服务，结束后清理进程、消费者与测试 state，不部署长期包源。
