# 原生宿主边界与退出清单

2026-10-26 静态引用复核。原生库已经独立交付的能力，与宿主仍持有的深链/模块目录实现分开核对；文件数量不等于两份实现。逐文件原文、分类、引用与本次格式化证明记录在 `artifacts/foundation-v2/native-maintenance-20261026/`，历史归档不修改。

## 当前边界

Android `src/main/java/com/boilerplate` 实际 35 个 Kotlin 文件：25 个深链/Inbox owner，3 个 Debug 模块目录 IO，2 个 Debug bridge/注册，2 个应用入口，AppStore 配置、HTTP service 组合及 Boot typealias 各 1 个。加上 internal 4、production 3、JNI 入口 1 后是 43 个源码文件。variant 同名类互斥编译，不是一起加载的重复类。

iOS `Boilerplate` 直属 83 个文件：78 个原生源码/头、1 个 `.inc`、2 个 plist、storyboard 与 privacy 各 1；资源目录另计。79 个原生/包含文件中，47 个深链 owner，12 个可信配置 adapter，7 个 Debug/扫码/ModuleStorage 文件，7 个转发头，3 个 App/Scene 组合，2 个互斥商店 catalog 及 1 个 TLS 策略。本轮删除下述两个无代码引用的转发头后，原生/包含文件为 77 个；不是删除两份能力实现。

- Boot、Session、HTTP、Image、Storage 的主体实现均由独立 package/Pod/Gradle project 持有。宿主 Boot/Session 等转发头和 Kotlin typealias 不维护第二份 ledger。
- Debug 的 Session metadata、凭据与持久化状态已经由 NativeSession 持有。宿主保留真实 ModuleStorage 路径校验、目录锁、inventory 和定向删除，以及扫码/重载 UI；不能把这些删除为成功空回执。
- DeepLink/Inbox 当前 App 仍使用宿主实现；P1 已建立独立候选包，尚未接入 App，P2/P3 再切换。其 V1/V2 codec、prepared、journal、head、bootstrap 与 Session floor/commit 是不同格式/职责，不能仅按名字相似删除。

## 本轮已移除

- [x] **NH-01：`FoundationImage.h`**。宿主没有代码 import；原 PBX 仅两个 file/group reference，没有编译源条目。Image adapter 直接 import NativeImage 的公开配置头。删除旧头及两个 PBX 引用。
- [x] **NH-02：`FoundationRecoverableMetadataCommit.h`**。宿主没有代码 import/PBX 条目；Image adapter 已直接 import `<FoundationNativeStorage/FoundationRecoverableMetadataCommit.h>`。Session 的内部普通 include 由其 Pod 对 NativeStorage 的依赖解析，未复制 helper。删除这个跨仓库相对路径转发头。

## 必须保留与准确删除条件

以下是可追踪的后续任务，不代表本轮已完成或应直接删文件。

| 任务  | 当前文件/职责                                                                                                            | 实际引用                                                                   | 删除条件与应保留保证                                                                                                                                                                                                                                  |
| ----- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NH-03 | Android `FoundationBootLedger.kt` typealias；iOS `FoundationBoot.h`、`FoundationCandidateEnrollmentGate.h`               | MainApplication/MainActivity/Debug；Swift bridging、Debug、BootHostAdapter | 将这些具名调用点全部改为公开 NativeBoot/NativeSession import，更新旧 source-locator 测试，实际 native compile 后删除转发文件。不得另建 ledger 或跳过 preBoot gate。                                                                                   |
| NH-04 | iOS `FoundationSession.h`、`FoundationNetwork.h`、`FoundationNetworkFenceGuard.h`                                        | NetworkHostAdapter、Debug/Production、Session 相关 includes                | 所有宿主/测试入口直接引用公开 Session/HTTP header；HTTP C ABI、锁内授权/retire 及错误边界保持，后删除转发头。                                                                                                                                         |
| NH-05 | Android `ExistingSessionHttpService.kt`；A/I 各 HostAdapter                                                              | MainApplication、AppDelegate/bridging；可信 app/config/ModuleStorage 注入  | 普通接入方仍必须初始化可信 config。这类薄组合保留；只有公开构造 API 可直接表达现有配置且所有调用点改为直接组合时，才能删除额外包装，不能让 JS 提权。                                                                                                  |
| NH-06 | Android `FoundationDebugIdentity{Files,FilePolicy,Cleanup}`；iOS `FoundationDebugIdentityRegistry.h` 的 ModuleStorage IO | SessionHostAdapter 的锁/inventory port、Debug prepare/complete             | 新独立模块存储 owner 提供真实 no-follow inventory、同一个 OS lock、定向删除与 fsync；bootstrap 的 ModuleStorage→Boot→Session 顺序和完成回执均通过原故障回归及受控实际消费者后，宿主才能仅注入该 owner。Session metadata 不再搬回宿主。                |
| NH-07 | A/I Debug bridge、扫码 Activity/ViewController、`.inc`；Android internal/production adapters                             | RN 单次注册、扫码生命周期、生产 unavailable 实现                           | 完整 NativeDebug 包同时接入现有 Permissions 物理 broker、原 cancellation/late-result/owner/identity cleanup；生产物理排除扫码/相机，internal UI 可编译运行，再迁移唯一注册。不可只抽 wrapper 留第二份 broker。                                        |
| NH-08 | 两端 DeepLink/Inbox 家族及 SessionDeepLink floor/commit                                                                  | 同家族交叉引用；iOS 多个 `.mm` 在 PBX Sources；Android main sourceSet      | 先独立交付完整 Inbox owner，再迁移 host ingress/config。旧 AES/Keychain/AAD、V1/V2读写、prepared/journal/head 恢复、Session floor、同路径锁和错误均须兼容；对仍支持的旧数据格式不能只凭当前新装不用而删除。退出旧格式需单独支持窗口和同安装迁移证明。 P0：测试已改用共享定位函数，源码仍在宿主。P1：新增 Android/iOS 候选包，Kotlin 包名为 org.foundation.deeplink；App 与 P0 定位仍使用宿主副本，鸿蒙不支持。 |
| NH-09 | AppStore internal/Production catalog、TLS policy                                                                         | AppStore/Image/HTTP host configure；variant 专属 source                    | 宿主有真实市场/环境配置时继续保留。生产 catalog 为空与 HTTPS-only 是可信默认，不能借 internal target/loopback 顶替。只有将同值配置转入正式宿主配置入口后才删重复常量文件。                                                                            |
| NH-10 | MainApplication/MainActivity、AppDelegate/Scene、JNI OnLoad                                                              | 系统进程入口、React host 注册、原窗口/Boot admission                       | 保留宿主职责；仅能力实现迁出。后续缩小入口需保持原 Boot-before-JS、单 scene/root 和 failure UI，而非以“薄壳”为由移除准入。                                                                                                                            |

没有发现一份既在宿主编译、又在独立能力包同时编译的完整 Boot/Session/HTTP/Image/Storage 实现，因此本轮不以减少文件数冒称消除了这些能力的双重维护。后续状态应按上述任务和实际引用推进。
