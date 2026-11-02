# NativeBoot 独立原生库接入

R27 接入坐标以归档 [BOM](BOM.md) 为准；当前公开 API／可信初始化见[@foundation/native-boot README](../../packages/foundation-native-boot/README.md)。历史构建与运行段落只保留其原版本和资格，不自动作为 R27 全平台通过。

`@foundation/native-boot@0.1.0-next.4` 将 Android／iOS／Harmony 的 Boot 账本、恢复策略、模块健康确认和取消日志从宿主实现中抽出。它在第 29 档交付批次加入；当前整个版本目录为 31 档，分平台验收记录见下文。它只提供原生库，不提供可从包根导入的 JavaScript SDK。

完整 JS Boot 和共享发布契约已形成独立版本归档，覆盖健康确认、发布票据与取消权威的公开类型闭包，见 [Boot JavaScript SDK](boot-sdk-integration.md)；不能只公开最初四个方法就称为完整交付。现有 Session JS SDK 见 [Session／ScopedStorage 接入](session-integration.md)，Harmony 原生 Session 仍未实现。

## 宿主负责什么

| 范围                  | 原生库                                         | 应用薄壳                                                   |
| --------------------- | ---------------------------------------------- | ---------------------------------------------------------- |
| Boot 数据             | 保留原路径、schema、密钥域、密封格式和恢复规则 | 保持应用身份、签名及已有数据                               |
| Android／iOS 权威检查 | 每次取得原 OS 锁后、读取账本前同步执行可信检查 | 注入原 candidate enrollment gate，保持 Boot→Session 锁顺序 |
| 二进制身份            | 按宿主提供的信息运行原轮转策略                 | 提供实际宿主身份，不能误用库自己的 BuildConfig             |
| 初始化                | 配置缺失时拒绝；首次使用后不能替换配置         | 在 RN 启动和首次 Boot 操作前完成可信原生配置               |
| RN 注册               | 提供唯一模块实现                               | 引用和注册一次，移除原复制实现                             |
| 恢复界面              | 保留已有恢复行为                               | 提供应用初始化、生命周期和必要业务定制                     |

配置只能通过原生入口注入，不能交给 JS、模块下载内容或远程配置替换。Android／iOS 接入说明分别见包内 [ANDROID.md](../../packages/foundation-native-boot/ANDROID.md) 和 [IOS.md](../../packages/foundation-native-boot/IOS.md)；Harmony 见 [HAR 接入说明](../../packages/foundation-native-boot/harmony/README.md)。

Android 显式连接 `foundation-native-storage` Gradle project；Storage 的 Android autolinking 配置为空，不要添加不存在的 ReactPackage。iOS 正常 CocoaPods 安装 `FoundationNativeBoot`，宿主保留可信 gate adapter。npm 包声明精确的 Storage／Security 依赖；外部薄壳应检查平台实际链接图，避免将未使用依赖的自动链接成本误认为 Boot 本身依赖。

iOS Swift 宿主通过 bridging header 引入 `<FoundationNativeBoot/FoundationBoot.h>`，配置可信检查后调用公开的 `beginHostBoot()`。`.0` 头文件导入 Swift 后返回值为可选字典，必须解包并明确检查恢复状态，再创建 RN delegate：

```swift
FoundationConfigureNativeBootPreflight { NativeHostPolicy.check() }
guard let state = FoundationBootLedger.beginHostBoot(),
  state["recoveryRequired"] as? Bool == false else {
  fatalError("Native boot unavailable")
}
```

`NativeHostPolicy` 是应用自身必须实现的可信原生策略，不是库提供的类，也不能替换为空闭包。已有应用使用原 candidate／Session 门禁；没有 Session 的全新测试薄壳也需拒绝已有 Session／candidate 数据及密钥脚印，不能把这种受限 fresh-only 策略用于已有用户数据迁移。该 Swift 接线已通过实际 Simulator SDK 窄类型检查和仓库外完整 React-Core／Xcode 编译，实际系统行为另验。

Harmony 使用官方静态 HAR 归档和明确的 OHPM 依赖／override。HAR 包含 ETS 和 C++ header，由消费方编译成 ABC／so；不能把物理安装 HAR 称为已预编译 ABC。宿主首次原生初始化保留原 Security error factory 与 HUKS Boot 密钥域。

## 公开方法与升级约束

三端原生模块完整保留 11 个方法：`getState`、`markHostReady`、`beginRelease`、`markRelease`、`beginReleaseScoped`、`cancelRelease`、`getPolicyCancellation`、`ackPolicyCancellation`、`prepareReleaseHealth`、`getReleaseHealth`、`ackReleaseHealth`。公开配置、方法签名和 Harmony re-export 闭包纳入 [原生 API 基线](api/native-boot.native-api.txt)。

升级须保留应用身份、签名、账本、系统密钥、水位和锁。旧记录迁移或故障恢复不能靠卸载、清空或新建历史通过。二进制身份变化时，原算法允许重置的宿主启动失败计数与必须保留的模块失败／健康／取消记录应分别检查。

## 当前验证与复跑

- [版本归档及原 28 包保持记录](../../artifacts/foundation-v2/native-boot-library/pack-preservation-r1.json)：新增原生源码 npm 包；不等于已由仓库外原生工程链接该 npm 归档。
- [两个仓库外 SDK 消费者](../../artifacts/foundation-v2/native-boot-library/sdk-consumers-r1.json)：实体安装、严格类型与既有 JS 行为；不替代原生构建或系统运行。
- [双端提取与原行为保留](../../artifacts/foundation-v2/native-boot-library/mobile/source-stage-verification-r1.json)：完整原方法体、可信配置、锁和原 gate 的分层验证。
- [双端主宿主实际构建](../../artifacts/foundation-v2/native-boot-library/mobile/build-r1/verification.json)及[主控归档复核](../../artifacts/foundation-v2/native-boot-library/mobile/primary-mobile-build-review-r2.json)：Android AAR／Debug／显式 internal Debug／unsigned Production；iOS Release／Production 双架构及模拟器签名。实际 DEX／Mach-O 实现和桥方法各一份，不替代双端 OS 升级验证。
- [仓库外 npm 原生消费者构建](../../artifacts/foundation-v2/native-boot-consumers/installed-r6/verification.json)及[主控实际产物复核](../../artifacts/foundation-v2/native-boot-consumers/root-r6-build-review-r4/verification.json)：唯一专用应用身份正常安装冻结 `.0`，Android AAR／Debug APK 与 iOS Release 完整编译通过；157 个实际已安装公开成员、DEX class_defs、Mach-O 类／11 桥导出和本地签名重新核对。前五次环境／新宿主／观察器错误保留；尚不代表系统运行或旧安装升级。
- [Harmony 主工程实际构建](../../artifacts/foundation-v2/native-boot-library/harmony/build-r1/verification.json)及[独立构建审查](../../artifacts/foundation-v2/native-boot-library/harmony/independent-harmony-build-r1.json)：官方 HAR、默认／Production HAP 与实际 ABC／ELF。
- [Harmony 外部消费者同安装升级](../../artifacts/foundation-v2/native-boot-library/harmony/external-r1/runtime-r1/verification.json)：两个专用测试身份，旧实现→固定 HAR、首次／冷启动和原持久记录。编译工具 API24，实际专用模拟器 API23；不泛化为完整系统版本矩阵或现有业务 App 升级。

纯源码／接线检查已进入默认交付 CI。`npm run delivery:boot-native-test` 在配置 JDK17 的环境运行真实 Kotlin／Foundation 配置端口；其原生 API 端口不等同 Android／iOS 设备验收。执行命令、环境和保留的失败记录随各报告保存。长期 registry 和独立 runner 按用户要求暂不部署。

独立审查发现通用 iOS bridge 头文件没有声明 11 个 RN 方法，初始 API 基线无法阻止方法签名漂移；候选阶段已将实际 `.mm` 纳入新基线，保留初红证据和旧候选快照。已有包的类似覆盖缺口另建统一 bridge 合同整改，不覆盖历史 API 文件或重写已封存归档。

Android／iOS 仓库外原生消费者的实际运行、同安装旧数据升级和主宿主完整恢复验收仍需补齐。完整签名模块准入、组合健康回退、Production 运行身份、正式签名／真机及独立团队接入均另列在[整改看板](remediation-status.md)。
