# 当前候选测试报告

更新：2026-11-03。本页只记录本轮有效证据。用户清理的旧 artifacts 不计作当前通过；历史 RC3、默认回归总数和阶段流水可用 `git show 3712698:docs/foundation-v2/testing-report.md` 查阅。

## 当前候选

R27 候选（源码 `26d7fee`）：43 个精确版本包、931 个发布成员逐字节匹配当前源码／产物；9 包新打包、34 包原样复用，原 R26 归档 SHA 不变。[包集合回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/sdk-r27-package-set-receipt.json)。仓库外消费、Android 六阶段和封存验证已通过；[可下载 R27 SDK](../../releases/foundation-sdk-20261102-candidate-r27/release.json)含完整资格快照。旧 R21 等归档保持旧范围。

| 能力／实际版本 | 已执行结果 | 证据 |
| --- | --- | --- |
| Android R24／NativeSession14 | A3/B4 真扫码、render、原生 current 健康、候选／launching 空、10文件 SHA 与 P256；active B 正常 cold→新 Boot／realm ready／idle、旧 namespace 清理；安装／keys／旧服务记录保持 | [最终运行回执](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r24/final-runtime-report.json)，SHA `5d3d994a…53fb240` |
| Android R24 GUI 重载 | **实际失败**：`Native capability unavailable: timeout`，Store 锁最长60.538秒／CPU46.526秒；终态固定后才正常 cold，未清数据或修改时限 | [首错与时序](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r24/device-public-host-r2/first-failure-native-timing.json) |
| Android R25／NativeSession15 | 新 APK／361 输入／原签名保留数据安装；A4实际扫码、render、10文件SHA／P256／current健康通过。**GUI重载实际失败**：timeout，tap后418.799秒观测，Store锁63.665秒／CPU48.601秒；B未执行 | [实际首错](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r25/device-public-host-r2/first-real-failure.json)；原deadline、data、计数保持 |
| Android R26／NativeSession16 | A5 实际扫码、10 文件 SHA／P256、render／原生健康通过；同 PID GUI tap→ready／idle 实际 497.077 秒，未提高原期限或用 cold 替代 | [最终运行回执](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r26/final-runtime-report.json)；固定时序发现两类清理各有两次 WAL，单次成功不证明历史 timeout 已修复或性能达标 |
| Android R27／NativeSession17 | A6 真相机扫码、10 文件 SHA／P256、render／原生健康通过；同 PID 唯一 GUI 重载自然 ready／idle，观测 401.116 秒，无 timeout／restart／采样或原期限调整；Debug／Network 各 changed1／WAL1，63 root 全返回，max Store32.845秒 | [GUI 终态](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r27/device-public-host-r1/gui-reload-terminal.json)、[Root 复核](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r27/device-public-host-r1/root-gui-review.json)；B 部分下载取消、fresh session 健康及安全冷恢复通过，新 Boot／realm、旧 namespace 移除、无自动重放；[六阶段总回执](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r27/final-acceptance.json)，SHA `5b6be884…f1489c4`。未授予性能 SLO |
| iOS R23 正常 OTA | 同二进制1.0.12双模块QA、G4正常OTA、原生健康ACK、后台唯一healthy与空outbox；Root独立20文件／5关键文件核验 | [正常OTA](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/sdk-r23-upgrade-build-r1/normal-ota-r1/runtime-r1/final-normal-ota-report.json) |
| iOS R23 故障／回滚 | 1.0.13真实React故障，native failed ACK/current12保留；真实API回滚G6，冷启动自然补报旧G5 failed并获得G6 healthy，失败计数保持 | [最终回执](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/sdk-r23-upgrade-build-r1/fault-rollback-preparation-r1/rollback12-r1/runtime-r1/final-rollback-report.json)、[Root端上复核](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/sdk-r23-upgrade-build-r1/fault-rollback-preparation-r1/rollback12-r1/runtime-r1/root-independent-device-review.json)、[Root只读后台](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/sdk-r23-upgrade-build-r1/fault-rollback-preparation-r1/rollback12-r1/runtime-r1/root-independent-backend-review.json) |

Debug 安全冷恢复意味着不复用旧 boot/realm、不自动重放旧组件，并按原合同清理命名空间；新 QR 显式重进必须单列，不能冒称自动恢复。Production OTA 的正常冷启动是另一能力。运行耗时未获性能 SLO 资格。

## 原生诊断与符号定位

| 平台／独立消费者 | 实际结果 | 范围与回执 |
| --- | --- | --- |
| Android API34 | Java原handler终止、watchdog卡顿、NDK SIGSEGV→OS ExitInfo、原build与APK容器完整BuildID映射、ACK／clear／重启；实际HTTP ingest和符号查询与LLVM一致到 `probe.c:6/12` | [采集回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/android-native-diagnostics-r1/report.json)；不是API24–29 native trace或OS ANR全覆盖 |
| iOS Simulator／PL1.12.0 | 真 EXC_BAD_ACCESS／SIGSEGV→重启白名单队列→ACK→再次cold空队列；同binary dSYM→dump_syms→HTTP／SQLite重启定位与atos一致到 `main.mm:40/137` | [最终链路](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/c32-ios-native-r1/real-pl-symbolication-r1/final-real-capture-to-http-symbolication-r1.json)、[Root OS容器复核](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/c32-ios-native-r1/root-independent-os-review.json)；MetricKit实际投递 `NOT_OBSERVED` |
| Harmony API23 | 真Crash、APP_FREEZE、A→B原构建归属、ACK／clear后再捕获；真实28帧HTTP ingest、同交付ELF/DWARF定位与LLVM一致到 `fault.cpp:9/12` | [总回执](../../artifacts/foundation-v2/revalidation-20261031T2345/c32-harmony-os-r7/acceptance.json)，SHA `7d6fd688…bfb9a5a`；原生HAP，未声称RN C++运行 |

三端实例各自保留默认关闭、可信宿主配置、原构建身份和容量／隐私边界。PL raw spool属于显式host-owned策略；SDK队列只保存白名单。Harmony实测修复0770私有App组和跨进程稳定watcher名称；错误观察工具导致的生命周期超时已单独保留。

## 组件与交付门禁

- 共同SDK与真实HTTP／SQLite重启／丢ACK集成：**38通过、0跳过**；[最终源码冻结](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/c32-common-product-r1/final-common-source-freeze.json)。
- Native symbol服务：原8项＋新13项均执行通过，含真实Mach-O／ELF与独立atos／LLVM；Root默认重跑19通过／2原生探针跳过另记，不写成21重新通过。[回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/native-symbols-backend-r1/report.json)。
- iOS原生模型128断言／共享32报告／32传输；Harmony23契约；Android真实SDK/RNAAR编译与11组断言、10个status互验；均不代替上表OS证据。
- R25 Android pure-envelope优化：原64＋新增3 Attach矩阵**67通过**；fresh key／AEAD／AAD／Current及动态检查不减、错误顺序／隔离／清零通过；主机纯转换比较不能外推设备加速。[回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/r24-reload-cause-review-r1/final-envelope-memo-report-r1.json)。
- NativeConsumer37 默认生成的 14 项坐标与当前 BOM 匹配，冻结 tar 实际 bin 验证通过；四类 profile/generate 51 通过／1 既有跳过。SDK-only CLI2 独立坐标另行实测，见下节。
- 43 包 API／BOM／公开边界检查通过；默认全库与原生专项的当前结果分别见下节，不混合跳过和已执行资格。
- 历史 C32 登记快照为 74 逻辑文件／79 执行实例；当轮注册／前提／发布检查 30 通过，iOS 入口实际通过，缺 protobuf／RN AAR 等明确 not-run。当前入口另见下节。[登记回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/c32-native-suite-registration-r1/final-registration-report-r1.json)。
- 隔离ops age原21项实际通过，非生产备份／Linux image资格。[回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/ops-age-fixture-runtime-r1/report.json)。

## 仓库外实际消费

R27 的 43 个冻结 tar 原样提供给两个独立消费者，未重新 pack：各自物理安装 43 包、Node 入口、严格声明与首方唯一身份通过；行为回归合计 **542 通过、0 失败／跳过**，Network 独立消费升降级通过，全部归档 SHA256／SHA512 前后不变。

同轮实际安装冻结 NativeConsumer37 tar，执行 bin 生成默认 Foundation，其 14 项首方坐标与 BOM／当前 manifest／冻结清单一致。SDK-only CLI2 也从实际 tar 执行，先验证原始默认依赖恰为 Core0／Network0／SDK0，再用这些冻结 tar 离线安装并运行生成入口，避免后续覆盖坐标掩盖默认生成错误。临时消费者均已删除；上述 SDK 验证不代替设备运行。[本轮消费回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/sdk-r27-frozen-consumer-check-r1/final-receipt.json)，SHA `0ce50cff…dfc69f`。

Native0实际安装后的38个发布文件保持逐字节不变；包外Android AAR、iOS正常Pods Core／Core+PL及公开API链接、Harmony HAR均通过。[三端消费回执](../../artifacts/foundation-v2/revalidation-20261031T2345/native-obs0-external-consumer-r1/acceptance.json)，SHA `0e40acaa…67a131e`。宿主须统一Java/Kotlin JVM17；Xcode27.2下对官方PL的默认iOS12 target使用宿主15.1 baseline。SDK、官方PL podspec均未修改；未把此次轻编译计为RN设备运行。

## 当前清理修复与回归

R27 为 NativeHTTP5／NativeNetwork6／NativeSession17／Session20／NativeDebug22／ReleaseRuntime21／NativeDeepLink15／NativeConsumer37／SDK-only CLI2。源码与版本闭包已提交 `26d7fee`。Android Debug clear+finish 与 Network finish 交给已有 cleanup confirmation 一次发布，保留真实物理清理、fresh full-head CAS、原 reducer 容量检查、原期限及提交后读回；不新增持久 kind／格式或授权缓存。

- Debug 实际生产清理体／原 reducer／Scope：4 项测试通过，含 26 个清理场景。[回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/android-debug-single-publication-r1/final-receipt.json)。
- HTTP 实际完整 Module 与真实 OkHttp JVM：23 项通过；Network 实际 owner 与原 finish 差分：28 个场景通过。[回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/android-network-single-publication-r2/acceptance.json)。Session 发布／Android fsync 是显式测试端口，不授予 OS／真实 WAL 或性能资格。主控复验首次遗漏 JAVA_HOME 报 Java 不可用，使用实际 JDK17 后 24 项全部通过，未改产品或跳过测试。
- SDK-only CLI 使用打包的三项精确 peer 坐标，独立 CLI 版本、缺失／范围坐标与无目录残留等 10 项通过。43 包 build／公开包／BOM 检查通过。
- 原生测试统一入口补齐 HTTP 两文件，84 个逻辑文件／89 个执行实例；无前提明确 not-run，默认关闭项不算已通过。
- 默认最终回归实际 exit0：**2546 条 testcase 记录／0 失败／152 显式跳过**，Python 三文件通过；[本轮汇总](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/r27-portable-regression-r2/acceptance.json)。首轮 30 个失败的原始 JUnit 保留，未覆盖或计为通过。

Node-only CI 仅授予 portable／静态边界／受控 fixture 资格。需要真实 Production BuildConfig、Pods、Harmony CMake／Metro 或 JDK／ktfmt／Clang 的断言完整保留，通过显式 native gate 与前提登记执行；缺输入显示 not-run。受工具访问沙箱限制、无生成输入的隔离源码树实际 40 项：18 通过／22 显式跳过。8 个原生输入／语言入口另外执行通过；原生语言 18 项完整回归及最后 AAD 反例专项通过，其他 5 入口共 22 项通过。[分层回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/portable-native-input-boundary-r1/final-receipt.json)、[保留校验回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/r27-portable-regression-r1/preservation-final-receipt.json)。这不是已部署 runner 或 Linux 全库验证；可执行命令及真实准备条件见 [CONTRIBUTING](../../CONTRIBUTING.md)。

原 R25 GUI timeout 与诊断证据保留，R26 只是一轮未采样实际成功。R27 已用冻结新包保留数据正常升级，A6 真扫码及唯一 GUI 重载通过；本轮 B 部分下载取消、同产物 fresh session 健康及安全冷恢复也已通过；原 9 条数据库记录逐行不变，仅新增 3 个合法调试会话。不能从 JVM 专项或单轮设备观测推导普遍性能达标。

## 复现入口

使用持久Node24及已锁依赖，先检查当前发布契约：

```sh
tools/with-node24.sh npm run -s delivery:check
tools/with-node24.sh npm run -s delivery:native -- --list
```

单项原生诊断入口（Node默认回归中的iOS／Android gate不会自动开启）：

```sh
FOUNDATION_IOS_DIAGNOSTICS_TESTS=1 tools/with-node24.sh node --test packages/foundation-native-observability/ios/tests/diagnostics-contracts.test.mjs
FOUNDATION_ANDROID_DIAGNOSTICS_TESTS=1 tools/with-node24.sh node --test packages/foundation-native-observability/android/tests/diagnostics.test.mjs
tools/with-node24.sh node --test packages/foundation-native-observability/harmony/src/test/diagnostics.test.mjs
```

`delivery:native --platform ios|android|harmony`执行对应已登记host专项，先做只读前提探测；缺工具／输入=`not-run`，全skip不算通过。`--list`不构建／不连接设备。实际设备、独立包消费者、符号导出使用能力包README及各最终回执中的命令；不会因统一runner存在而宣称持续CI已部署。

## 完成交付与外部资格

R27 六阶段、默认最终回归、所选原生专项和 SDK 完整封存已完成。43 个 tar 加 5 个元数据文件共 48 个普通文件；外层归档 SHA256 `9b4b790f6dd7a023ae98466e9283d055ff7e68139f259b00350aa30e51ace932`，9,924,237 字节，完整性逐字节复核通过。Native0三端包外消费已通过，具体范围见上表。长期私有包源／远端runner按用户要求暂不部署；真实业务账号／HTTPS／正式签名、商店与物理设备验证单列。当前受控fixture不授予全部生产兼容或时延资格。

## 留存门禁

当前批次已从活动排除项移除并纳入容量检查。审查后完成591项相同SHA／长度／权限／owner的归档硬链合并，1021个归档路径和字节全部保持，唯一归档inode由642降至243；该根目录内归档inode的块占用合计由3,860,869,120降至3,773,616,128字节。此为根目录统计，不宣称全文件系统释放相同空间。最终check通过、可继续去重项为0，留存工具8项测试通过。[操作回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/final-retention-r27/apply.json)。

iOS固定DerivedData只读核对中，可重建ModuleCache／regular `.o`候选均为0，未删除也未宣称释放空间；396份response、186份LinkFileList、48份SwiftFileList、612份header maps及Products等保持。[空计划](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/ios-derived-cache-retention-r1/plan.json)。
