# 十项整改状态

更新：2026-11-01。本页只记录当前状态和缺口，不按开发批次追加。**项目尚未完成整体功能验收。** [新开发候选 SDK](../../releases/foundation-sdk-20261101-candidate-r1/release.json) 已本地封存，包含 42 个公开包、BOM 与验证副本；原 RC3 的 41 包归档保持。新候选的 JS 安装／升级结果不能代替端上运行及旧数据迁移资格。精确坐标见 [BOM](BOM.md)。后续 Android 纯解析优化、iOS Keychain 属性修复与调试签发工具已继续分项提交，尚未纳入该封存候选；再次交付必须使用新版本和新归档，不能覆盖原坐标。

公开 SDK 的仓库外 Android 薄壳已通过真实 tar 升级、类型检查及原生重建；R6 更新 11 个业务直接依赖和 CLI，47 个其他工程文件保持原字节。最新同安装升级保留 UID、22 个当前受保护文件和 20 个密钥别名，实际恢复为 Host3 ready／anonymous／cleanupPending=false。Main fixture 耦合、宿主分块 resolver 和 URL polyfill 缺失均已修复。[构建](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r5/native-build-result.json)、[保留数据](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r5/device-public-host-r1/install-preservation.json)、[真实 ready](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r5/device-public-host-r1/host-ready.json)。

**二维码模块运行仍未完成验收。** Android `Os.link` 的 SELinux 拒绝已改为现有 `renameat2(RENAME_NOREPLACE)`；真实 untrusted_app 的 7 项文件系统回归通过，保留锁、Current、散列、inode 及回滚保证。最新实际扫码已取得正确 R6 会话和签名清单；默认 Python HTTP/1.0 文件服务出现响应头 EOF，保持同一 APK／模块／会话／超时的 HTTP/1.1 对照已连续下载多个文件并越过旧失败点，整包安装、执行和健康仍在验证。[OS 回归](../../artifacts/foundation-v2/revalidation-20261031T2345/native-copy-publish-android-r1/verification.json)、[传输对照](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r5/service-r2/transport-comparison.json)。

**最新 SDK 总归档尚未封存。** 本机 R6 的 42 个不可变 tar 已核对 886 个发布成员，相对 R5 为 14 个新坐标、28 份原字节复用。外层使用说明和安全验证摘要已准备，待最终复核；Git 可下载的 R1 只按其内置 BOM 接入。R2 总归档在发布前审核中撤回，未提交或发布。
用户已清理原 `artifacts/` 及部分构建目录。旧通过数和归档链接属于历史记录，原验收文件当前不可用；不计为新 SDK 复验通过。新批次为 `artifacts/foundation-v2/revalidation-20261031T2345/`，沿用设备原安装、数据、密钥和已提交签名策略。Git 中的源码及 `releases/` 不受该次清理影响。

当前代码检查点：Production 页面已接公共发布控制器，实际 V3 JS IO 也已抽入公开 `@foundation/release-runtime/native-io-v3`，主工程只保留原生绑定（`b349334`）；原生 scoped failure journal 为 `a55869b`，健康后的当前启动懒加载门禁为 `d3bbf28`。可复用扫码 UI、Debug 工具及生成器 opt-in 已进入现有 SDK（`1e32b1f`）。旧登录态 Source2 验证／恢复与双端原生发布 IO 已合并提交（`762f858`／`e700c93`），生成器显式 Release 接线为 `62d784b`。iOS Release／Production 整包构建、链接及模拟器签名检查已重新通过，仍不等于真实 Production Source3 端上资格。

同安装调试已定位业务日志误用 64 KiB 侧车发布上限；修复 `1c300e2` 保留侧车限制，并按 Attach 2 MiB／业务 4 MiB 的类型化边界发布。新批次 Android 同安装保留数据恢复已通过：原 66,850 字节临时日志恢复，四域进入 schema3 ready，真实 restore 结束为 anonymous／cleanupPending=false；新业务 WAL 82,590 字节已持久化。新批次已通过真实 SDK 文件发布边界 6 项、原生相机预览及用户取消；最新包的程序主动取消／排空复核通过。

Android 当前性能补丁已实际构建并以同安装升级运行，保留原安装、数据、密钥、签名策略和 180 秒预算。升级前后 20 个 no_backup 文件逐字节一致；最新性能运行 **bootstrap 155.832 秒、Host ready 156.649 秒**，最终 anonymous／cleanupPending=false／resourceProtocol3。此前观测有 126.778 秒 ready 和约 182.6 秒超时；各轮保留状态及回执规模不同，不能作为同 payload 受控对照。一次原生业务调用仍有 255 次读取／255 次逐次解密，严格解析与完整校验各 6 次；181 次来源绑定只准备纯事实 2 次，但仍有 181 次实际物理观察，Attach open 36／shape 6／proof 26 次。**恢复仍过慢，不能宣称性能已达标**。[实际运行报告](../../artifacts/foundation-v2/revalidation-20261031T2345/debug-v3-qualification/android-r10/performance-analysis.json)。

Android 与 iOS 新调试包已预编译启用配置服务，并核验实际签名和资源绑定。两端 `demo_a`、`demo_b` 均真实构建、清单校验并独立签名，各 50 个文件绑定实际 App 运行时；Android 当前 R10 的 100 文件已实际 HTTP 下载并核对。**Android App 的配置 provision／configuration、实际 CameraX／ZXing 解码和正确 R10 会话 HTTP 200 均已验证。** 服务端新增仅观察的 ID 摘要和状态记录，将人工预检与设备请求按文件偏移隔开，设备两次会话请求的摘要均与保存的 R10 A 完全相同。原生登记在 8.768 秒后返回有效 registered／protocol2 回执，超过 Main 旧 JS 5 秒默认观察预算；UI 仍拒绝，外层异常码未直接捕获，下载／执行／健康未到达，四类模块目录文件数均为 0。原登记及原生聚合终态结束后才正常停止 App，没有杀掉未定事务或重试。此前一次 410 的旧海报解释仍未直接证实；重启同一 AVD 并将启动海报明确改为 R10 后，本次正确会话归属已由后端实证确认，22 个 no_backup 文件及 20 个密钥别名保持。宿主旧 Debug UI 仅接 A；B 的签名和服务下载不代表端上执行。iOS 新包已归档，尚未安装运行。[当前设备结果](../../artifacts/foundation-v2/revalidation-20261031T2345/debug-v3-qualification/android-r10/runs/qr-observe-r1/device-camera-r2/run-result.json)、[当前服务结果](../../artifacts/foundation-v2/revalidation-20261031T2345/debug-v3-qualification/android-r10/runs/qr-observe-r1/service-integration-final.json)、[iOS 构建与签名](../../artifacts/foundation-v2/revalidation-20261031T2345/debug-v3-qualification/ios-r2/combined-build/build-and-modules-terminal-report.json)。

iOS 独立资格 App 已实际完成正常 V2 种子→同安装 Source3 匿名恢复，bootstrap **18.520 秒**，最终 ready／anonymous／cleanupPending=false／resourceProtocol3。实际原生 ensure 验证完整 payload 与四域 enrollment，四域清理／ACK／候选准入和提交均完成；原 P／R／安装秘密逐字节保留，系统更新时的数据容器路径变化如实记录。[终态证据](../../artifacts/foundation-v2/revalidation-20261031T2345/debug-v3-qualification/ios-r1/source3-recovery-r3/source3-recovery-terminal-report.json)。该运行使用尚未纳入封存 SDK 的 Keychain 属性与原子 enrollment 修复；旧 pending WAL 兼容通过版本化事实保留原目标，已过原生宿主端口的进程中断／冷恢复回归；该修复不追写到 R3 实跑结果或封存 SDK。此结论不覆盖 Main 生产数据、配置服务、二维码下载／验签、多 bundle 执行、OTA 或真机资格。

针对登记耗时，Android 已复用同一锁内、相同已认证正文的纯绑定事实及 Attach 不可变解析树。逐次解密、当前安装／环境、水位和物理资源检查保持。Store／WAL 91 项、Attach 既有矩阵 57 项和新增隔离组及合并原生库编译通过，新 APK 的恢复实跑如上；Debug 登记需另按实际调用观测，不以 bootstrap 或端口回归替代。上述源码修复仍需新版本 SDK 交付。相对 R1 的 885 个发布文件，新闭包包含 NativeSession 的 7 个原生实现修复和 6 包精确版本／文档／生成器 pin 更新；其余 36 包已核对所有发布成员仍为原字节，后续应复用原归档，不能在旧坐标重发新内容。

这里的 5 秒是 Main 旧 Debug 身份适配器的默认观察预算，并非用户约定 SLO 或公开 SDK 统一契约。公开 Devtools 直接跟踪真实原生命令 Promise，完整 `dispose()` 等待 pending／actions 和网络 drain；普通 `close()` 不等于身份退休。Main 的 `Promise.race` 超时不会取消原生事务，也未保留输掉 race 的原 Promise，晚登记可能留下 owner／namespace 占用；完整合法 Session 退休可清理，普通页面关闭不能据此宣称已撤销。此可用性缺口不能靠放大超时数值掩盖。协议 2 是 Source3 Debug metadata 保留的真实语法，公开 commandV3 也明确做同样翻译，并非 Source3 降级。[Main 适配器](../../apps/mobile/src/foundation/host-session-identity.ts)、[公开 Devtools](../../packages/foundation-native-debug/src/devtools.ts)。

Android 单包 ART 实验已结束：请求 `speed` 的命令及详细诊断均退出 0，但系统实际应用的是 `verify`，不是 AOT `speed`；APK、UID 及 22 个 no_backup 文件逐字节保持。该结果不证明性能改善，也未单独追加冷启动。[实验回执](../../artifacts/foundation-v2/revalidation-20261031T2345/debug-v3-qualification/android-r10/art-dexopt-experiment-r1/result.json)。正式性能基线需要采用经过审核的非 Debug 构建与确定的 ART 状态，不能从当前 Debug 资格运行推断生产性能，见 [Android 官方测量说明](https://developer.android.com/topic/performance/measuring-performance)。

## 当前交付维护约束

- [x] 已完成源码按功能分项提交并核验精确冻结清单，活动任务的后续改动继续独立提交；持久备份位于仓库外的 `~/.local/share/foundation/backups/`。当前没有 Git 远端，未声明异机备份。
- [x] 留存改为同能力／身份／配置只留最终轮，升级 old/new 明确例外；665 份重复归档复用字节，11 个中间 APK 实删，另清理 iOS 可重建缓存，合计约 5 GiB。[产物回执](../history/artifact-retention-20261026-receipt.json)、[留存规则](../../CLAUDE.md)。
- [x] 本页只记当前状态；完整批次历史移到 history，使用者入口不再追加历史流水。
- [x] 固定 Node 24.19.0／npm 11.12.1，已安装至持久工具链目录；[测试 SDK](../../releases/README.md)及 SHA 纳入 Git，未部署远端包源。
- [x] [宿主边界与退出条件](native-host-retirement.md)按真实职责登记；DeepLink/Inbox 已切至独立库并删除双端 72 份宿主主体，Android／iOS 主工程构建通过。业务 URL 入口与原生保留数据升级尚未验收。
- [x] [42 包 BOM](BOM.md)记录当前候选的精确 npm／Gradle／Pod／OHPM 组合；32 个 npm 包闭包和 9 个独立 HAR 定版，正常工具更新 npm／Pod／OH 锁，外部既有版本未漂移。10 个未变包复用 RC3 原归档。
- [x] JS/TS/Python 工具、原生长行源加入格式门禁；格式变化通过语言结构证明，旧源码保留测试维持精确迁移白名单及语义负例。未改写旧 SDK 为新源码构建。此前维护回归在开启原生 opt-in、具备 JDK17／Kotlin、Android SDK、Xcode 和真实 HTTP HAR 时 1226 项全通过；默认环境记录为 1180 通过、46 项原生 opt-in 跳过、0 失败。默认结果于 2026-10-26 复核，见[复现入口](testing-report.md#复现入口)；两个新源码仓库外消费者分别通过 266 项行为检查，留存工具 8 项通过。详见[维护验证](../../artifacts/foundation-v2/maintenance-20261026/verification.json)。

## 十项状态

| #   | 整改项         | 当前已具备                                                                | 仍未完成                                                                 |
| --- | -------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 1   | 版本依赖交付   | 42 包候选归档、精确坐标与锁、两个外仓消费者及 RC3 依赖升级                | 新候选的原生薄壳构建／保留数据升级；独立团队演练                         |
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

| 缺口                             | 当前行为                                                                                                                                           | 完成条件                                                                                                                                                           |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Harmony 正式 release 执行        | 原生 Image/Text/render、健康提交／ACK／outbox、真实 Production 消费者已提交；独立模拟器保留数据冷启动通过，能力常量已启用，默认业务配置 disabled   | 真实业务签名／服务／受控账号与物理设备验收；不能将独立测试签名资格扩大为正式分发                                                                                   |
| Harmony controlled tokenView     | 已实现原生 PixelMap 视图、load/query/release、身份隔离与撤销；HAR／Production HAP 构建及 14 项定向端口用例通过                                     | 实际设备显示、取消竞态和身份退役验证；不能以端口用例代替系统验证                                                                                                   |
| NativeSession candidate／schema3 | 双端业务 reducer、可信来源认证、类型化 WAL、清理确认／候选提交／刷新及有界回执已落地；Android 与独立 iOS 资格 App 的保留数据匿名四域恢复已验证     | Android 当前保留数据恢复约 156 秒；iOS 同安装匿名四域恢复已实跑 ready，旧 pending WAL 版本化兼容已过原生宿主端口回归，最终源码仍待后续组合资格；真实认证与完整故障迁移未验 |
| Storage／Image V3 资源域         | 双端 Storage 租约／CAS／WAL／清理／压缩、V2 protected manifest 接管和 Image 已提交；原生系统探针通过，使用编译测试 authority                       | 旧数据可信映射、三端支持范围、实际 Host／SDK 消费和系统级恢复闭环；不能只提供接口或永久拒绝                                                                        |
| Network V3 producer              | 双端实际请求／上传下载／原生文件选择／取消与租约清理、独立 host-control 模式已提交，并有各端系统专项；共享 Host 已实际持有网络实例                 | 完成统一 Session／Debug／控制面原生宿主组合；单独 HTTP 探针不证明整套业务恢复                                                                                      |
| Debug V3 producer                | 受保护 metadata／WAL、原生扫码 Task、受控 module 文件、net3 下载接收及同步脚本执行和消费者已提交；Android 实际相机解码、会话 HTTP 200、取消／排空已验证 | 原生硬链接发布已修复并过真实 OS 回归；公开消费者在 HTTP/1.1 对照连续下载，整包执行／健康、身份切换、冷恢复及 iOS 组合资格仍待验                                                |
| Production OTA 资格              | 已有真实构建输入 profile、固定 descriptor 和只读 SDK；两端 bundle 已实际初始化 Federation／单一 Core，原生 App 编译链接通过                        | 生产页面／公共 controller／V3 JS 适配已接通；双端原生端口、完整下载加载／组合健康／回退与正式分发尚待闭合                                                          |

这里的 schema3 指原生 Session 业务状态；module-only candidate／健康回退已有独立合同，不能混为同一能力。

详细边界：[模块／发布运行时](module-release-runtime.md)、[构建身份](runtime-identity.md)、[NativeSession](native-session-integration.md)、[Image](native-image-integration.md)。

## 当前测试与仍需验证

新批次已重新执行 28 个公开 JS／TS 包严格编译；共享运行时专项 78 项、旧 Debug 适配 6 项、Production 页面 5 项、原生 IO 的 JS 适配端口 6 项、Bootstrap renderer 11 项通过，App TypeScript 通过。原生 IO 用例中的系统端口是显式模型，不代表真实 socket／FD／脚本已验收；这些范围不当作整仓通过。另外新增 Boot 当前健康启动的懒加载门禁：Android 独立编译、iOS 27.2 SDK 语法检查和实际 ObjC 门禁方法 11 个行为场景通过，认证存储／锁为显式端口；原生依赖清单解析 5 项通过，已覆盖 scanner 子项目、Pod subspec 和精确外部依赖。新候选的 42 包公开门禁与 79 项交付回归已通过；两个真实外仓消费者各 271 项行为及严格类型通过，RC3→42 包的同消费者依赖升级与新增入口验证通过，均使用显式原生端口，不代表端上或原生数据迁移。鸿蒙最新 Production 双 ABI 无签名 HAP 已构建并核验生产边界，未操作设备。

清理前的 RC3、三端原生专项和维护回归结论统一在 [测试报告](testing-report.md) 与历史归档查阅，不在本页累加通过数。旧日志不可用的项目必须在新批次重新执行。

- [x] 当前候选已定版并更新 API、BOM 与依赖锁，封存不可变 SDK，完成外仓 JS 安装和 RC3 依赖闭包升级。
- [ ] 新 SDK 原生薄壳构建、原安装保留数据升级及完整运行闭环。
- [ ] 完整双端 Debug／Production 下载、执行、健康与回退；旧登录态真实 provider 迁入；指定旧安装的保留数据升级。
- [ ] Harmony 与移动双端的明确支持差异、实际设备显示／取消／身份退役，不能以端口模型代替系统验证。
- [ ] 外部发布资格：真机、正式签名与商店检查、真实业务认证／HTTPS 端点和受控账号资源；不以模拟器匿名恢复替代。
- [ ] 独立团队／干净 runner 的接入维护演练；长期包源与远端 runner 依用户要求暂不部署。

复现和逐项证据统一见[当前测试报告](testing-report.md)；可接入边界见[快速开始](quick-start.md)、[完整基座生成器](../../tools/native-consumer/README.md)和[发布前续验](release-acceptance-20261026.md)。

## 历史与依据

- [整改批次历史](../history/foundation-v2-remediation-20261026.md)：原状态页与各批次原结论，含当时未完成项；不作为当前状态清单。
- [Federation 薄壳原生验收历史](../history/foundation-federation-native-consumers-20261026.md)：CLI `.5` 截点的六项构建、八项运行及其限制。
- [可靠性矩阵](reliability-risk-matrix.md)、[维护库存](maintenance-inventory.md)、[支持与补丁](support-and-patches.md)：机制依据和维护决策。
