# Federation 薄壳原生验收历史

归档日期：2026-10-26。以下是 CLI `.5`／26 包截点的构建与运行记录，不是当前 SDK 的新增验收。当前接入使用[公开构建工具指南](../foundation-v2/federation-build-integration.md)，当前能力与待办见[整改看板](../foundation-v2/remediation-status.md)。

本次验证使用已封存的 CLI `0.1.0-next.5`、Federation build `0.1.0-next.0`、Core `0.1.0-next.0` 和 Connectivity `0.1.0-next.1`。两个仓库外应用身份均正常安装实际归档，使用原生成入口与页面。构建策略和 fallback 来自版本依赖，没有复制到消费者。

## 已通过的范围

| 范围 | 结果 |
| --- | --- |
| Android Debug | 两身份实际编译；Repack／Connectivity 各目标 DEX class definition 一份，真实 PackageList 注册 |
| Android Release | 两身份实际 Gradle bundle／Hermes 阶段及 APK 通过；APK 内资产与任务输出逐字节相同 |
| iOS Release simulator | 两身份标准 RN bundle／Hermes 和原生构建通过；实际 ScriptManager／Connectivity 符号各一份 |
| Android API34 原入口 | 两身份各首次／进程冷启，真实 Connectivity、原按钮远程加载与 Core 构造器／Scope 身份通过 |
| iOS26.5 原 Release 入口 | 两身份各首次／进程冷启，真实 XCTest 点击原按钮及相同检查通过 |

共六个原生构建和八个运行场景。Alpha Android Debug 沿用 R1 的真实成功产物，并在接续时重新核对 4683 项原输入及 APK 字节；其余三项基础构建来自 R3，再追加两项 Android Release。它们不是一次 fresh 四项构建。R1 的 Java 全限定名观察误判、R2 的 GitHub Pod 下载失败及 Android XML 观察器误判均保留。

## 证据与限制

两个平台各有 12 次真实 manifest／container／chunk 响应，记录字节与静态远程构建文件一致。Android Debug 使用真实 Repack 开发服务；其四次 host 响应为开发模式内存编译，原始 MIME body 和 JS 部分分别归档，不能与磁盘 Release 式 host 宣称逐字节相同。

iOS 仅为模拟器正常添加临时 adhoc 签名。JS、Info／ATS 与原 R3 归档逐字节相同；每个 Mach-O slice 的全部 `__TEXT` section 内容保持。Mach-O 整体字节会因签名变化，不能声称整个二进制不变。这里的 Release 是编译配置，不是主基座的 Production 发布 profile，也不是商店签名。

没有替换原始 JS 入口、注入 NativeModule 假实现或放宽网络策略。Android Release 在本次只验证打包链，未验证其 localhost HTTP 模块加载。正式 HTTPS 来源、签名模块授权、完整兼容准入、组合健康确认／无损回退、跨版本升级、真机和 Harmony 对应运行仍需单独验收。

原生成页面校验 remote 身份、ModuleScope／ScopeError 构造器和 Scope 实例后才显示成功。它不等于完整业务模块生命周期、取消竞态或 OTA 管理平台。第 22 批主宿主负例探针也不能自动成为本次薄壳负例的证据。

## 工具与复跑

正式原生构建工具为 `tools/native-consumer/verify-federation-native.mjs`；接续、离线核验及 Android Release 打包各有独立工具。构建需要 Node24、JDK17、Gradle9、Android SDK36／NDK27.1、Xcode27.1 和 CocoaPods。使用当前交付清单重新打包并选择新的输出目录；历史 26 档对应其原冻结截点，不能与之后新增包的 catalog 混称同一输入。

运行工具、源快照、命令和环境记录随[本批报告](../../artifacts/foundation-v2/federation-native-consumers/verification.json)保存。设备运行必须明确选用自己的测试设备、串行占用开发服务端口，并在结束后正常关闭服务与设备。保持应用数据和系统密钥，不用卸载／清空来通过冷启或升级测试。

独立审查后已删除本批临时消费者工程。删除前再次核对 74 个消费者公共成员、37 个 CLI 成员、24 次远程响应以及四组 host 原始 MIME／JS 字节；离线证据均保留。共享缓存与应用数据保留，原验收报告未覆盖。见[最终清理记录](../../artifacts/foundation-v2/federation-native-consumers/cleanup-final-r1.json)及[主控封存核验](../../artifacts/foundation-v2/federation-native-consumers/primary-verification-r1.json)。

[构建独审](../../artifacts/foundation-v2/federation-native-consumers/independent-build-review-r2.json) · [Android 运行独审](../../artifacts/foundation-v2/federation-native-consumers/independent-android-runtime-r1.json) · [iOS 运行独审](../../artifacts/foundation-v2/federation-native-consumers/independent-ios-runtime-r1.json) · [公开构建工具接入](../foundation-v2/federation-build-integration.md) · [整改看板](../foundation-v2/remediation-status.md)。
