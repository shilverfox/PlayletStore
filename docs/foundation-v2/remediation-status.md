# 十项整改状态

更新：2026-10-31。本页只记录当前状态和缺口，不按开发批次追加。**项目尚未完成，新开发版本尚未封版。** 已归档交付仍为 RC3 的 41 个公开包；开发工作区新增能力不能用该归档的测试结论替代。归档坐标见 [BOM](BOM.md)，历史执行范围见[测试报告](testing-report.md)与[发布前续验](release-acceptance-20261026.md)。

当前功能检查点：共享 Session V3 协调器 `62e1aa7`、Storage V3 适配器 `fcb510d`、双端原生 Image V3 `9692ead`、鸿蒙受控图片 `e9793ea`、鸿蒙原生发布健康与可配置准入 `e36a02b`。双端 Storage V3／旧数据接管分别提交于 `2c82098`／`77ba992`，V3 刷新拒绝处理提交于 `0b9423d`；Network／Debug V3 及 Host 集成仍在工作区收口。这些是实现检查点，不是完整新 SDK 的发布结论。

## 当前交付维护约束

- [x] 源码持续建立 Git 检查点，已完成的功能范围单独提交；并行开发仍有未提交修改；持久备份位于仓库外的 `~/.local/share/foundation/backups/`。当前没有 Git 远端，未声明异机备份。
- [x] 留存改为同能力／身份／配置只留最终轮，升级 old/new 明确例外；665 份重复归档复用字节，11 个中间 APK 实删，另清理 iOS 可重建缓存，合计约 5 GiB。[产物回执](../history/artifact-retention-20261026-receipt.json)、[留存规则](../../CLAUDE.md)。
- [x] 本页只记当前状态；完整批次历史移到 history，使用者入口不再追加历史流水。
- [x] 固定 Node 24.19.0／npm 11.12.1，已安装至持久工具链目录；[测试 SDK](../../releases/README.md)及 SHA 纳入 Git，未部署远端包源。
- [x] [宿主边界与退出条件](native-host-retirement.md)按真实职责登记；DeepLink/Inbox 已切至独立库并删除双端 72 份宿主主体，Android／iOS 主工程构建通过。业务 URL 入口、保留数据升级及新 SDK 交付尚未验收。
- [x] [41 包 BOM](BOM.md)记录精确 npm／Gradle／Pod／OHPM 组合，公开包检查拒绝漂移；不要求接入方手动猜版本配对。
- [x] JS/TS/Python 工具、原生长行源加入格式门禁；格式变化通过语言结构证明，旧源码保留测试维持精确迁移白名单及语义负例。未改写旧 SDK 为新源码构建。此前维护回归在开启原生 opt-in、具备 JDK17／Kotlin、Android SDK、Xcode 和真实 HTTP HAR 时 1226 项全通过；默认环境记录为 1180 通过、46 项原生 opt-in 跳过、0 失败。默认结果于 2026-10-26 复核，见[复现入口](testing-report.md#复现入口)；两个新源码仓库外消费者分别通过 266 项行为检查，留存工具 8 项通过。详见[维护验证](../../artifacts/foundation-v2/maintenance-20261026/verification.json)。

## 十项状态

| #   | 整改项         | 当前已具备                                                                | 仍未完成                                                                 |
| --- | -------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 1   | 版本依赖交付   | 公开归档、编译声明、CLI 薄壳、实体 npm 安装与同锁 npm ci                  | 独立团队接入／升级演练，真实生产版本发布                                 |
| 2   | 原生能力边界   | 独立原生包与 Connectivity；三端 Boot／Session 有独立 owner 和宿主 adapter | 不等于所有平台功能等价；Harmony 缺口见下                                 |
| 3   | 统一模块协议   | ModuleContracts／ModuleRuntime／ReleaseRuntime、共同身份／依赖／回退合同  | 完整 Production OTA 资格与闭环；Harmony 默认业务配置关闭，可信配置可启用 |
| 4   | 跨端行为一致   | 公开桥声明、API 基线、共享向量与各端实际源码回归                          | 存储／系统差异仍分别实现；不支持项不能由统一声明补齐                     |
| 5   | 可靠性机制     | 原密钥／持久化／恢复保证与风险矩阵保留                                    | 结合真实业务故障和数据评估简化收益                                       |
| 6   | 自研范围       | 维护库存、替代方案和适配边界已记录                                        | 负责人、维护成本与替代试点的持续验证                                     |
| 7   | 产品／调试边界 | 发布白名单、Production 入口隔离、身份清理与默认拒绝                       | 完整安全审计、正式安装包及业务权限核验                                   |
| 8   | 版本与补丁     | 精确依赖、支持组合、补丁用途和退出条件                                    | 新组合／补丁退出的升级回归，未验证平台不自动扩入支持矩阵                 |
| 9   | 工程化         | 严格编译、公开 API、统一回归清单／JUnit、CI 定义与自部署配置              | 远端 runner／长期包源按用户要求暂不部署；没有远端执行声明                |
| 10  | 使用者文档     | 快速开始、生成器、API／接入／升级排障入口                                 | 无原作者参与的独立接入、维护与发版演练                                   |

## 功能与发布工程的真实缺口

以下需要开发或集成闭环，不能归为“只差真机／正式签名”。

| 缺口                             | 当前行为                                                                                                                                         | 完成条件                                                                                    |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| Harmony 正式 release 执行        | 原生 Image/Text/render、健康提交／ACK／outbox、真实 Production 消费者已提交；独立模拟器保留数据冷启动通过，能力常量已启用，默认业务配置 disabled | 真实业务签名／服务／受控账号与物理设备验收；不能将独立测试签名资格扩大为正式分发            |
| Harmony controlled tokenView     | 已实现原生 PixelMap 视图、load/query/release、身份隔离与撤销；HAR／Production HAP 构建及 14 项定向端口用例通过                                   | 实际设备显示、取消竞态和身份退役验证；不能以端口用例代替系统验证                            |
| NativeSession candidate／schema3 | 双端业务 reducer、可信认证 provider、类型化 WAL、清理确认／候选提交／刷新与有界回执已落地；仍有完整恢复与共享消费缺口                            | 完成冷恢复凭据链、四域真实 producer、SDK／Host 接线，以及完整故障与迁移验收                 |
| Storage／Image V3 资源域         | 双端 Storage 租约／CAS／WAL／清理／压缩、V2 protected manifest 接管和 Image 已提交；原生系统探针通过，使用编译测试 authority                     | 旧数据可信映射、三端支持范围、实际 Host／SDK 消费和系统级恢复闭环；不能只提供接口或永久拒绝 |
| Debug／Network V3 producer       | Session 已提供固定命令 reducer 和受保护 WAL；实际资源生产、执行入口与清理接线仍需完成                                                            | 原生入口真正消费身份／执行授权，物理 I/O 结束后产生准确确认                                 |
| Production OTA 资格              | 原有下载／安装／健康组件与单项构建证据不代表完整生产链；新消费者和健康链仍在集成                                                                 | 实际构建身份、兼容准入、组合健康、回退与正式分发资格完成验收                                |

这里的 schema3 指原生 Session 业务状态；module-only candidate／健康回退已有独立合同，不能混为同一能力。

详细边界：[模块／发布运行时](module-release-runtime.md)、[构建身份](runtime-identity.md)、[NativeSession](native-session-integration.md)、[Image](native-image-integration.md)。

## 当前测试与仍需验证

本轮 28 个共享 JS 包编译通过，Session V2/V3 协调器 25 项与 Storage 适配器 42 项通过；Android Storage／Files 编译与双端 JSON／旧数据规划／manifest／固定 WAL 组合 4 组原生可执行检查通过；Android 非空旧数据首次接管、140 次 CAS 及同安装两轮冷启动通过。鸿蒙发布健康相关 297 项回归及门禁调整后的 76 项检查通过，默认 unsigned Production HAP 构建通过；独立模拟器 r16 完成真实健康提交及同安装冷启动。iOS Storage 原生系统探针覆盖实际 Keychain／加密／WAL／CAS／清理和非空 V2 接管，包括源 SHA 改动拒删；双端均使用编译测试 authority，未完成完整 Session 接线。这些范围互有重叠，不能相加为整仓通过数，也不等于新 SDK 已验收。

以下为已有 RC3 和此前维护的限定验证范围：

- [x] RC3 41 包、644 个发布成员核验；统一回归在开启原生 opt-in 并具备相应工具链及 HTTP HAR 时 1209 项通过。独立 npm 消费者完成 191 项行为、22 项 UI 与公开声明检查。
- [x] Harmony 去除 14 个 wrapper 后，38 个原始测试文件、520 项通过；独立 inventory 守卫 15 项通过。移动双端原生端口、renderer 与统一回归存在重叠，组间不求和。
- [x] 三端独立测试薄壳完成限定范围的首次／冷启；移动双端另补 authenticated 跨进程恢复。实际 RN／系统密钥与测试认证 fixture 的边界见测试报告，不当作真实业务认证。
- [x] 主工程 Production 构建和公开依赖图已有证据；没有以 unsigned／Simulator 产物声称正式分发已验收。
- [ ] 已有实现仍需补充真实网络／私有图片解码与取消竞态、设备故障／备份回滚、指定旧生产安装的保留数据升级；历史 Boot／Security 专项不能替代整个 RC3 App 迁移。
- [ ] 真机、正式签名与商店检查、真实认证 provider／业务 HTTPS 端点和受控账号需要接入方资源。它们与上方未完成开发分开跟踪。
- [ ] 独立团队／干净 runner 的接入与维护演练尚未完成；长期包源与远端 runner 的部署暂缓，不记作功能已通过。

复现和逐项证据统一见[当前测试报告](testing-report.md)；可接入边界见[快速开始](quick-start.md)、[完整基座生成器](../../tools/native-consumer/README.md)和[发布前续验](release-acceptance-20261026.md)。

## 历史与依据

- [整改批次历史](../history/foundation-v2-remediation-20261026.md)：原状态页与各批次原结论，含当时未完成项；不作为当前状态清单。
- [Federation 薄壳原生验收历史](../history/foundation-federation-native-consumers-20261026.md)：CLI `.5` 截点的六项构建、八项运行及其限制。
- [可靠性矩阵](reliability-risk-matrix.md)、[维护库存](maintenance-inventory.md)、[支持与补丁](support-and-patches.md)：机制依据和维护决策。
