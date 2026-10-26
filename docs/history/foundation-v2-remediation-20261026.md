# Foundation v2 整改历史

归档日期：2026-10-26。以下保留迁移前状态页和各批次当时的版本、结果及未完成项，不追溯修改历史结论；其中“当前”“待办”“测试暂缓”均属于原截点。现状以[当前整改看板](../foundation-v2/remediation-status.md)和[当前测试报告](../foundation-v2/testing-report.md)为准。

## 迁移前状态页快照

更新：2026-10-25。实现交付后已按用户要求恢复测试；全量回归 1209 项通过，最终候选 41 包完成公开检查和仓库外安装。原生端口、系统运行和构建结果见[当前测试报告](../foundation-v2/testing-report.md)。以下当前状态与下方历史批次分开，不累计历史数字为新实现覆盖率。

| # | 整改项 | 当前实现 | 本轮之外 |
| --- | --- | --- | --- |
| 1 | 版本依赖交付 | 41 个公开包；CLI `.9` 生成版本依赖薄壳；最终归档正常 npm install／同锁 npm ci、两个身份 SDK 消费通过 | 真实生产发版与独立团队升级验收 |
| 2 | 原生能力边界 | 11 个 native-only 包与 Connectivity；完整 Session 迁出移动双端，Harmony 独立 owner 首次／冷启动与真实 HUKS 已验证；移动双端原生故障端口通过 | 历史生产安装保留数据覆盖迁移与真机；当前薄壳运行范围见测试报告 |
| 3 | 统一模块协议 | 公开 ModuleContracts／portable validator／ModuleRuntime／ReleaseRuntime；产物格式按平台，身份／依赖／兼容／回退有共同契约 | 实际生产构建身份、签名和完整 OTA 设备验收 |
| 4 | 跨端行为一致 | 统一 wire、桥声明与 API 快照；共享向量、移动双端原生故障与 Harmony Session／Image／Debug／HTTP 回归通过 | 平台数据格式与系统依赖仍分别实现；完整历史迁移不能由端口推断 |
| 5 | 可靠性机制 | 风险矩阵和机制依据保留，密钥／持久化／恢复机制不因抽库删除 | 依据真实业务数据评估简化收益 |
| 6 | 自研范围 | 维护库存、成熟替代比较与适配边界落地；通用能力可按依赖替换 | 维护负责人、真实成本和替代试点结果 |
| 7 | 产品与调试边界 | 发布白名单和 644 成员核验通过，生成 BuildProfile 不发布；Production 入口、UI 字体隔离和 Harmony Debug 拒绝实际验证 | 全面安全审计、业务权限和商店正式包检查 |
| 8 | 版本与补丁 | 支持矩阵、补丁用途／退出条件和版本坐标；公开 native/JS 依赖精确配对 | 新工具链与补丁退出的升级测试 |
| 9 | 工程化 | 锁文件、严格编译、公开 API、CI 共用回归清单与 JUnit、原生复现入口和自部署配置齐备；本机同入口回归通过 | 用户明确暂缓远端 runner／长期包源部署；没有远端 CI 运行声明 |
| 10 | 使用者文档 | 快速开始、完整基座生成、能力接入、模块／发布运行时、升级排障与历史入口已更新 | 未参与开发的人独立接入演练 |

当前测试重点：NativeSession 三端、Harmony HTTP／Image／Debug 身份清理、完整薄壳生成器、41 包公开交付。新结果统一落在[测试报告](../foundation-v2/testing-report.md)，下方历史条目中的“待办／暂停”只描述当时截点。

本次测试收口：

- [x] 统一回归 1209 项通过，零失败／错误／跳过；本地和 CI 共用清单、JUnit 与原生专项复现入口已落地。
- [x] 最终 RC3 的 41 包物理安装、同锁 npm ci、公开声明／入口、191 项行为和 22 项 UI 通过。
- [x] 移动双端 579 项原生故障端口、Session／Boot 33 项及 Harmony 去重 520 项通过；组间不累计。
- [x] Android、iOS、Harmony 独立测试薄壳均实际完成首次完整运行／冷启动；测试宿主接线和未覆盖边界逐项记录。
- [x] 修复 Harmony 锁异常路径、生成器类型／头文件接线、Android 合法路径别名误拒及发布白名单问题；保留原红项。
- [x] [最终 SDK](../../artifacts/sdk-distribution/foundation-sdk-20261025-tested-r3.tgz)已生成并回读核验；临时工程清理、测试 App 数据与共享缓存保留。
- [ ] 真机、历史生产安装迁移、业务认证与正式签名未验收；长期包源和远端 runner 按用户要求不部署。

## 历史验证记录

下列批次保持各自当时的源码、版本与验证范围。与当前源码存在差异时，不代表当前版本通过相同验证。


首批 SDK 切片实测（保留原范围）：

- Node 24.19.0 下执行离线 `npm ci --ignore-scripts` 成功，根锁文件可复现。
- 严格 TypeScript 构建、公开 API 声明基线、包依赖／发布文件检查与 Prettier 均通过。
- 新交付回归 8 项、原 SDK 行为 32 项、原生成器与验证计划 26 项，共 66 项相关用例通过，0 失败、0 跳过。
- 两个仓库外消费者通过已安装 CLI 的实际 bin 生成，各自安装真实 npm tarball、通过类型检查，并各自重跑相同 32 项行为回归；重复执行不累计成新用例数。
- Network 代码不变的版本升级／降级机制通过；不代表未来任意功能版本均可回退。
- 四个预发布包合计 16,369 字节（约 16KB），当前临时编译与消费者目录均清理。没有创建额外原生缓存或复制 Pods／node_modules。

详细摘要：[verification.json](../../artifacts/foundation-v2/verification.json)、[消费者记录](../../artifacts/foundation-v2/consumer-verification.json)、[JUnit](../../artifacts/foundation-v2/delivery.junit.xml)、[迁移库存](../../artifacts/foundation-v2/migration-inventory.json)。

首批 SDK 阶段仅写入 CI 配置，未部署远端 runner、发布 registry 或构建原生包。第二批的原生构建与运行单列如下，旧验收不追溯改写。

## 第二批：Connectivity 原生交付

- [x] 严格 JS 编译、公开声明、21 文件真实 npm 打包通过。移动双端实现对照原源码，仅 Android namespace 改动；Harmony 专属 C++ delegate 不带宿主 release handler。
- [x] 原宿主 Android 库／APK、iOS 双架构 Release、Harmony HAR／双 ABI HAP 实际构建通过。
- [x] 新静态生成器产生仓库外薄壳；Android／iOS 两工程分别构建，Harmony 两身份顺序复用一个外部原生构建区。依赖来自实际 npm／HAR，未链接能力源码。
- [x] 三端两身份均有模拟器原生状态与同安装进程冷启动证据。Android 使用 Debug＋Metro；iOS Release 与 Harmony unsigned HAP 内嵌 JS。
- [x] Android A 观察到真实系统网络切换与递增序号；断开过程为 unknown，另一次断网冷启动为 disconnected，原记录保留。
- [x] 修复 Harmony RNApp 模板加载时序引发的白屏，保留失败产品和日志；库与冻结 npm 包未修改。
- [x] 快速回归 23 项通过；受影响相关回归另有 61 项通过（与快速组重叠，不相加）；两个安装后 SDK 消费者各通过同一套 36 项行为用例。
- [x] review 发现的新生成器 CI 遗漏已修复；本地格式及安装后消费者检查通过。临时工程、依赖和新 DerivedData 已删除，本轮模拟器与 Metro 已停止。
- [ ] iOS／Harmony 网络切换未验；Harmony 正常网络控制被设备权限拒绝。进程内销毁、监听泄漏和真机仍待。
- [ ] 自部署发布源、真实修复版本升级、独立 runner／干净机器和第三方接入仍待，第一轮整体尚未完成。

[本轮汇总](../../artifacts/foundation-v2/connectivity-extraction/verification.json) · [接入指南与平台矩阵](../foundation-v2/connectivity-integration.md)。

## 第三批：版本化生成器、包源与真实修复升级

- [x] 独立 `@foundation/native-consumer@0.1.0-next.0` 已纳入 workspace／catalog／发布检查；实际安装后的 CLI 可生成两个身份及各端 profile，不要求读取基座源码。
- [x] 修复 npm bin 符号链接空执行及鸿蒙 README 占位符问题；原始红例保留，新安装回归通过。
- [x] 固定 Verdaccio 6.10.7 与独立锁文件；六包本机发布、HTTP 下载 SHA256 核验、两个完整 App 的 registry 安装通过；匿名写入 401、自注册 409。
- [x] Connectivity 同步适配器真实重入缺陷已修：FIFO 投递，保留 dispose／取消订阅围栏；`.1` 与 `.0` 的 16 个原生文件逐字节相同。
- [x] 同一完整 App 仅升级 Connectivity 依赖／lock，`.0` 三例失败 → `.1` 三例通过 → 回退三例失败 → 恢复三例通过。源码与其他依赖未变，回退不宣称保留修复效果。
- [x] 快速回归 31 项通过；包源服务依赖离线安装与测试状态目录保护通过；没有活动 registry 或临时 App 残留。
- [ ] JS 补丁的三端设备验证、原生二进制升级、独立使用者演练仍待。
- [ ] 长期包源／远端 runner 部署按用户 2026-10-24 指示暂缓，继续其余整改；未将本机结果描述为生产部署。

[自部署指南](../foundation-v2/package-registry.md) · [包源证据](../../artifacts/foundation-v2/package-registry/verification.json) · [真实升级证据](../../artifacts/foundation-v2/package-registry-upgrade/verification.json)。第四批共享协议、场景风险与维护／补丁证据见下。

## 第四批：协议行为、Hermes 回归与维护依据

- [x] Android／iOS 实际 RN/Hermes 分别通过 FIFO、重入 dispose、取消订阅三条修复场景，同时读取真实原生网络状态；实际加载 bundle/source map 与 `.1` 安装包内容一致。
- [x] 本次复用已构建原生二进制；iOS 仅替换内嵌 JS，Android 使用 Metro。没有把此项描述为原生二进制升级或同一 App 源码不变升级演练。
- [x] 共享向量运行真实 Node／portable validator、P-256 验签、HTTP 下载和磁盘 installer，覆盖合同拒绝与 module-only 健康／失败恢复；145 项通过。不是原生桥或全局组合回退设备验收。
- [x] SDK range 对账发现重复裸版本语法差异，先红测再修复 portable；审计当前可读 JSON/JSON5 的 509 个字符串范围，未见非法发布语法。归档、远端及过大文件仍有审计缺口。
- [x] 可靠性风险矩阵、八类组件维护库存、支持组合与两项补丁的退出条件已落文档；没有据测试数量删除机制，也没有宣称完成成本收益验证。
- [x] 协议向量已加入本地快速测试及 SDK Jenkins 配置；本机综合相关回归 272 项通过、0 失败、0 跳过（包括协议 145 项及路径发布 54 项，不能再相加）。
- [x] 运行验收临时工程已清理；本次 Metro／指定模拟器正常停止，既有设备身份与状态保留。
- [x] Harmony 全库存路径预检已在生成／新上传／发布激活执行；旧 draft、推广／回滚、灰度 baseline 与 stop 无法绕过。Android／iOS 保留 Unicode，历史 GET／验签可读。
- [x] 独立复核后增加旧发布渠道 resolve 回归，实际 HTTP 拒绝且不签发 grant、不调用签名、不改变渠道；新增 1 项单独通过，不与之前 272 项重复计数。
- [x] 产品／调试边界完成配置审计与只读目录工具；升级、重建、回退及真实故障定位指南已补齐。旧 Android Release 开发签名及主 target 调试依赖仍需构建隔离。
- [ ] 原生签名同向量、旧 candidate 早诊断、原生生命周期／持久恢复、鸿蒙补丁运行仍待。
- [ ] 独立使用者接入／维护演练、生产 target 拆分及正式编译产物门禁仍待，不能由子 agent 自测或文件名无命中代替。

[Hermes 证据](../../artifacts/foundation-v2/connectivity-patch-runtime/verification.json) · [协议修后证据](../../artifacts/foundation-v2/module-protocol-vectors/conformance-verification.json) · [协议对账](../foundation-v2/module-protocol-parity.md) · [可靠性矩阵](../foundation-v2/reliability-risk-matrix.md) · [维护库存](../foundation-v2/maintenance-inventory.md) · [支持与补丁](../foundation-v2/support-and-patches.md)。

[平台发布门禁证据](../../artifacts/foundation-v2/module-protocol-vectors/platform-publication-verification.json) · [发布边界审计](../foundation-v2/product-debug-boundary.md) · [升级与排障](../foundation-v2/upgrade-and-troubleshooting.md)。

[主控验收与当前输入身份](../../artifacts/foundation-v2/remediation-fourth/verification.json)。长期包源及远端 runner 继续按用户要求暂缓；十项整改尚未整体完成。

## 第五批：三端正式构建与调试隔离

- [x] Android 新 production、iOS 新 Production scheme/configuration、Harmony 新 production product/target 已真实构建。原内部 debug/release/default 路径保留，分别有相关编译或构建证据。
- [x] 正式 JS 入口排除诊断页面、fixture、调试 controller 与故障探针；保留移动双端的 Session 身份恢复／清理、配置和升级服务，以及 Harmony 的 Boot／Release 准备核心；三端实际 source map 与对应包关联。
- [x] Android 实际 DEX／manifest／资源排除扫码与 CameraX／ZXing；iOS 实际 compile/link inputs、plist／资源排除内部扫码源及用途声明；Harmony 实际依赖模型、manifest／ABC／资源排除内部页面与 ZXing。不是仅凭文件名无命中。
- [x] 两个移动端的诊断 AppStore catalog 已与正式配置分开；未配置正式 catalog 时明确不可用，不借用诊断目标。
- [x] 身份清理实现共享且保留旧协议；47 项相关 Session／Controller 回归通过，旧 Boot 组装 renderer 9 项通过。测试模型不替代 OS／设备持久恢复。
- [x] 独立复核发现的升级准入遗漏与 iOS bundle 环境覆盖已修复；真实 ProductionApp/UpgradeBoundary 4 项 renderer、真实 shell 拦截 1 项通过，移动双端据新 JS 再次构建 R5，保留 R4 历史。
- [x] 三端基座传输原生桥在 Production 默认 HTTPS-only，iOS 共用实际 SDK predicate、Harmony 使用实际 ETS policy 与 build flag；iOS／Harmony R6 原生构建通过，旧内部行为保留。
- [x] 主控综合回归 298 项、平台边界回归 31 项通过（两组有重叠，不相加）；TypeScript、格式及差异检查通过。
- [x] 构建输入覆盖新增 runtime、共享身份方法、平台源集与独立能力库；实际 mutation 与 child CLI receipt 回归证明旧凭据失效、新构建身份变化。历史签名未改写。
- [x] Harmony 正式构建脚本已固化实际命令、JS map 门禁和摘要归档；SDK 快速 CI 已加入可移植边界回归，远端部署继续暂缓。
- [ ] 本批 Production 产物未安装运行或正式签名，设备入口拒绝、完整生命周期／持久恢复、真机、正式发布仍待；不能用 unsigned 构建通过代替。
- [ ] Harmony 完整业务 Session／App 升级准入接入与三端动态模块执行仍待。新 Production 动态模块与其实际 build profile 的完整兼容／健康／回退仍待；旧 module-acceptance baseline 不支持签发其 Production runtimeId。

[正式构建指南与分平台证据](../foundation-v2/production-builds.md)。本批完成构建隔离这一层，十项整改整体仍未完成。

[第五批主控验收与输入身份](../../artifacts/foundation-v2/production-boundary/verification.json)。

## 第六批：Image 与共享 Storage 原语独立交付

- [x] 新增 `@foundation/native-image`／`@foundation/native-storage` 精确版本依赖，只有原生入口；原生 API 有独立基线，实际 tarball 按文件白名单校验。本批截点共八个登记包，当时未把私有 `@foundation/image` TS／React facade 算成已公开交付；后续交付见第七批。
- [x] Android Image Module／token view／身份账本与共享提交、受控文件原语迁入独立 library；旧 Session／Inbox／Network 引用同一 Storage 实现。iOS Image 与 Crypto／commit primitive 迁为两个 Pod，宿主保留可信配置 adapter。
- [x] 移动双端默认 HTTPS／无 provider；私有请求实际校验已有安装材料，legacy setAccount 也不能绕过。公开图片无需 Session 身份。保留原目录、密钥、AAD、缓存 key、恢复格式与清理协议。
- [x] Harmony 独立 HAR 保留旧 URI 协议，ETS／C++ 双层注册去重；默认与 Production HTTPS，明确不支持移动端 token／durable identity cleanup v2。发现 HAR 含测试成员后已修复发布边界，失败样本保留。
- [x] Android 从实际已安装 npm CLI 生成外部薄壳，经 native-only CLI 识别、显式 Storage settings、实际 AAR／APK 编译通过；iOS 从真实 tarball 安装后，独立 Pod 与薄壳 `.app` 编译链接通过。Harmony 二进制 HAR 仓库外 OHPM 安装及成员核验通过。
- [x] 主宿主的相关原生构建通过；实际 metadata、provider／传输策略和原生配置回归分别记录。主控综合 328 项、发布边界 31 项、runtime／receipt 23 项通过，组间有重叠，不相加。
- [x] 独立复核未发现新增阻塞；Android Storage 手动接线、原生配置冻结、Harmony 协议差异和原生升级要求已进入使用者文档；本轮临时消费者及其独立构建目录按平台清理。
- [ ] 图片设备上的 RN 注册／渲染、真实网络解码与取消竞态、Keychain／Keystore／私有缓存撤销及旧数据升级仍需专项验收；编译与模型测试不能代替。
- [x] 图片 JS facade 版本交付、完整 HTTP 原生库抽取在第七批继续完成，具体范围与限制见下。
- [ ] 其余原生能力包化、私有网络 facade 和业务薄壳迁移继续推进。新原生库仍未完成修复版本二进制升级演练；十项整改未整体完成。

[接入指南](../foundation-v2/native-image-integration.md) · [本批主控证据](../../artifacts/foundation-v2/native-image/verification.json)。长期包源与独立 runner 继续按用户要求暂不部署。

## 第七批：HTTP 原生库与 Image SDK 交付

- [x] 新增 native-only `@foundation/native-http@0.1.0-next.0` 与公开 `@foundation/image@0.1.0-next.0`，共十个登记包；Image 提供纯 JS 根入口及 native／identity／FoundationImage 子入口，声明覆盖完整交付图。
- [x] Android／iOS HTTP 保留完整 v1 传输及 v2 requestFenced，宿主可信 adapter 调用原 Session gate；默认 HTTPS／无 provider。v1 保留 headers，并拒绝所有保留 Session 字段，避免静默降级。download／upload 尚无 Session v2。
- [x] provider 的同步范围、同线程、恰好一次及 work 正常完成均有实际引擎回归；包括 provider 吞掉 work 异常。结果仍在授权 gate 内结算；退休持久化／捕获取消在 gate 内，receipt 仅在 wrapper 验证后发放，持久状态不撤销。
- [x] Android no-replace JNI 迁入独立 Storage `.1`，固定包符号且单份实现；native-image `.1` 精确依赖它，自身原生实现未变，需重建安装包。
- [x] Harmony 独立 HAR／curl NAPI 保留 v1，明确拒绝缺失 Session fenced v2；固定源码包、CA、许可证与 notices 随版本交付，不依赖宿主 native-deps。实际 vendor 字节进入 fingerprint，Production 仍不签发旧 profile 的 runtimeId。
- [x] 三端主正式构建、移动双端从最终 npm tarball 安装的独立薄壳构建、Harmony 二进制 HAR 外部 HAP 构建通过；不是设备或独立干净 runner 验收。
- [x] 主控综合 342 项通过；两个独立 SDK 消费者各重跑同一套 55 项，已安装 Image 组件／adapter 12 项及全部公开子路径类型检查通过。根工具链离线 `npm ci` 可重建，不依赖示例 App 的 node_modules。原生专项与组间重叠分别记录，不累计为独立覆盖数。
- [x] 独立 review 发现公开 native API 登记缺项，已补全 Android／iOS 与 Harmony 全部重导出源，复核无开放问题；正式包文件白名单与当前冻结源逐字节一致。测试、工程副本和缓存没有进入发布包。
- [ ] Image／HTTP RN 注册与真实设备渲染／网络、取消竞态、原生持久身份撤销及原生修复升级仍待。Harmony Session／token 协议差异仍需后续实现或明确拒绝。
- [ ] 私有网络 facade 与其他能力继续按契约迁移；业务薄壳、Production 动态模块准入／健康回退、独立使用者复现与完整发布门禁尚未完成。
- [ ] 长期 registry 与远端 runner 按用户要求暂不部署，本批未正式签名、发布或变更远端服务。

[HTTP 接入指南](../foundation-v2/native-http-integration.md) · [Image 接入](../foundation-v2/native-image-integration.md) · [本批主控验收](../../artifacts/foundation-v2/http-image-sdk/verification.json)。十项整改整体仍在推进。

## 第八批：Files 原生库与文件／网络 SDK

- [x] 完整 Files 迁入独立 Android library、iOS Pod 与 Harmony HAR；共十三个登记包。保留原目录、格式、文件提交和锁生命周期，宿主仅保留初始化与可信 policy。
- [x] 默认禁内部 namespace 清理，三端由原生显式配置，JS 无开关；正式包不借用内部权限。原生方法体保持，未顺带增加事务／持久恢复保证。
- [x] 新增 Files JS SDK 与 NativeNetwork JS SDK 的编译／声明交付；原 host-session-network 完整 fenced 实现与 identity 序列化已迁出，宿主只转发／引用合同，不复制实现。
- [x] 保留 Zod 4.3.6 严格校验，第三方 runtime 依赖显式精确登记并检查真实安装版本；首方依赖继续精确锁定，安装后拒绝重复物理身份。
- [x] 仓库外实际安装发现 RN CLI 漏识别构造注解，已最小修复并重打最终包；保留失败样本。iOS 标准 Objective-C++ 薄壳保留 RN codegen 的 C++ 运行时，无虚假 Storage Pod 依赖。
- [x] 统一描述 Files 共通 16 方法，inspection 单独协商：双端在 Security，鸿蒙在 Files。原生错误与内核差异保留，不能宣称协议完全等价。
- [x] 三端真实主构建、Gradle／Pod／二进制 HAR 外部消费者构建及实际宿主 OS 文件／跨进程锁回归通过。移动双端实际正式 JS map 包含迁出的 Network SDK 来源。
- [x] 主控综合 421 项通过；两个安装后 SDK 消费者各通过同一套 101 项行为回归、公开入口类型检查和身份唯一性检查。组间重叠不相加，native／device 范围分别记录。
- [x] 独立源码与最终十三包复核无开放问题；工作区锁可离线 npm ci 重建。NativeFiles 候选 R1 与最终 R2、历史构建和失败日志分开保留。
- [ ] Files／HTTP／Image 设备 RN 注册与运行、持久恢复与竞态、原生修复升级、其余能力及业务薄壳迁移仍待。Production 动态模块准入／健康回退与三端协议最终一致性也未整体完成。
- [x] 本机隔离 Verdaccio 实际发布／读取十三包并逐包对 SHA；两个完整 App 精确安装全部十三包与 Zod 4.3.6。真实 npmjs 代理 tarball 读取通过；超限发布先红后修为有界 20 MB，大请求仍被拒绝。临时进程、状态与消费者均已清理。
- [ ] 长期 registry／远端 runner 按用户要求暂不部署，本机结果不作为生产部署。

[接入指南](../foundation-v2/native-files-integration.md) · [本批验收](../../artifacts/foundation-v2/files-network-sdk/verification.json)。十项整改整体继续推进。

## 第九批：AppInfo 原生库与 Environment／AppInfo SDK

- [x] 完整 AppInfo 迁入独立 Android library、iOS Pod、Harmony HAR；保留安装身份根、32位小写hex、身份锁、原提交行为与系统信息读取。Lifecycle 等其他宿主能力未混入新库。
- [x] 新增公开 Environment／AppInfo SDK 的编译 ESM 与完整声明；AppInfo 使用精确 Environment 版本依赖，没有跨包源码导入。原逻辑 AST 比对仅有公开依赖导入和类型擦除的 non-null 收窄。
- [x] 真实 OS 复现旧 iOS 在身份文件被换为 FIFO 时阻塞，最小添加 O_NONBLOCK，现有常规文件检查快速拒绝且不改写文件。此项是单独缺陷修复，不宣称所有源码逐字节未变。
- [x] 三端独立库、主工程正式构建及仓库外已安装 npm／二进制 HAR 消费者构建通过。最终十六包的 SHA、白名单、原生 API 与声明闭包经独立复核，无开放问题。
- [x] 本机隔离 registry 实际发布／读取十六包，两个完整消费者精确安装；服务、状态与临时消费者已清理。长期部署继续暂缓。
- [x] 主控综合 428 项通过；两个 SDK 消费者各通过相同 108 项与公开入口类型检查。runtime／receipt 23 项证明实际 SDK dist、包 metadata 与迁移原生源变化会使旧身份失效。组间重叠不相加。
- [x] AppInfo 在 Android 真实 RN／Hermes 中完成初启、realm reload、进程冷启、损坏身份／FIFO 拒绝和原身份恢复；iOS 26.5 真实 RN 以同 JS 对照旧实现与最终安装库，FIFO 旧超时／新快速拒绝，覆盖安装保留原身份。后者是受控旧源码迁移，不是两个曾发布包版本间升级。
- [x] 可重跑 probe、builder／runner 与拒绝错误参数／保护原文件的工具已归入正式测试目录，发布包不包含它们；使用说明见[运行回归](../../tools/runtime-acceptance/README.md)。
- [ ] 三端全部能力的设备生命周期、真实版本修复升级、独立团队／runner 与业务迁移仍未整体完成。
- [ ] 新发现旧 iOS 宿主缺 UIScene，在 iOS 27 启动被系统拒绝；属于已有宿主支持缺口，单独修复主宿主和生成器后需重新构建／运行，不能以本次 AppInfo 库通过代替。

[AppInfo 接入指南](../foundation-v2/app-info-integration.md) · [本批主控验收](../../artifacts/foundation-v2/app-info-sdk/verification.json)。

## 第十批：iOS 场景宿主与版本化模板（本轮范围通过）

- [x] 主宿主与内部／Production 两 plist 接入 UIScene；Boot／可信 adapters 一次准备，场景管理窗口，早到 Recovery 延迟展示，同窗口 retry 与过期 closure 围栏保留。
- [x] 独立复核以实际 Swift 控制流复现错误物理 scene 回调接管问题；修复后错误 session、异 scene、重连后旧回调均拒绝。另以红例修复复用 RN 重连时丢失 connectionOptions 链接，确保一次暖投递、重复连接不重发。测试使用明确 UIKit／RN／Boot ports，不当作系统运行。
- [x] 薄壳生成器独立升级 `0.1.0-next.1`，包含 SceneDelegate／manifest／PBX，保留一 RN root 和 session discard 行为；其他十五包字节与上一批一致，Android／Harmony 模板未改。
- [x] 根目录离线 npm ci 安装719包；完整公开 API、发布白名单、格式检查通过。综合回归431项、runtime／receipt23项、macOS场景及Production边界9项通过，分组存在重叠，不相加。
- [x] 两个仓库外 SDK 消费者各自通过相同108项；新隔离本机包源完成16包发布／读取SHA核验与两个完整消费者精确安装，服务及临时状态已清理；长期服务继续暂缓。
- [x] Simulator 测试签名入口按 Release／Production 固定配置，经 Xcode 嵌入 entitlements 后核验最终产物；入口不接受真机／正式分发身份。既有工程迁移步骤与验证命令已补齐。
- [x] 最终安装版 `.1` CLI 生成的两个身份薄壳在 iOS26.5／27 真实运行，四组合十二阶段的初启／前后台／冷启通过；同包内嵌 JS，无 Metro／测试 JS 替换。前后台 PID／原生 realm 保持，冷启更新。独立复核产物、截图及受限 OCR 后处理；临时工程／DerivedData 已清理，专用模拟器关闭且保留数据。
- [x] 主宿主最终 Production 原入口在 iOS26.5／27 重新构建并真实启动，显示既有 Host configuration required 门禁；不声明业务已配置。测试 JS 副本另验实际 RN、原生 Lifecycle／RN AppState、冷暖链接精确一次、prepared reload、连续原生故障与恢复按钮重试。两端恢复／重试使用同窗口，安装身份保留；不绕过 Boot／Session 数据。
- [x] Production 原始 JS 图与测试副本分开核验，原生每 ABI text／Simulator 身份保留。执行起始工具与输入 SHA、原始事件及 UI／XCTest 证据独立归档；历史错误签名层和系统确认弹窗假设的失败保留。自然场景断开／重连仍只由实际 Swift ports 验证，没有写成系统设备通过。
- [x] 链接断言限首次冷启动 realm 的单路由及无冷暖重复；prepared reload 保留 RCT 的原始 launch options，新 realm 可再次读到旧 initialURL，不声明跨 reload 的业务全局去重。
- [ ] 完整三端原生版本升级、Session 持久恢复、动态模块组合健康／回退、真机和独立团队演练仍待；十项整改尚未整体完成。

[场景迁移指南](../foundation-v2/ios-scene-migration.md) · [当前独立复核](../../artifacts/foundation-v2/ios-scene/independent-review.json) · [外部薄壳运行](../../artifacts/foundation-v2/ios-scene/consumer/verification.json) · [主宿主运行断言](../../artifacts/foundation-v2/ios-scene/main-host/runtime-assertions.json)。

并行运行增量：鸿蒙 AppInfo 已用原始独立 HAP／最终 `.0` HAR 在 API23 模拟器经真实 RN 桥完成初启与进程冷启。进程更换且安装身份保持，应用／系统字段、冻结包来源及清理均独立复核。专用实例关闭并保留数据；未进行 JS realm 单独重载、原生版本升级、真机或损坏身份设备故障。见[运行记录](../../artifacts/foundation-v2/native-app-info-harmony/runtime/original-r1/verification.json)与[独立复核](../../artifacts/foundation-v2/harmony-app-info-runtime-review.json)。

## 第十一批：Lifecycle 完整原生库与公开 RN SDK

- [x] 完整 Android／iOS／Harmony Lifecycle 迁入独立库，宿主去除重复实现。Android 只改 namespace，iOS h/mm 字节保留，Harmony 共用一个 HostLifecycle／owner registry；既有租约代际撤销、窗口／页面准入和平台销毁差异保留。
- [x] 新公开 Lifecycle SDK 精确依赖 Core，交付编译 ESM／声明；三端实际消费路径改用公开入口。事件重入倒序、旧后台事件误清理新资源、初始化缓冲顺序及关闭期间订阅重放旧状态，均先复现再修复；同步重入设有有界处理。
- [x] 新包独立构建、主工程内部／Production 构建、仓库外 npm 实体安装后的 Gradle／Pod／HAR／HAP 构建通过。Harmony 消费前隔离 HAR 开发源，正常 OHPM 显式 override RNOH 并逐成员核对，未依赖 HAR 内旧构建锁路径。
- [x] 生成器最终 `.3` 增加可选 `--lifecycle-har` 与标准 Ability／stage／page 回调；状态实现仍由 HAR 提供。`.2` 候选格式门禁失败保留，最终模板为合法 JSON5。与已验收 `.1` 的双身份移动输出逐字节相同，无选项 Harmony 原生代码／配置也相同，仅说明文档变化。
- [x] Android、iOS26.5、Harmony API23 的实际 RN／Hermes 均完成真实 OS 前后台验证；同进程 realm／process 保持、原生序号递增，后台资源及显式 scope 各释放一次。协调器关闭后仍有真实 raw 原生事件，SDK 投递为零；原生模块 invalidation 和协调器级联资源清理另由实际源码／安装后回归验证。
- [x] Harmony 同一已安装 HAP 另验进程冷启：PID、processId、realmId 均更换，未重装／清理数据。后台记录的 HTTP 到达约晚四秒，但 JS 自身时间戳已记录早先后台回调／资源释放；不能把 HTTP 晚到等同 JS 在恢复后才执行，也不承诺系统挂起时可运行 JS。
- [x] 主 Harmony base 模块实际使用 Lifecycle/dist 与 Core/dist；开发工作区通过公开 package 根映射解析，独立消费者使用实体 npm 依赖。base 中其他 legacy 仍使用 Core/src，不声明主 App 全图已统一 Core 类身份。Production 原 JS 图不依赖此 SDK，仅核对其真实原生 HAR 与正式构建。
- [x] 综合相关回归456项，两个最终十八包 SDK 消费者各128项及公开类型检查通过；runtime／receipt23项、原生 ports、renderer 组分别记录，重复与重叠不累计。旧14个 API 基线不变，新建两个完整基线。
- [x] 最终十八包全部重新严格构建／打包，与此前 R3 字节一致；本机隔离 registry 实际发布／读取十八包并供两个完整消费者精确安装，服务和临时状态已清理。长期 registry／远端 runner 仍按用户要求暂缓。
- [ ] 其余能力包化、旧 Core 源码耦合、原生修复版本升级、设备故障／持久恢复、动态模块完整组合回退、真机签名与独立使用者演练继续推进，十项整改尚未整体完成。

[接入指南](../foundation-v2/lifecycle-integration.md) · [本批主控验收](../../artifacts/foundation-v2/native-lifecycle/verification.json) · [移动双端运行](../../artifacts/foundation-v2/native-lifecycle/mobile/verification.json) · [鸿蒙系统运行](../../artifacts/foundation-v2/native-lifecycle/harmony/runtime-r3c/verification.json) · [独立复核](../../artifacts/foundation-v2/native-lifecycle/independent-review.json)。

## 第十二批：Security 完整原生库与公开 RN SDK

- [x] 完整 Android／iOS／Harmony Security 已迁为独立库，公开 RN SDK 交付编译 ESM／完整声明。抽取版 `.0` 的 Android 仅改 namespace、iOS 源字节保留、Harmony 三实现逆归一化等于原文；既有凭证格式、密钥别名、AAD、HMAC 域与队列语义保留。
- [x] Harmony 去除 Security 对完整 HTTP 库的错误类依赖；独立库使用自身错误类，旧宿主以仅原生 constructor factory 保留原 HTTP 错误身份。Boot／通用 seal／原生发布权威域保持分开，factory 不进入 JS 桥。
- [x] 二十包白名单／API 门禁与严格 SDK 构建通过，原有 16 个 API 基线不变；抽取版 `.0` SDK 运行 AST 与抽取前相同。两个仓库外实体安装消费者各通过相同 146 项行为回归和公开类型检查。既有 17 个旧包字节不变，原生生成器 `.4` 增加可选 Security／Files HAR 配对接线。
- [x] 抽取版综合相关回归 484 项通过；修复版 `.1` 新增用例后 493 项通过，runtime／receipt 23 项再次通过。补齐四个历史 renderer 的公开包测试替换后，策略 96 项、升级 31 项通过；组内含其他已记录用例，不能相加为总覆盖率。
- [x] 本机全新临时包源实际发布／认证读取二十包并核 SHA，供两个完整 App 精确安装；服务、账号、状态及消费者已清理。长期 registry／远端 runner 继续按用户要求暂缓。
- [x] 真实系统发现并保留 `.0` 既有缺陷：移动双端直接／map 字符串在 NUL 截断，SHA／验签／HMAC 仅见 prefix；Harmony 旧 decoder 读回 NUL → 空格。ASCII／非 NUL Unicode 正常。SDK 新传输 6 项与实际 Harmony codec 3 项回归通过；它们分别使用明确 ports，不替代修复版系统运行。
- [x] 修复版 `.1`：移动新增有界 executeEncoded ASCII JSON 传输，SDK 自动选择且坏响应不回退；Harmony 只替换 plaintext decoder。二十包、公开声明／白名单、两个安装消费者各 152 项、本机发布源与主工程／仓库外构建通过，其余 18 归档字节不变。
- [x] Android 实际 `.0→.1→.0→.1` 运行通过；旧 INPUT 截断但 RETURN 可完整读新 NUL 内容。鸿蒙 `.1` 前轮只读升级可完整读取旧密文且密文 SHA 不变；最终 `.2` 五阶段结果见后项。
- [x] iOS `.1` 实测发现 Foundation JSON／UTF-8 解码丢失首个 BOM，含字段名；`.2` native-only 修复通过实际 Foundation 红绿对照，最终二十包仅两 Security 包变化，其余 18 档、SDK 实现和声明、Android／Harmony 原生实现均保持 `.1` 字节。旧归档与真实红例保留。
- [x] 最终 `.2` 双端实体安装、主 Production 和完整 `.0→.2→.0→.2` 实际 OS 通过；新签名 fixture 包含首 BOM＋NUL，密钥／数据保留、只读降级和恢复逐阶段记录，不宣称旧二进制也已修复。493 项综合回归、两个 SDK 消费者各 152 项和独立实际 Foundation 回归通过；最终二十包本机发布／安装与清理通过。
- [x] 鸿蒙最终完整五阶段（`.0`、`.2` 只读旧数据、`.2` 严格操作、`.0` 只读降级、`.2` 恢复）通过；八操作、BOM／NUL、真实文件／目录／traversal、旧新受控密文只读 SHA 不变与恢复均有实际记录。官方 API 无法创建符号链接（13900012），该 OS 负例明确 NOT_VERIFIED，不计为通过。全程保留数据和密钥；Harmony 恢复旧密文完整 NUL，移动旧写入前已丢失的 suffix 不可恢复；不能宣称旧二进制也已修复。
- [x] 发现冻结 `.2` 的 Android／Harmony 当前安装段落仍标 native `.1`，会与 SDK `.2` 精确 peer 冲突；原归档不改，该缺口已由第十三批独立 `.3` 文档／元数据与版本门禁修复，不能追溯称旧 `.2` 文档正确。
- [x] 原始与测试产品、实际输入哈希、旧源码对照范围和三端临时构建／设备清理已归档；公开包安装文档缺口随后由第十三批 `.3` 修复，不混入原生行为通过结论。早期三阶段是源码抽取对照，后续实际归档版本升级另列，不混用；十项整改尚未整体完成。

[接入与旧数据兼容](../foundation-v2/security-integration.md) · [实际安装 SDK](../../artifacts/foundation-v2/native-security/sdk-installed-final-r1.json) · [本机包源](../../artifacts/foundation-v2/native-security/registry-final-r1/verification.json) · [可复跑工具](../../tools/runtime-acceptance/SECURITY.md)。

## 第十三批：安装文档版本契约

- [x] 封存 `.2` 原包和三端原生运行证据；当前安装段落固定旧 native `.1` 与 SDK `.2` peer 冲突的缺口单列，未将文档错误掩盖为已通过。
- [x] 新 `.3` 仅协调 SDK／native 版本及安装说明；Storage `.1`／Files `.0`／RNOH `0.84.4` 保留，既有 `.1` 传输与 `.2` BOM 修复的历史说明保留。
- [x] 五份当前安装／身份文档的 manifest/catalog 驱动门禁已接入 delivery check／CI；不可变 `.2` 归档原文的两处旧坐标红例、新文档绿例及 11 项 mutation／边界回归通过，不扫描历史引入版本或冒充外部版本验证。
- [x] `.3` 二十包白名单和严格构建／API／格式通过；18 个旧归档、全部 18 API、SDK 实现与声明、三端原生实现均保持 `.2` 字节。综合 504 项、两个实体消费者各 152 项／严格类型检查、独立 SDK 24 项通过。全新本机包源发布／读取二十包、两 App 精确安装和清理完成。
- [x] 文档修复与 `.2` 行为证据的继承边界已说明；`.3` 是文档／元数据版，不声称另跑原生编译／设备／正式签名，也不把本批等同十项整改完成。

`.2` 原生与系统证据入口：[主控封存](../../artifacts/foundation-v2/native-security/verification-native2.json)。

本批主控：[文档与版本交付验收](../../artifacts/foundation-v2/security-documentation/verification.json)。随后修复的 [Harmony legacy 生成输入漂移](../../artifacts/foundation-v2/runtime-input-inventory/report.json)见第十四批。

## 第十四批：Harmony legacy 构建输入稳定性

- [x] policy2 仅排除第一方 HAR 根的 BuildProfile／开发锁；真实 authored、vendor、配置、宿主顶层锁继续绑定。新增宿主 entry 锁可选输入，存在／变化／删除影响双身份，symlink／目录／FIFO 在读取前拒绝。
- [x] 生成文件 presence／SHA 进入独立诊断。静态拒绝规则补齐注释假 binding、动态 module 路径、native／CMake 消费、真实 OH alias、类型／重命名误 binding 和旧构建 scratch 路径；规则是受信源码策略，不是完整解析器或恶意源码沙箱。
- [x] 源码专项接入 SDK CI 与 `runtime:inventory:test`；主控最终三文件 30 项、完整相关回归 533 项、runtime／receipt 23 项通过。重叠组分别记录，不累计为独立覆盖数。
- [x] 正常 OHPM 稳定宿主有效依赖锁，Security 元数据解析为 `.3`；实际清理 14 个 HAR 根生成文件后双身份不变。随后从零生成状态构建新内部 HAP／模块／签名清单，seed／写入身份后／native 后双身份相同，诊断 0→0→14。
- [x] 新 HAP 的归档可信配置／模块／资源逐字节、清单 P256 签名与篡改拒绝、固定点当前重算、真实 Hvigor 依赖解析经独立复核。HAP 未正式签名，也未运行设备，不作为 Production 兼容身份认证。
- [x] 首轮完整构建被旧备份校验器的格式化字符串误拒，失败保留；改为源／compiled manifest 结构校验，6 项格式／错误策略负例通过后，在新目录完整重跑通过，未手补首轮报告。随后补齐打包配置的数值 0／1 冒充布尔负例，最终 7 项及同一新 HAP 离线复核通过；R2 当时执行的旧校验器源码单独保留。Python 回归接入 Harmony 原生 CI 构建前门禁。
- [x] 二十个公开包的 324 个归档成员、18 个 API 基线和 9 个历史文件不变；原 `.2`／`.3` 证据保持历史范围。默认禁用配置、InternalBuild false 与原 rawfile 集合恢复。
- [ ] 保守旧 native-deps 库存、Core src／dist 双图、真实 ABI／Production 认证及完整组合设备回退仍待；长期 registry／远端 runner 按用户要求暂不部署。

[构建身份与重建指南](../foundation-v2/runtime-identity.md) · [本批主控验收](../../artifacts/foundation-v2/runtime-input-fix/verification.json)。

## 第十五批：Permissions 移动原生切片（未完成交付）

- [x] 完整现有 camera／qr-scan 四方法与共享物理 broker 抽取到 Android／iOS 独立目录，旧主宿主和扫码实现未改。
- [x] Android 原生默认不可用、首次配置／查询冻结、重复同值允许而改变拒绝；原持久标记、Activity／requestCode 所有权、取消与迟到结果行为保留。
- [x] iOS Pod 默认 Production，Camera 可选且互斥；两者均导出原生公共函数。实际 Simulator SDK 两 dylib 编译，Production 无 AVFoundation／UIKit 直接依赖；RN 宏是声明 ports，不冒充完整 Pod 注册验收。
- [x] 独立 Android AAR 实际构建通过；Java／Kotlin17 不匹配先红后修。22 项实际源码／受控平台与原文保留测试通过，主控独立复跑及产物／源 SHA 复核通过；临时工程清理，共享缓存保留。
- [ ] 主宿主／扫码接线、Harmony、公开 SDK／包登记与实体安装消费者、真实系统授权／拒绝／设置返回／竞态和版本升级仍待。当前公开交付仍为二十包，不能以此切片声明 Permissions 已完整产品化。

[能力边界与待验收项](../foundation-v2/permissions-integration.md) · [移动切片报告](../../artifacts/foundation-v2/native-permissions/mobile/verification.json) · [主控复核](../../artifacts/foundation-v2/native-permissions/primary-review.json)。

## 第十六批：Permissions 版本交付与三端接线

- [x] camera／qr-scan 四方法、共享物理 broker 完整迁入 Android library、iOS Pod、Harmony HAR；公开 SDK 编译 ESM／声明，当前二十二包。旧二十包归档、18 个旧 API 基线不变。
- [x] 主宿主与扫码器移除重复实现，默认原生禁用、可信初始化及冻结策略；Android 标准零参 autolink 能承接事先配置。iOS 默认 Production，Camera／HostVariants 互斥源码和框架接线经真实 CocoaPods／完整 RN 构建验证。
- [x] Harmony 使用 canonical Lifecycle，增加真实 foreground context／stage／page 准入、派发前取消／销毁围栏及活跃请求所有权保护。这是显式行为修复，未声称纯搬迁。启用相机依赖的 API20 声明与 compatible12 限制已写入指南；Production 仍保留 camera import。
- [x] 主工程 Android Debug／Production、iOS Release／Production、Harmony internal／Production 实际构建，原生变体、manifest／用途声明、重复符号／类及 SDK 图检查通过；仓库外实际安装 CLI／npm／二进制 HAR 消费者构建通过。
- [x] 二十二包新临时 registry 发布／读取 SHA、两个完整消费者精确安装通过；独立审查无本批交付阻塞。SDK 的可变取消 owner 问题已先红后修，并通过真实安装后回归。长期包源和远端 runner 继续暂不部署。
- [x] Android API34 模拟器以冻结外装 Debug APK／公开 SDK 跑通四方法、默认不可用、真实系统拒绝与再次授权、设置往返、provider 销毁／重建、冷启动。即时取消仅是 SDK 派发前取消。默认与 Camera 是同版本库的宿主策略切换，不是原生版本升级。
- [x] 后续补上 iOS runtime 库存的 Ruby helper 扩展名，真实 helper mutation 先红后绿；不修改此前 R1 构建的输入归属，不声明这些产品已按新计算重建。
- [ ] Permissions 弹窗期间取消／迟到回包、扫码与 RN 竞争、原生 realm 失效、iOS／Harmony 系统交互、真机和已发布原生版本升级仍待。其余能力包化、独立团队接入、Production 动态模块及健康回退仍待，十项整改尚未整体完成。

[Permissions 接入指南](../foundation-v2/permissions-integration.md) · [本批主控验收](../../artifacts/foundation-v2/permissions-delivery/verification.json) · [独立交付审查](../../artifacts/foundation-v2/permissions-delivery/independent-review.json) · [Android 运行](../../tools/runtime-acceptance/PERMISSIONS.md)。

## 第十七批：Permissions iOS 真实 RN 运行

- [x] 原默认 Production／Camera Release app 仅替换测试 JS，完整原生字节保持一致；两 map 中公开 SDK dist 与冻结发布档相同。
- [x] iOS26.5 专用模拟器四个 XCTest 阶段通过，61 条事件、四个 realm 的 sequence 完整；HTTP 到达乱序单独说明。
- [x] 四方法、真实原生 cancel=false、默认 unavailable／请求与设置 E_UNAVAILABLE、前后台、SDK 派发前取消、dispose／新 provider 与冷启通过；Camera 实际打开 Settings 并返回。
- [x] 主控独立重读归档、maps、事件、四个 xcresult 和截图。首轮 xctestrun 工具路径失败保留，完整 R2 单独归档。
- [x] 专用设备正常关闭并保留数据；临时工程／UI DerivedData、collector 和外部消费工程清理，共享缓存保留。
- [ ] 模拟器 Camera 实际为 unavailable，未验证授权弹窗、扫码／RN 竞争、物理取消／迟到结果、真机或原生版本升级；十项整改尚未整体完成。

[本批报告](../../artifacts/foundation-v2/permissions-ios-runtime/verification-r1.json) · [主控独立复核](../../artifacts/foundation-v2/permissions-ios-runtime/primary-independent-review.json) · [运行工具](../../tools/runtime-acceptance/PERMISSIONS.md)。

## 第十八批：Harmony Permissions 默认状态与冷启（限定范围）

- [x] 原始独立 HAP 在 API23 模拟器正常安装；后续仅恢复同一安装，不重装、不清理数据、不更换 JS 或放宽签名策略。
- [x] 原始 map 中公开 SDK 字节、组件真实调用、Hermes／NativePermissions 桥日志与 PID 2907→3146 独立核对，默认 unavailable 显示和进程冷启通过。
- [x] 原 AppInfo 安装元数据前后相同；本次启动的专用实例正常关闭并保留数据。没有读取／哈希私有数据，不能将元数据一致扩大成私有文件逐字节证明。
- [x] 首次 UITree 解析失败、第二次原始待人工审查报告均保留；当前主控结论独立列出，未回写历史结果。
- [ ] 状态栏遮挡第二行，UITree 不暴露 RN Text；完整 JSON 自动提取与无障碍验收未通过。canRequest=false 只列已核对 SDK 行为支持的源码推断，不伪造 OCR 字段。
- [ ] request／cancel／openSettings、真实授权弹窗、扫码竞争、迟到结果、API12／真机及原生升级仍待。

[限定范围独立核验](../../artifacts/foundation-v2/permissions-harmony-runtime/primary-independent-review.json)。长期包源和远端 CI runner 继续按用户要求暂不部署。

## 第十九批：AppStore 原生版本交付（本批范围通过）

- [x] 第 23 个交付包 `@foundation/native-app-store@0.1.0-next.0` 冻结；原 22 归档逐字节不变，新增包无 JS 根入口，不复制私有 Upgrade／Config 校验器。
- [x] 三端原生配置深拷贝与冻结，宿主仅提供批准 catalog；Android／iOS 主工程移除旧实现。Harmony 增加 canonical Lifecycle 的实际 context／stage／page 准入。
- [x] Android Debug／Production、iOS Release／Production 完整 RN 主构建通过；实际 DEX／MachO 单实现、Production 空配置及旧 JS validator 来源经独立复核。
- [x] 综合回归 610 项、runtime／receipt 23 项通过；两个实体 SDK 消费者各 163 项及严格类型检查通过，组间重叠不相加。本机临时包源完成 23 包发布、读回及两个完整模板 App 精确安装后清理。
- [x] Harmony internal／Production 实际构建及独立审查通过。两 HAP 官方 ABC 反汇编确认旧 host 模块未进入产物，新模块调用 canonical capture；旧未消费缓存曾被证据描述为实际输入，已另附更正并保留原记录。有效宿主锁随 profile 改变，身份确实改变，不宣称跨 profile 稳定或 Production runtimeID。
- [x] 仓库外同一新应用身份的 Android／iOS／Harmony 默认与可信配置真实编译通过。移动四产物保留 R1 成功范围，H 后置证据工具两次失败保留，最终 H-only R3 补验通过；组合记录不称同一次全平台绿，也不称 CLI 内置新能力参数或两身份验收。
- [x] Android API34 真实 RN／Hermes 初启及进程冷启各返回 `E_UNAVAILABLE`；PID／realm 更换、原 APK、实际 served JS、截图／View 树经独立核验。默认拒绝不是商店成功，原生版本不变。
- [ ] 真实 OS 商店打开、原生版本升级、公开 Upgrade／Config SDK、生产渠道与整体整改仍待。长期 registry／远端 runner 按用户要求暂不部署。

[接入候选与合同](../foundation-v2/app-store-integration.md) · [冻结包与分发审查](../../artifacts/foundation-v2/native-app-store/independent-candidate-distribution-r1.json) · [移动主构建](../../artifacts/foundation-v2/native-app-store/mobile/main-verification-r1.json)。

## 第二十批：Config／Upgrade SDK 与宿主公开依赖（本批范围通过）

- [x] Config 三入口与 Upgrade 五入口完整版本交付，当前 25 包。Config 三实现原字节不变，Upgrade 只替换公开 Config 导入与 React JSX 构建导入；没有复制 validator、删减恢复或取消逻辑。
- [x] 冻结 R2 原 23 tarball 和 21 API 不变；首次 npm 自动打入 README.private.md 的白名单失败保留，原文移出包后新档案通过，不扩白名单或覆盖 R1。
- [x] 两个实体 SDK 消费者各 217 项、八入口严格类型检查通过；已安装 Guide 原四项测试和严格声明通过。真实 React renderer 配显式 RN 控件端口，不作为设备 UI 证据。
- [x] 31 个宿主／服务／工具调用文件迁至公开入口，防止 source／dist 两份错误类。Boot、Session、记录格式、完整性域及安全水位行为保留；容器闭包增加实际 dist／manifest，正常 offline npm 实体安装与服务导入通过，未宣称 Linux Docker 镜像已运行。
- [x] Android Debug／Production、iOS Release／Production 四次主构建成功；三份实际 release map 完整八 dist 各一、字节等 R2、旧 Config／Upgrade src 零份。归档工具路径错误保留，未为该错误重复已成功 Gradle。主设备 realm 中的严格类相等仍未执行。
- [x] 独立复核四个实际归档、包内 JS、三份 map 与源码保留范围；iOS 两归档经 macOS 原生 tar 提取后签名复验通过。Python 提取引入 AppleDouble 侧文件的工具失败另列，未修改产品或重签。
- [x] 原基线 68 项、宿主工具完整 58 项、131 项 React 渲染及 mobile 类型检查通过；runtime／receipt 24 项覆盖新 compiled graph，旧收据拒绝变化且不被重写。各组重叠，不累计覆盖数。
- [x] 默认综合回归 674 项：664 通过、0 失败、10 项既有 Android 原生编译 opt-in 未运行；不写成 674 全通过。新 SDK 行为通过实体消费者验证，原生实现字节未改，原生编译专项和设备范围分别保留。
- [x] 本机临时包源完成 25 包发布／读取与两个完整模板 App 精确安装，进程／状态／临时工程清理。CI 增加完整 SDK 和安装后组件门禁，并保留实际档案、清单与组件报告；远端 runner 按用户要求暂不部署。
- [x] 完整回归所需 POSIX Python3／fcntl 已写入 CI 前置检查与接入文档，本机前置检查通过；它是测试工具依赖，不是公开 SDK 运行依赖，也不表示远端 CI 已执行。
- [x] 旧复制生成器仅修复测试目录误进入运行工程的边界；两个旧读者回归在真实 npm 安装公开 Config 后通过。它仍为历史兼容入口，新交付继续使用版本化薄壳与依赖。
- [ ] 本批未执行新版 SDK 的系统持久恢复、真实强制升级／商店／模块健康回退、Harmony JS HostControls 或真机。Harmony 原生 ReleaseAdmission authority 未迁到 JS，不据移动图推导鸿蒙运行通过；整体十项整改继续。

[公开接入指南](../foundation-v2/config-upgrade-integration.md) · [主控验收](../../artifacts/foundation-v2/config-upgrade/verification.json) · [冻结包与分发](../../artifacts/foundation-v2/config-upgrade/independent-candidate-distribution-r2.json) · [移动构建独立复核](../../artifacts/foundation-v2/config-upgrade/independent-main-mobile-review-r1.json)。

## 第二十一批：Core 公开消费与实际单图

- [x] 复现旧 SessionManager 的 scope 不是公开 `ModuleScope` 实例；17 个生产源码只替换 Core 导入，4 个私有包补精确依赖。Core 实现、已有公开版本及原生 Boot／Session 权威未改。
- [x] 严格重建／白名单打包后，25 个归档与上一批逐字节相同；SDK 源码不再需要 Core legacy import 转换。两个仓库外实体安装消费者各 217 项与类型检查通过，原跨 Core 源码测试转换已移除。
- [x] 实际 Session 初始与切换后的 scope、释放／取消错误使用同一公开构造器。新增源码入口门禁接入 delivery check／CI，独立审查发现的顶层 App 扫描遗漏及带 options 的字面量加载缺口均已修复并回归；门禁不是源码沙箱或 bundle 运行证明。
- [x] Android／iOS main 与 Production 共四个真实 JS 构建，每份 map 均为 Core dist 一份、旧 src 零份；鸿蒙调试 base 唯一拥有 Core，A／B 无重复，release 三图 Core 为零。两组鸿蒙序列化 ID 无重复，主控独立重算 map 内容及 owner 图。未执行原生构建或设备运行。
- [x] 图构建执行期间 1207 个记录输入前后稳定，6 个 owner 缓存原样恢复，rawfile 未改；Repack 正常更新其 JS 中间输出。执行后新增的 Root 测试命令独立记录，不追溯宣称当前整份快照仍相同。
- [x] 最终默认综合回归 680 项：670 通过、0 失败、10 项既有原生 opt-in 跳过；Session／receipt 54 项、完整夹具工具 84 项、专项 Node 75 项及渲染 15 项分别通过，组间重叠不相加；移动类型检查通过。
- [x] 受控夹具补一份 Core 编译实现；旧生成器读者经正常 npm 实体安装 Core／Config 通过。Image 测试使用标准最近依赖解析，修复旧 Jest 配置误绑定；原失败与修复范围保留。
- [ ] Repack Federation 当前未建立 Core 跨 remote 单例合同，已有 demo 不消费 Core，不能据宿主图推导共享实例通过。完整模块健康／回退、设备持久恢复、Boot／Session 产品化和独立业务接入仍待；长期 registry／远端 runner 继续暂不部署。

[Core 使用指南](../foundation-v2/core-integration.md) · [本批主控验收](../../artifacts/foundation-v2/core-public-graph/verification.json) · [实际 JS 图](../../artifacts/foundation-v2/core-public-graph/actual-graphs-r2/verification.json) · [主控独立图复核](../../artifacts/foundation-v2/core-public-graph/primary-actual-graph-review-r1.json)。

## 第二十二批：Core Federation 共享与真实 RN 验证

- [x] 主 Repack 配置与测试探针共用共享策略：宿主唯一提供公开 Core，remote `import: false`，singleton／strictVersion 与精确版本同时约束；React／RN 原共享值保留。构建时核对实际解析包名／版本，无源码 fallback。
- [x] 纯配置四项及真实 Repack／Rspack Node 容器验证通过；兼容实例、错误类与资源生命周期相同，冲突在模块正文前拒绝。Node fixture 显式关闭不适用的原生插件，不能替代设备运行。
- [x] 共享策略及原有 fallback 插件实际字节纳入 runtimeId、basePackageFingerprint 和 receipt；两个缺口均有红绿记录。旧收据拒绝且不被重写，Node／portable 安装器用仍有效的旧签名验证合同变更后下载前拒绝；初始空指针保持为空，不扩大成既有健康模块恢复。
- [x] Android API34 的首次／进程冷启、精确版本冲突、缺失 provider 四个场景通过，60 条真实 RN／Hermes 事件，20 次 JS 响应与归档逐字节核对，另 4 次 status 响应核对元数据；原 Debug APK 不变，实际使用 build-r4／android-r6。
- [x] iOS26.5 实际使用 build-r6／ios-r3，兼容两次及两个拒绝场景共有 59 条 OS 原始事件、16 次记录响应。原工具 FAILED 因 compact-log 转义解析遗漏而保留；单层可逆解码、严格往返及离线复核另列，不改日志、不补造第 60 条事件、不重跑设备。
- [x] iOS 仅替换测试 JS 并重新签署测试副本；双架构原生 `__text`、嵌入身份及框架保持，整份 Mach-O 字节不声称相同。两个负例记录原生全局异常并退回 SpringBoard，截图不描述为 RN 错误覆盖层。Android／iOS 观测修订不同，不称同一源码的一次双端全绿。
- [x] 默认综合回归 684 项：674 通过、0 失败、10 项既有原生 opt-in 跳过；runtime／receipt 最终 26 项、夹具工具 60 项分别通过。各组重叠，不累计为覆盖数；设备 probe、日志解析测试及共享配置测试范围分别记录。
- [x] SDK CI 纳入纯配置测试；三端 CI 先构建公开工作区，再安装移动工具链并编译共享容器。独立审查发现 Node fixture 详细证据会丢失，已补阶段 always 归档；这是配置审查，未执行或部署远端 runner。
- [x] 主控重算两轮实际 JS 构建的 488 份记录产物，宿主 Core 一份、remote 无 Core 实现；96 项冻结 SDK／锁／原生归档无变化，前两批完整封存未改，用户 Gradle 改动保留。模拟器正常关闭，测试缓存／偏好／本批 staging 清理，既有数据保留。
- [ ] 当前共享工具仍是仓库内实现，独立版本交付和仓库外薄壳的完整 Federation 消费继续整改。原始 MF 负例会执行容器脚手架并可能触发全局异常；不能据此宣称完整签名授权、模块健康／无损回退、沙箱或 Production 动态模块通过。
- [ ] Harmony 本批未改 Metro 构建或运行；Boot／Session 产品化、设备持久恢复、真实业务及独立团队接入、正式签名／真机仍待。长期 registry／远端 runner 按用户要求暂不部署，整体整改尚未完成。

[共享合同与使用边界](../foundation-v2/federation-core.md) · [主控验收](../../artifacts/foundation-v2/core-federation/verification.json) · [双端独立审查](../../artifacts/foundation-v2/core-federation/independent-rn-probe-review-r1.json) · [iOS 原始执行的离线核验](../../artifacts/foundation-v2/core-federation/runtime/ios-r3-offline-r2/verification.json)。

## 第二十三批：Federation 构建工具版本交付与仓库外消费者

- [x] 新增 `@foundation/federation-build@0.1.0-next.0`，公开工厂、共享策略、CommonJS fallback 及四份准确的 NodeNext 声明；原 shared／fallback 实现字节保留，旧路径兼容转发，主工程保留私有准入／声明 adapter。
- [x] 新增独立声明／运行文件闭包检查，覆盖 NodeNext 类型边、exports、依赖、符号链接及显式 context 构建要求。旧 23 份 API、原 24 个完整归档保持；新增包及 CLI `.5` 单独版本交付，当前 26 包。
- [x] CLI `.5` 提供可选 Federation 模式，两个应用身份经真实已安装 bin 生成；默认 Metro／Harmony 十份输出与旧 `.4` 逐字节一致。正常 autolinking 配置中均解析到 Repack 与 Connectivity，不据此宣称原生注册已运行。
- [x] 真实外装发现缺少 SWC helper，随后发现 `0.5.15` 不满足 Rspack `^0.5.23`；最终候选 R3 显式使用 `0.5.23`。R1／R2 档案及实装失败均保留，未覆盖或强制忽略依赖冲突。
- [x] 普通空 Node 安装发现 npm optional-peer 解析冲突，经独立 A／B 实验定位；最终把四个 context 构建要求放入 `foundationBuildPeers`，工厂统一读取并核实际 Repack→MF→Rspack 加载闭包。保留真正使用 React／RN 的运行插件 peers。普通安装→生成锁→npm ci 与实体 NodeNext 验证通过，不要求预装 RN 或关闭锁／peer 检查。
- [x] 两个仓库外完整 Federation 消费者正常实体安装 R3，八次实际双端宿主／模块 JS 编译、六个真实 enhanced Node MF 场景、严格公开类型检查通过。Core 在宿主唯一、remote 无实现；取消／释放、错误身份、精确冲突及缺少 provider 拒绝已验。Node 容器不是 RN／Hermes 证据。
- [x] 外部 Babel／SWC map 含转换后的 CommonJS 中间码，初始错误的原 ESM 相等假设失败保留；最终由 compiler resource／loader 链、冻结包成员和实际 loader 重放结果绑定，未改产品 Babel 配置以通过。CLI exit0 仍须检查实际 stats errors、bundle 与 map。
- [x] 主工程 SWC helper 与 Yarn 锁仅提升该条到 `.23`；正常安装后通过官方准备脚本恢复既有补丁，四个 RN 文件与安装前字节相同，再 frozen install 后仍相同。六份新主 JS 图 stats 错误／警告为零，723 项输入稳定；旧 `.15` 六图作为 R1 历史范围保留。默认模块目录中间产物变化记账，未伪称 receipt／签名清单已重建。
- [x] 实际解析公共包的 manifest／四个运行实现、消费端配置与有效锁绑定身份和收据；最终新组合回归 34 项通过，旧签名在合同变化后早拒，旧收据不被重写。受控 fixture 是显式副本／链接，不冒充归档安装消费者。
- [x] 默认综合回归 712 项：702 通过、0 失败、10 项既有原生 opt-in 跳过；两个 SDK 实体消费者各 217 项通过。各组重叠，不累计覆盖；私有包库存也不计为公开交付包。
- [x] SDK CI 保持纯 Node 门禁，三端 CI 新增版本化归档→真实外部消费者 JS／Node 验收并 always 保留证据；本机临时包源的发布／读取／安装记录单列，长期 registry／远端 runner 继续暂不部署。
- [ ] 新 Federation 薄壳的实际 Android／iOS 原生构建、ScriptManager RN／Hermes 运行及升级仍待。第 22 批原生探针不替代本次生成器消费者；完整签名模块授权／健康回退、Production 身份、Boot／Session 产品化、持久恢复、鸿蒙对应能力和独立团队接入仍待，整体整改未完成。

[版本交付与接入指南](../foundation-v2/federation-build-integration.md) · [本批主控验收](../../artifacts/foundation-v2/federation-delivery/verification.json) · [仓库外消费者](../../artifacts/foundation-v2/federation-delivery/consumer/verification.json) · [实际主 JS 图 R2](../../artifacts/foundation-v2/federation-delivery/main-graphs-r2/execution.json) · [普通 Node 安装修复依据](../../artifacts/foundation-v2/federation-delivery/sdk-peer-diagnosis/verification-r1.json)。

## 第二十四批：Session／ScopedStorage 完整公共 JS 闭包

- [x] 新增两个 `0.1.0-next.0` 包，当前共 28 包。Session 五入口和 ScopedStorage 根入口均有 ESM、声明、精确依赖及发布白名单；私有 Node／Python 文件锁适配器不随包发布。
- [x] Storage canonical 函数体精确保留为内部纯 helper，旧 module-runtime 文件不变。六份实现经允许的 import 替换和类型擦除后，实际 JS AST 保持；严格编译修复只有可擦除类型收窄，未关闭检查。
- [x] 首轮严格类型错误、本地误用 Node25、旧记录测试的 null-prototype 假设错误均保留。最终显式 Node24 严格编译、全部 28 包 API 检查和 111 项相关回归通过，0 跳过。
- [x] 旧记录读取／摘要、原身份与 epoch 清理、事务重放不清除新 epoch 已回归。原生 Boot／Session 的目录、密钥、AAD、schema、水位和恢复账本未因本切片改动。
- [x] 21 个宿主／工具／诊断及相关测试文件的 39 处真实导入改为公开入口；独审将 import literal 归一后，剩余源码字节精确相同。源码引用门禁覆盖浅层 App 入口；Production 图门禁拒绝旧 Session／Storage 源码并存。
- [x] 两个仓库外 SDK 消费者真实安装同一批归档，各通过严格类型检查及 252 项行为回归；三组原有 Session 测试只改 import，第四组公开入口合同原样保留。NativeSession／凭证端口为明确 JS 测试端口，不作原生权威证明。
- [x] 四份实际 Android／iOS × internal／Production 宿主 JS 图通过，stats 错误／警告为零；公开 Session fenced 与 ScopedStorage 各一份，map 内容与 dist 精确相同，旧私有源码为零。输入无漂移；默认模块中间产物变化另记账，未重写收据或签名清单。
- [x] 默认综合回归 781 项：771 通过、0 失败、10 项既有原生 opt-in 跳过。与 111 项、外装消费者及其他专项组重叠，不相加。移动类型检查和交付格式检查通过。
- [x] 28 档真实打包，原 26 个完整归档与上一封存批次逐字节相同；只新增两包 API，旧基线未覆盖。临时 registry 验证全部发布／读回及两个普通全包消费者；另两个最小消费者只直接安装 Session／ScopedStorage，完整闭包为 Core／Image／Session／ScopedStorage 四包，正常 install→npm ci 不引入 RN／React／构建工具。服务及 state 已清理，没有长期部署。
- [x] 独审发现并修复浅层入口漏扫、过时 SessionFence 测试别名、fixture 后置 SHA 漏检和旧 source／dist 并存检查缺口。纯守卫、SDK 实装和实际图按各自执行截点记录；初审自身的三／四 fixture 假设错误也单独保留。
- [ ] Android／iOS 原生 Boot／Session 仍与宿主 candidate gate、锁和恢复账本耦合；三端原生库化、旧安装升级与设备持久恢复待办。Harmony 未注册 FoundationSession，HTTP fenced 继续明确拒绝。
- [ ] 新 Federation 薄壳原生构建／运行在独立批次推进；首个 Android Debug 成功不替代 Release bundle 阶段，iOS Pod 的 GitHub 下载失败保留并继续处理。完整模块授权／健康回退、Production 身份、真机、独立团队及业务接入仍待，整体整改未完成；长期 registry／远端 runner 暂不部署。

[Session／ScopedStorage 接入](../foundation-v2/session-integration.md) · [源码及旧行为](../../artifacts/foundation-v2/boot-session-productization/sdk-source-verification-r1.json) · [外部 SDK 消费者](../../artifacts/foundation-v2/boot-session-productization/sdk-consumers-r1.json) · [四份实际 JS 图](../../artifacts/foundation-v2/boot-session-productization/main-graphs-r1/verification.json) · [最小 registry 闭包](../../artifacts/foundation-v2/boot-session-productization/registry-minimal-r1/verification.json)。

## 第二十五批：Federation 仓库外薄壳原生构建与原入口运行

- [x] 两应用身份通过已安装的冻结 CLI `.5` 生成，实际安装冻结公开 Core／Connectivity／Federation 工具。宿主源、声明和标准 RN bundle 接线由薄壳拥有，公共实现从版本依赖加载。
- [x] 两身份 Android Debug／iOS Release 共四个基础构建通过；Alpha Android 沿用 R1 成功 APK，接续时核对 4683 项原输入、原始 Gradle 日志和同字节 APK，其余三项来自 R3，不声称一次 fresh 四项构建。
- [x] 追加两个 Android Release，真实 Gradle bundle／Hermes 编译与 APK 通过；嵌入资产逐字节等任务输出。独审实际解析 DEX class_defs、PackageList、Mach-O 符号及 map，确认目标类／Core 只有一份，不只扫描字符串。
- [x] 两身份双端各 first／cold 共八个原入口运行通过。原 Connectivity 显示真实 schema／sequence／realm，原 Load local remote 按钮验证身份和 Core 构造器／Scope 后显示成功；未改 JS 入口或注入 NativeModule 模型。
- [x] 每平台 12 次真实 remote manifest／container／chunk 响应均与当前构建文件、归档响应字节对应。Android host 是 dev=true Repack 内存编译，原始 MIME body 与 JS 部分各自归档，不与磁盘 Release 式 host 混称同档。
- [x] iOS 只添加模拟器 adhoc 签名，JS、Info／ATS 保持原 R3 字节；所有 Mach-O slice 的全部 `__TEXT` section 保持，整体文件字节因签名变化。四个真实 XCTest 结果绑定原按钮、可访问性文本、截图和进程，未把 Release 编译配置称为 Production profile／商店签名。
- [x] R1 注册观察器误判、R2 Pod GitHub 下载失败、Android XML／schema 观察器假设错误均保留。修复工具后接续实际成功产品，不重做成功构建来洗掉历史失败；未放宽网络策略。
- [x] 原生构建、Android／iOS 运行各有独立离线审查；真实公共成员、锁 SRI、编译／响应／截图等产物逐项核算，组间不累计成平台覆盖百分比。模拟器正常关闭，服务／reverse 与本次临时 UI runner 清理，数据和密钥保留。
- [x] 独审后再次核对 74 个消费者成员、37 个 CLI 成员和实际响应归档，再删除本批临时工程；共享缓存与设备数据保留，原报告不覆盖。[最终清理](../../artifacts/foundation-v2/federation-native-consumers/cleanup-final-r1.json)和[主控核验](../../artifacts/foundation-v2/federation-native-consumers/primary-verification-r1.json)单列。
- [ ] Android Release localhost HTTP 运行、新薄壳负例、已发布原生修复升级、完整签名授权／兼容准入／组合健康回退、真机和 Harmony 对应运行未在本批验证。
- [ ] NativeBoot／Session 产品化、旧安装持久恢复与独立团队／业务接入继续推进。长期包源／远端 runner 按用户要求不部署，整体整改尚未完成。

[原生消费者接入与范围](foundation-federation-native-consumers-20261026.md) · [构建及运行报告](../../artifacts/foundation-v2/federation-native-consumers/verification.json) · [构建独审](../../artifacts/foundation-v2/federation-native-consumers/independent-build-review-r2.json) · [Android 独审](../../artifacts/foundation-v2/federation-native-consumers/independent-android-runtime-r1.json) · [iOS 独审](../../artifacts/foundation-v2/federation-native-consumers/independent-ios-runtime-r1.json)。

## 第二十六批：NativeBoot 完整原生库与鸿蒙保留数据升级

- [x] 新增 `@foundation/native-boot@0.1.0-next.0`，完整保留三端 11 个 RN 方法、原账本／恢复／健康／取消行为。宿主仅保留可信初始化与 adapter；Android／iOS 每次原 OS 锁内调用原 candidate gate，保持 Boot→Session 锁顺序及实际宿主二进制身份。
- [x] 29 个 npm 归档经真实打包、逐成员和发布白名单检查；新增 Boot 26 成员，旧 28 个完整归档与原 26 份 API 字节不变。两仓库外 SDK 消费者正常实体安装 29 档，各 252 项既有 JS 回归和严格类型通过；不将它们描述为新原生库的 OS 验收。
- [x] 独审发现初版 iOS API 头文件遗漏 11 个 bridge 签名，真实内存方法改名竟能通过检查；候选阶段将 `.mm` 加入新 11 文件基线，负例转为正确拒绝，初红／旧候选快照保留。旧 HTTP／Files／Image 存在类似风险，单独登记统一 bridge 合同整改，不覆盖旧基线或封存归档。
- [x] Android 独立库 AAR、默认 Debug、显式 `foundationInternalHost=true` Debug、unsigned Production 实际构建成功；iOS Release／Production 两架构及本地模拟器签名检查通过。主控实际解析 APK class_defs、AAR 和四个 Mach-O slice，确认新实现单份、旧实现缺席及完整桥方法；尚未宣称双端设备运行。
- [x] Harmony 官方静态 HAR、主工程默认／Production HAP 实际编译并独审。外部工程物理安装固定 HAR，由消费者编译 ETS／header 为 ABC／so；不是预编译 ABC，也不等于 Boot npm 源码归档的原生消费。
- [x] Harmony 两个专用身份各首次、旧版冷启、正常覆盖升级、新版冷启，共八进程、92 次真实桥调用。旧核心全文保留；真实系统 HUKS 密封数据在安装前后 SHA 不变，原健康／取消日志与模块失败历史跨升级保留，ACK／幂等和错 scope／旧 bootId 拒绝通过。版本变化重置宿主失败计数符合原算法，同安装 UID／installTime／token 保持。
- [x] Harmony 使用 API24 工具链、实际专用 API23 模拟器及明确测试 probe；旧 Error factory adapter 差异、硬件 HUKS 范围、正常编译器元数据与锁来源分别记录。源码、主构建、外部构建／运行独审分列，不能累计为整个平台覆盖率。
- [x] 默认综合回归 791 项：781 通过、0 失败、10 项既有原生 opt-in 跳过；Boot 相关源码 8 项及实际输入／旧收据 3 个目标通过。组间重叠不相加。CI 纳入纯接线／行为检查，原生配置端口有独立命令；没有部署 runner。
- [x] 下载／环境／观察器错误保留后修正，未通过修改原生行为或放宽检查通过。鸿蒙临时工程已精确清理，专用模拟器关闭，应用数据、HUKS 密钥及共享缓存保留。
- [ ] Android／iOS 仓库外 npm 原生消费、原主宿主同安装升级与完整候选恢复继续推进；完整公共 JS Boot 闭包尚未交付。Harmony 原生 Session、Production 运行身份、完整模块健康／回退、正式签名／真机和独立团队／业务接入仍待。长期包源／独立 runner 暂不部署，整体整改未完成。

[接入与责任边界](../foundation-v2/native-boot-integration.md) · [主控汇总](../../artifacts/foundation-v2/native-boot-library/verification.json) · [npm 独审](../../artifacts/foundation-v2/native-boot-library/independent-package-r1.json) · [双端实际构建](../../artifacts/foundation-v2/native-boot-library/mobile/build-r1/verification.json) · [鸿蒙最终报告](../../artifacts/foundation-v2/native-boot-library/harmony/verification.json)。

## 第二十七批：统一 iOS RN 桥声明合同

- [x] 从公开 catalog 的 36 份 iOS 原生源码采集独立合同，记录 12 个模块、69 个方法和两个视图属性。覆盖 HTTP／Files／Image 等旧头文件未声明的 RN 导出，不修改现有 27 份 API 或原生包。
- [x] 识别模块名称、JS 重映射、完整原生选择子、参数类型与同步标记，以及 view／shadow 属性；跳过注释和字符串，拒绝未知声明、重复项及不完整括号。基线只创建一次，检查命令不自动接受变更。
- [x] 七项真实 HTTP／Files 声明的内存变异均拒绝。工具 40 项回归通过，主控新增实际 `checkPackages` 入口负例后共 41 项通过，磁盘 SDK 源码保持原字节。
- [x] 主包检查已执行桥合同守卫；默认测试与 SDK CI 通过既有通配符自动纳入相关回归。独立新基线不覆盖旧 API，归档交付版本保持。
- [ ] 本工具只覆盖声明宏，不解析 DTO／错误码、事件 payload、非宏常量、预处理有效分支或实际运行行为。三端一致性、最终原生注册和系统运行仍须各自验证；没有部署独立 runner。

[合同说明与边界](../foundation-v2/native-bridge-contract.md) · [工具验收](../../artifacts/foundation-v2/native-bridge-contract/verification.json) · [主控整合验收](../../artifacts/foundation-v2/native-bridge-contract/primary-verification-r1.json)。

## 第二十八批：公共 Boot JS SDK、发布契约与文档接入

- [x] 新增 `@foundation/boot@0.1.0-next.0` 与 `@foundation/release-contracts@0.1.0-next.0`，当前 31 个真实归档。Boot 一个工厂提供八个协调方法；共享契约根入口和 validation 子入口公开，完整 ReleaseRuntime 编排仍为私有实现。
- [x] 原尝试／健康／取消规则和错误类语义保持，旧运行时转发到相同契约。九个类型／函数节点保留、14 个调用文件仅改导入／测试替换字面量；三端原生 Boot／Session 数据、密钥域与恢复语义没有因本 JS 切片改动。
- [x] 31 档真实打包，旧 29 个完整归档逐字节相同，482 个成员与当前公开文件一致；只新增两份 API，旧 28 份 API／桥合同文件保持。两个实体安装 SDK 消费者各 266 项通过，严格类型与共享错误身份通过；原生绑定是明确 JS 测试端口。
- [x] Android／iOS internal／Production 四份 Repack 图及 Harmony default／Production 两份 Metro 图实际构建通过，Boot 与发布契约的实际 dist 各一份，内容等于冻结 tarball。四份 Repack stats 的错误／警告为零；Harmony 没有虚构 Rspack stats。1727 个输入和 200 个默认中间产物保持，未重写发布收据。
- [x] 临时 registry 完成 31 档发布／HTTP 读回及两个全包消费者；另一轮两个最小消费者只直接安装 Boot，install→npm ci 后实体运行闭包恰为 Boot／release-contracts 两包，锁不变。服务、临时 state 和消费者已清理，长期部署继续按用户要求延期。
- [x] fresh-context agent 只读公开接入文档和 API，在仓库外发现票据值约束及同步 authority 工厂说明缺口；补齐文档后，新尝试 40 项运行检查、strict NodeNext 与两包物理闭包通过。首轮文档红项及复测自身错误保留，未查看 SDK 实现补答案。这是普通 Node＋JS 测试端口接入，不能替代独立人类团队或三端接入。
- [x] 最后整合回归 878 项：865 通过、0 失败、13 跳过（10 项原有原生 opt-in、两项新 fresh-policy opt-in、一项新 Swift 公开头窄类型检查 opt-in）。Swift 目标另以真实 Simulator SDK 和 RN 协议声明端口通过；不是完整原生运行。此前 R1 为 877／865／0／12，新增目标后 R2 单独保留。实际 runtime／旧收据三个目标通过。组间重叠不累计，JS 图、端口测试、原生构建和系统运行分别记账。
- [ ] Android／iOS 新 NativeBoot npm 原生消费者及原主宿主同安装升级继续验收；Harmony 原生 Session、完整模块签名准入／组合健康回退、Production 运行权威、原生修复升级、正式签名／真机与独立团队业务接入仍待。整体整改未完成。

[Boot SDK 接入](../foundation-v2/boot-sdk-integration.md) · [主控核验](../../artifacts/foundation-v2/boot-sdk-productization/verification.json) · [独立交付复核](../../artifacts/foundation-v2/boot-sdk-productization/independent-delivery-r1.json) · [文档接入复测](../../artifacts/foundation-v2/boot-sdk-productization/doc-consumer-r2/index.json)。

## 本轮整合交付：完成实现，测试暂缓

- [x] 41 个公开版本包已实际打包，完整 NativeSession 与其余 RN SDK、模块／发布运行时公开交付。
- [x] CLI `.6` 支持 Foundation 基座与 Android／iOS Federation 组合；宿主保留唯一原生注册及 Boot／Session 就绪门。
- [x] 鸿蒙真实五域清理、持久化 Session、HTTP 双围栏、图片身份 v2 与 Debug 11 接口已接通。
- [x] 公开 SDK 严格编译与三端主工程 Production 编译完成；iOS 为未签名模拟器 arm64，鸿蒙为 unsigned HAP。
- [x] API、锁文件、发布清单和接入文档已同步，旧封存批次未改动。
- [ ] 按用户要求未运行本轮测试／设备／覆盖升级验收；长期包源和远端 CI 不部署。

本轮范围与归档入口见[实现交付](../foundation-v2/implementation-delivery.md)。不把包数量、编译成功或历史绿色测试当作当前生产可用性的证明。
