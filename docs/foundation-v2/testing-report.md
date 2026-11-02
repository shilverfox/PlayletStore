# 当前候选测试报告

更新：2026-11-02。用户已清理旧 artifacts；下方 RC3 和维护回归属于历史范围，原日志链接可能不可用，不能算作当前候选复验。

## 当前新批次验证

最新本机集合为R23，源码`4bc49b6`：42份npm tar／886成员，6新包314成员、36包原字节复用572成员，66条精确依赖边核对；175原生API文件与237 TS源／产物字节保持。[集合回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/sdk-r23-package-set-receipt.json)。R23 iOS外仓独立双模块QA已通过，正常G4 OTA与旧G3丢回包去重恢复也已通过；真实故障与回滚已通过，可下载归档仍为R21。[可下载外层候选](../../releases/foundation-sdk-20261102-candidate-r21/release.json)为9,856,501字节，SHA `a800d346…dc4830`；封存后重新验证47个外层文件及886个内层发布成员，资格快照明确包含已知失败，不是整体通过版。当前系统结果分别属于下表的实际 SDK／应用范围，不能按最新包集合重贴标签。

iOS同一R23二进制已完成1.0.13条件模块真实渲染故障→发布API回滚G6→1.0.12双模块健康。G5失败上报因本轮取消信号持久留队，在回滚冷启动自然补报，后端G5 failed／G6 healthy各唯一记录，最终outbox空；13 count1与历史失败计数保持。不是同轮即时后台ACK或自动UI回退声明。[最终回执](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/sdk-r23-upgrade-build-r1/fault-rollback-preparation-r1/rollback12-r1/runtime-r1/final-rollback-report.json)、[Root端上20文件／5关键文件／Boot与指针复核](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/sdk-r23-upgrade-build-r1/fault-rollback-preparation-r1/rollback12-r1/runtime-r1/root-independent-device-review.json)、[Root只读后端复核](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/sdk-r23-upgrade-build-r1/fault-rollback-preparation-r1/rollback12-r1/runtime-r1/root-independent-backend-review.json)。

R23 `21c1f35`仅将iOS严格parser的字符串写入改为256个UTF-16单元局部缓冲；固定老parser差分142,523输入，含98共享payload向量，精确比较值及异常name／reason（nil与空串区分）；完整codec及iOS SDK编译、原迁移／inner-WAL2项和runner26项均实际通过、0跳过。[回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/ios-parser-string-product-r23/report.json)。该方法以外字节SHA保持；macOS短host比较中位CPU20.21→7.80毫秒，不授予系统时延或OTA健康。旧persistence缺失的Release端口另以显式拒绝补齐，原行为断言保持。聚焦元数据原43通过／1HAR跳过；找到本机锁定HAR后[仅补跑原跳过项](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/r23-har-skip-followup-r1/report.json)1通过／0跳过，未重复其余43项。

R21 `42970ee` 仅将 canonical 改为共享局部 StringBuilder，数值／授权／协议不变；实际编码差分及原3项 typed／加密回归通过，见[冻结](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/attach-canonical-builder-product-r21/source-freeze.json)。测试 Kotlin 夹具再做纯空白整理，[PSI／非空白字符与幂等证明](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/attach-canonical-builder-product-r21/source-freeze-formatted-tests.json)关联原执行结果，不伪称重新执行。另有[7项 WAL 故障／旧记录回放及唯一原生库编译](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/canonical-builder-product-r21/h-validation.json)通过、0跳过；237 TS 源／dist 及原 compiled28 仅原字节沿用。公开 fixture 混合 CPU 约改善17%不证明系统超时已消除，整数快路径未采用；后续两端重型运行串行验证。

R20 Android 字符串校验／转义使用同一遍历，保留原异常类型和输入长度；[实际 ART 纯数据比较](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/attach-utf16-quote-proposal-r1/art-r1/report.json)中 4,837 个字符串、256 个嵌套值及两个大输入输出完全一致，2,565 个非法输入异常一致。Debug 清理继续使用原 reducer 和既有 WAL，由 confirmation 同时提交完成 head＋proof；[组件、六个 WAL 故障切点、旧 split WAL 回放及唯一组合库编译](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/debug-cleanup-finish-confirm-r20/source-freeze.json)通过。237 个 TS 源／产物字节未变，未重新编译或重算既有 compiled28。上述结果不替代新 APK 的实际重载、取消与恢复验证。

R19 ReleaseRuntime `.13` 严格编译 8 个源码，仅 `host-controller.js` 变化，全部声明及 142 个其他 dist 保持；[strict 回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/release-lifecycle-r19/strict-compile.json)。实际 compiled Controller **28 项通过、0 失败、0 跳过**，[回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/release-lifecycle-r19/compiled-regression.json)。修复只把 JS permit／健康 clock 放到完整 prepare、真实 native begin 成功及 fresh policy 后，dispose 等实际 latebegin／outcome 等结算后最后 close 共享 NativeIO。**NativeBoot 独立原生 15 秒截止未延长或重置，仍可能更严格。** 不与此前组件数相加，也不把这些测试当作正常 OTA 系统通过。

<!-- prettier-ignore -->
| 当前范围 | 实际结果 | 限制／下一步 |
| --- | --- | --- |
| Android R21 A Debug | 实际ScannerActivity预览帧解码为本次签发链接；会话GET200、11次完整下载、P256签名及10文件全SHA核对，实际render且native指针generation3/current正确、candidate及launching为null、failure0。[回执](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r21/device-public-host-r2/scan-active-a-result.json)，SHA `7faa7f91…9e8cd`；[关联固定归档的声明](../../releases/foundation-sdk-20261102-candidate-r21/android-a-debug-attestation.json) | 只证明该A Debug路径；此前相机海报同名缓存读到旧链接404单列保留。无GUI重载／B／OTA／时延资格；后续进程已停止，恢复须重新观察 |
| Android R20 A Debug | 实际公开 SDK QR→唯一正确会话／11次完整下载→验签／完整 inventory→render→native 持久模块指针健康通过。A artifact `234678…a750e`、generation3；10 inventory 全 SHA 匹配，current 正确，launching／candidate 为 null，模块 failure0。[通过回执](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r20/device-public-host-r1/scan-active-a-result.json)，SHA `9a93aa96…58b46`；[active 截图](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r20/device-public-host-r1/active-a.png) | 仅该 A Debug 路径，不是 Production OTA 或 NativeBoot release health ACK；相机预览帧未捕获，扫码依据真实 GUI→唯一 SID 请求／下载链，不补造像素证明；恢复约500秒，无性能 SLO／真机扩展 |
| Android R21退出／重载 | 新A2再通过后，实际GUI EXIT→closed→RN reload→ready／idle，同PID2207，Boot／realm轮换，hostPending／recovery false；[回执](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r21/device-public-host-r4/post-a-reload-host-result.json)，SHA `3f5998da…5ad49`。Root独立读取31文件逐SHA匹配，关闭会话installed／pointer均0；[独立复核](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r21/device-public-host-r4/root-post-reload-review.json) | 原安装保留；重载约191秒，不授予SLO。B1真实取消已通过；B2完整下载后execute/scope-timeout且自动重载超时，待修复复验；旧R20重载timeout不改标 |
| Android R21 B | B1 partial 32KB→公开EXIT→622ms peer-input-eof、流关闭／UI closed／原生清理通过；B2全inventory下载后实际scope-timeout | [B1回执](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r21/device-public-host-r5/b1-cancel-result.json)、[B2失败](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r21/device-public-host-r5/b2-failure-result.json)与自然重载失败保留；后续诊断cold ready不替代B2成功 |
| C32共同实现／符号服务 | SDK与共同transport真实HTTP／SQLite重启／丢ACK重试最终38项通过；符号服务原21项全部通过，真实Mach-O／ELF定位与独立工具一致 | [共同实现回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/c32-common-product-r1/final-common-source-freeze.json)；Root默认复跑19通过／2原生探针跳过，不将其写成21重新通过。三端原生采集和新SDK封装尚未完成 |
| iOS R17 正常 OTA | 重复安装 no-op 实际证明 20 文件＋2 元数据的 SHA／mtime／inode 不变；[实际终态](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r2-build/normal-ota-good-r1/failed-execution-terminal.json) | 随后 execution failed、native pending generation2；无正常 OTA 健康。no-op 通过不抹去执行失败 |
| iOS R23独立QA／G4 | 1.0.12两个组件真实显示、20端上文件全SHA及两signed envelope exact；NativeBoot gen28 healthy／acknowledged，firstFailure／pending均null，5critical原始SHA保持；[报告](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/sdk-r23-upgrade-build-r1/runtime-qa-r1/final-good-qa-report.json) SHA `7595d28e…adf67`及[Root独立读取／截图](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/sdk-r23-upgrade-build-r1/runtime-qa-r1/root-native-health-and-files-review.json) | 260.532秒自然终态，不授予SLO。真实API发布／CAS后的G4正常OTA也通过：两组件、native健康ACK、backend accepted且唯一healthy row、local currentG4／候选及launch空／outbox空；[最终报告](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/sdk-r23-upgrade-build-r1/normal-ota-r1/runtime-r1/final-normal-ota-report.json)及[Root只读复核](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/sdk-r23-upgrade-build-r1/normal-ota-r1/root-final-device-review.json)。旧G3真实duplicate重试亦清空outbox，真实故障与控制面回滚也已通过 |
| iOS R19 恢复／新 QA | G2 失败事实已 native ACK，真实服务端 accepted／duplicate=false 后持久 outbox 清空；A/B1.0.7 独立 QA 两组件实际显示，NativeBoot healthy／acknowledged，原5文件及 G2 count1 保持。[失败上报恢复](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/control-observation-r1/runtime-recovery-r2/failed-outbox-recovery-receipt.json)、[独立 QA](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/control-observation-r1/runtime-qa-r1/final-good-qa-report.json)及[Root 具体产物核验](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/control-observation-r1/runtime-qa-r1/root-review-good-qa.json) | gate／publish／channel G3 之后，正常 OTA 实际 blocked、native failed count1 后自然 ACK；旧 G2 count1 保持。453.54秒观察已终态，不能把500秒高CPU误认成始终未 native begin。第一错误仍待有界持久观测，正常 OTA 未通过 |
| Harmony controlled Image | 既有 owned API23、Boot／Session2／HUKS；首次／冷启通过 8 barrier、16 张系统截图。[回执](../../artifacts/foundation-v2/revalidation-20261031T2345/harmony-controlled-image-system-r1/final-report.json) | Source2／协议2、fixture 账号、unsigned HAP；不是本批系统重跑，不授予 Source3、生产认证、真机或内核 FD 排空资格 |

[A 退出重载失败回执](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r18/device-public-host-r1/post-a-reload-host-result.json)记录 native lock root 实际 100.336／67.246 秒，超过首次 restore 单调用 60 秒预算；原调用后来返回，不推断写入未提交，也不能认定具体 complete／admit 域。[iOS 原始诊断](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/bootstrap-diagnostic-r3/runtime-reproduction-r1/diagnostic-terminal.json)已定位 phase21 的原 NetworkError timeout；只将 App 配置 provider 显式设为15秒，通用 NativeNetwork 5秒、Config 整体10秒及 JS／NativeBoot 各15秒均未改。新增有限控制面观测 App 的[独立构建核对](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/control-observation-r1/root-independent-build-review.json)包含实际370输入 SHA／大小、归档 SHA 及 codesign strict deep；它只属于构建，不授予运行健康。

R20 APK 仅一次 assembleDebug（8秒），Root 独立复核361个实际输入；正常 install-r 前后31文件／178,032字节及UID10144、20项密钥事实／水位保持，见[升级边界](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r20/device-public-host-r1/install-preservation.json)及[密钥核对](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r20/device-public-host-r1/keystore-preservation.json)。iOS G3 的[真实失败现场](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/control-observation-r1/normal-ota-good-r1/runtime-r1/late-terminal-r2.json)保留；现有有限 console warn 未在日志取到，不能猜测某一 source 候选就是已证根因。

既有[独立 iOS 双模块 QA](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r1-build/boot-attach-r3/runtime-qa-r1/actual-good-qa-report.json)曾实际渲染并获 Native QA healthy ACK，只保留其独立范围。R17 修复的[compiled84](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/debug-repair-r17/compiled-regression.json)及后续 byte-carry、R18 NativeSession 入口组件与库编译均按各自证据范围，不冒称本轮重跑或整平台通过。

历史失败只保留原身份索引：[R15 执行／重载](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r14/device-public-host-r1/scan-execution-result-r1.json)、[R13 扫码／重载](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r12/device-public-host-r1/scan-execution-result-r1.json)、[R12 HTTP1.1 后运行失败](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r11/device-public-host-r1/scan-natural-http11-result.json)。[R14 ART quote 比较](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r13/device-public-host-r1/quote-art-r1/report.json)显示小串／混合／大串 CPU 回归45.1%／15.1%／15.5%，APK 从未安装，`36821d3` 已撤回分支；这不是 SLO 证明。旧失败不扩大或改标为当前成功。

[缓存清理](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/ios-derived-cleanup-r1/apply-receipt.json)约 1.88 GiB、保留关键输入校验及[DeepLink 长行103→0](native-host-retirement.md)事实不变。完整登录态、B 取消／恢复、多模块切换、正常 OTA／回退／outbox、旧数据迁移及正式分发仍待验，见[整改状态](remediation-status.md)；远端部署依用户要求暂缓。

R22 可选控制面预算的实际 compiled **3 pass／0 fail／0 skipped**，[回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/release-control-timeout-r22/compiled-regression.json)；其他dist及Controller28用例仅原字节继承，未重跑。iOS1.0.10独立QA实际失败（NativeBoot failed／acknowledged），[回执](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/control-operation-budget-r1/runtime-qa-r1/final-qa-failure-report.json)；没有提交gate或publish。下一消费者显式控制面15秒、Config整体45秒仅属App配置，JS／NativeBoot原15秒不变。外仓R22依赖及Pod正常重试成功，实际Release构建经Root[372输入／3脚本／签名核验](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/sdk-r22-upgrade-build-r1/root-independent-build-review.json)。保留161文件正常安装后，1.0.11独立QA实际420.515秒终态失败：20文件完整下载、phase8 `ModulePolicyError`、NativeBoot gen27 failed／acknowledged；[回执](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/sdk-r22-upgrade-build-r1/runtime-qa-r1/final-qa-failure-report.json)。未提交gate／publish；结束后185文件逐SHA保持。

## RC3 历史源码与冻结测试归档

2026-10-27：当前源码登记的生成器为 `@foundation/native-consumer@0.1.0-next.10`，仅修订验证文档路径，模板及运行行为不变。下方 RC3 归档与原生验收仍对应 `.9`，未重新打包或追写历史结论。

41 个归档的冻结清单为 [RC3 packages.json](../../artifacts/foundation-v2/testing-20261025-root/release-candidate-r3/packages.json)，SHA256 `e593d4a2935ed78ff380d8435b15a7958c60e3f37851147d70128ccf6f28e5a7`。

关键坐标：`@foundation/native-consumer@0.1.0-next.9`、`@foundation/native-session@0.1.0-next.1`、`@foundation/session@0.1.0-next.2`。其余精确版本见清单。验收时最终 644 个发布成员逐字节匹配当时公开文件，41 个归档 integrity 正确。RC3 仅 CLI 归档改变，其余 40 档与 RC2 完整字节相同；[核验记录](../../artifacts/foundation-v2/testing-20261025-root/rc3-archive-source-postcheck-r1.json)。旧 implementation、RC1／RC2 和历史封存不覆盖、不替换。

交付下载：[测试后 SDK](../../artifacts/sdk-distribution/foundation-sdk-20261025-tested-r3.tgz)，9,220,774 字节，SHA256 `3b78c40ddc24991d6a018c188b21c097261f5583445ed099912b444ec9d5dd65`。内含 41 个原样归档、可移植路径清单及测试摘要，不含临时工程或依赖树。完整证据入口为[主控汇总](../../artifacts/foundation-v2/testing-20261025-root/verification.json)、[移动双端汇总](../../artifacts/foundation-v2/testing-20261025-mobile/verification-final-r1.json)和[Harmony 汇总](../../artifacts/foundation-v2/testing-20261025-harmony/verification.json)。

CLI `.9` 修复 Android 系统实际发现的目录别名误拒，并通过 14 项实际 Kotlin／POSIX 文件、锁和反例回归。[生成输出对比](../../artifacts/foundation-v2/testing-20261025-consumers/cli9-module-storage/platform-preservation.json)核验 59 个文件，仅 Android ModuleStorage adapter 改变；iOS／Harmony 平台文件保持逐字节相同，因此相应 CLI `.8` 系统运行证据仍按原范围保留，不伪称重跑了 `.9` 系统验证。

## 已执行结果

| 范围                      | 结果                                                                         | 证据与实际边界                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 统一本地／CI 回归         | 1209 项通过，0 失败，0 跳过                                                  | [JUnit](../../artifacts/foundation-v2/testing-20261025-root/central-native-final-r3.junit.xml)；140 个测试文件，启用 AppStore、Session、Boot、fresh-policy 和 ModuleStorage 原生端口，提供真实 HTTP HAR。测试包含编译端口和模型，不等于全部系统调用均在设备运行。                                                                                                                       |
| Android／iOS 原生故障回归 | 38 个文件、579 项通过，0 失败、0 跳过                                        | [报告](../../artifacts/foundation-v2/testing-20261025-mobile/native-ports-verification-final-r1.json)；真实 Kotlin／Objective-C++ 算法及文件、锁、WAL、旧记录、恢复行为。RN、KeyStore／Keychain 等系统依赖使用明确测试端口。                                                                                                                                                            |
| Session／Boot 原生专项    | 33 项通过，0 失败、0 跳过                                                    | 同一原生报告；包含实际完整 Android owner、桥、Store、Boot、HTTP 和清理组合。与上组及统一回归有重叠，不能相加。                                                                                                                                                                                                                                                                          |
| Harmony 故障与能力回归    | 去重后 38 个文件、520 项通过，0 失败、0 跳过；独立 inventory 守卫 15 项通过  | [报告](../../artifacts/foundation-v2/testing-20261025-harmony/node-verification-r4.json)；排除 14 个薄 wrapper 的重复执行，Node 文件／加密和 HUKS／Boot／RN 端口。此前带 wrapper 的 781 次执行不作为独立用例数。                                                                                                                                                                        |
| 最终 RC3 仓库外 SDK       | 191 项 Node 行为、22 项 UI，通过且无跳过；68 项严格声明、25 个运行时入口通过 | [完整报告](../../artifacts/foundation-v2/testing-20261025-consumers/installed-final-r3/verification.json)；普通 npm 安装 41 个物理归档、无源码链接、同锁 `npm ci`、安装后的 CLI `.9` 双身份生成。UI 的 RN 控件为测试端口。                                                                                                                                                              |
| 最终 RC3 基础消费者       | 两个独立身份通过                                                             | [报告](../../artifacts/foundation-v2/testing-20261025-root/installed-sdk-consumers-rc3-r1.json)；严格类型、Boot／Session 协调、唯一依赖身份、版本升级／降级检查。版本升级例为 Network 独立消费者，不推断任意混合版本兼容。                                                                                                                                                              |
| Image／升级 UI            | Image 12 项、升级引导 4 项，通过且无跳过                                     | [Image](../../artifacts/foundation-v2/testing-20261025-root/image-consumer-rc2-r1.json)、[升级引导](../../artifacts/foundation-v2/testing-20261025-root/upgrade-guide-rc2-r1.json)；这些 SDK 在 RC2／RC3 归档字节相同，保留 RC2 实际执行。物理 npm 包、真实 React renderer、严格声明；RN 控件和原生桥为测试端口。                                                                       |
| 发布白名单与公开契约      | 41 包通过，644 成员无漂移                                                    | [成员核验](../../artifacts/foundation-v2/testing-20261025-root/rc3-archive-source-postcheck-r1.json)；生成的 `harmony/BuildProfile.ets` 不发布，守卫拒绝显式错误登记。                                                                                                                                                                                                                  |
| iOS 主工程 Production     | arm64 Simulator 实际编译通过                                                 | [构建日志](../../artifacts/foundation-v2/testing-20261025-root/ios-production-final-r1.log)；正常 Pod 安装匹配 NativeSession `.1`，未做正式设备签名。                                                                                                                                                                                                                                   |
| Android 独立薄壳          | CLI `.9` 正常安装／实际生成、APK 构建、首次完整运行／冷启动通过              | [CLI 升级构建](../../artifacts/foundation-v2/testing-20261025-mobile/cli9-installed-r1/verification.json)、[系统运行](../../artifacts/foundation-v2/testing-20261025-mobile/android-runtime-r10/runtime-report.json)；API34 专用模拟器、真实 RN／Hermes／AndroidKeyStore。保留生成器 canonical Gradle 接线，测试宿主另加 Image provider、受限 Debug 桥和 JS 探针；未复制 Session 实现。 |
| iOS 独立薄壳              | 原生 Release 构建、首次完整运行／冷启动通过                                  | [原生构建](../../artifacts/foundation-v2/testing-20261025-mobile/ios-installed-r1/verification.json)、[系统运行](../../artifacts/foundation-v2/testing-20261025-mobile/ios-runtime-r1/runtime-report.json)；iOS 26.5 专用模拟器、真实 RN／Hermes／Keychain。测试宿主增加 Image／Debug 接线和探针，使用本地测试签名；运行包只更新 JS，原生 `__text`、Info 和 Keychain 组保持。           |
| Harmony 独立薄壳          | CLI `.8` 原样生成 HAP 编译通过；专用探针首次／冷启动通过                     | [原样生成准备](../../artifacts/foundation-v2/testing-20261025-harmony/external-cli8-r2/prepare-verification.json)、[系统运行](../../artifacts/foundation-v2/testing-20261025-harmony/runtime-r2/verification.json)；API23 模拟器、真实 RN 调用及 HUKS。OS 探针另增加 Image／Debug 原生注册、测试 host 组合和认证 fixture，不代表原样生成器包含这些额外接线。原样 HAP 单独留编译证据。   |
| Harmony 主工程            | default／Production HAP 实际编译通过                                         | [报告](../../artifacts/foundation-v2/testing-20261025-harmony/main-build-r1/verification.json)；single／base／a／b／release3 已重建，正式 JS 图解析公开 Session，内部宿主开关始终为 false。属于主工程构建，不混作独立 npm 薄壳运行证据。                                                                                                                                                |

Harmony 系统运行覆盖 Session 四个桥方法、持久回执重放、冷启凭据恢复、错误围栏和 JS Authorization 拒绝、network／query／images／debug／storage 五域清理、Debug 身份接口及 Production 调试入口拒绝。同一个 HAP、同一 installation，进程从 3000 变为 3263，bootId／realmId 轮换。A／B 测试 App 数据保留，模拟器正常关闭。认证凭据是测试 fixture；未将该结果扩展为生产认证、外部网络传输或私有图片解码验收。

iOS 的 PID 为 9621／9696，installation 和数据容器保持，Boot／realm 轮换，revision 从 7 到 14。实际执行四个 Session 桥方法、切换、合成认证、回执查询和退出，以及 Image 身份持久清理、Debug 空记录 prepare／begin／complete。每轮最终是匿名态，故不把它描述成跨进程认证凭据恢复；network／query／storage 未创建资源，五域 ACK 只证明协议持久化，不能冒充这些域的 IO 删除。专用模拟器正常关闭，数据与 Keychain 保留。

Android 的 PID 为 2000／2214，installation 为同一个 `b905c072-...`，与修复前实际 attach 的安装身份也相同，revision 为 10／17。与 iOS 同样完成 Session 四方法和合成认证／退出、Image、空 Debug 清理；每轮最终匿名态，五域 ACK 不扩展为未创建资源的 IO 删除。目录别名误拒已在实际 Android 上消除。首个 PackageManager 查询为空，额外安装前 raw SHA／UID 分支未执行，故不据此宣称安装边界原始密文比对或历史生产迁移通过。专用 AVD 正常关闭，未卸载、清数据或改旧 App。

## 测试发现与修复

1. **Harmony Session 锁异常路径**：系统文件锁争用错误 `13900010` 未纳入重试，unlock／首次时钟异常可能漏关描述符。NativeSession `.1` 补齐重试和关闭路径，保持原错误优先级、持久化格式、密钥身份与水位；旧 `.0` 的实际失败和新实现 19 项专项结果均保留。
2. **Harmony 生成器类型适配**：HTTP 身份与 Session 身份为不同 ArkTS 类型。CLI `.7` 使用显式字段验证和类型化对象适配，不以断言或空实现绕过原生检查。
3. **Harmony HTTP 公开头文件路径**：真实 HAR 将头文件发布在 `include/`，CLI `.7` 仍指向源码路径。CLI `.8` 修正；原样薄壳重新通过实际 C++／HAP 编译。
4. **原生发布边界**：移除 NativeSession 白名单中的编译生成 `BuildProfile.ets`；新增发布守卫和反例，防止本地编译信息进入 npm 源包。
5. **失效测试接线**：旧 Session 源文件位置、错误类实例身份、原生包数量和 iOS 配置顺序已按公开包边界修正。保留故障断言和历史红项，没有通过删除负例、模拟成功或修改 Android／iOS 产品算法消除失败。
6. **UI 字体发布验证**：测试改为核对实际诊断字体构建阶段，并增加断连、重复、缺许可证和 Production 泄漏反例。未将内部展示资源放进公开 UI 包。
7. **Android 生成器路径别名**：实际 `Context.filesDir=/data/user/0/.../files`，Java canonical 为 `/data/data/.../files`。CLI `.8` 的原始路径相等检查误拒。`.9` 只规范化 OS 可信 base，再对 foundation 子目录保留严格路径、lstat、owner、具名 inode 和描述符检查；实际旧模板红、新模板 14 项正反例、原样生成和安装后的 bin 均留证，见[修复报告](../../artifacts/foundation-v2/testing-20261025-consumers/cli9-module-storage/verification.json)。不宣称抵御任意同 UID 的原子 TOCTOU 攻击。

## 复现入口

原生专项手动入口（不加入默认回归或定时 CI）：

```sh
tools/with-node24.sh npm run -s delivery:native -- --list
tools/with-node24.sh npm run -s delivery:native -- --platform ios
tools/with-node24.sh npm run -s delivery:native -- --platform android --report artifacts/native-suites/manual-android/report.json
```

提交的 [native-suites.json](../../tools/delivery/native-suites.json) 登记 72 个逻辑文件；5 个双平台文件分开选择测试名称或 gate 值，共 77 个执行实例。两个平台无关 host 专项只执行一次；`--platform harmony` 仅选择这两个公共专项，不代表 Harmony 原生覆盖。每项先做只读工具链/输入探测；缺少 JDK、Kotlin 缓存、SDK、冻结输入或可安全写入的前提时记录 `not-run`，不算通过。`all-skipped` 单独列出；非零退出、超时或无有效测试汇总算失败。默认报告写到独立的 `artifacts/native-suites/<时间戳及随机标识>/report.json`，指定报告已存在则拒绝执行。继承的专项 gate、未声明的证据输出覆盖和可选设备 serial 会清除，防止误写旧证据或连接设备。

清单中的 `derivedInputs` 声明 `kotlin-deps` / `android-types`：从现有 JDK 17、固定版本 Gradle jar 缓存和 SDK 36 现场计算 SHA256，在本次报告目录生成不覆盖的 JSON；`workDirectories` 声明的证据目录必须新建。用户显式提供的依赖 JSON 和工作目录变量优先，工作目录已存在则拒绝复用；缺少任一输入时记为 `not-run`，不生成残缺清单。`--list` 只探测，不生成派生输入或工作目录。

此入口只运行 host harness，不安装工具链、不运行 App 构建、不连接设备。iOS gate TU 复用响应文件指定的 `artifacts/ios-derived/ModuleCache.noindex`，目标文件写入测试临时目录，不另建主工程缓存。默认前提探测的`ops-age-backup`仍要求显式`OPS_AGE_TEST_ROOT`；本轮已准备经官方digest核验的独立Darwin age及全新私有fixture环境，原21项实际全部通过、0跳过，[回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/ops-age-fixture-runtime-r1/report.json)。范围为隔离五服务SQLite／合成数据，原after已关闭fixture服务；不是Linux pinned image或生产备份资格。未提供该私有环境的runner仍如实记not-run，工具存在不等于通过。

负责人、资源与执行频率仍属于清单决策 3，尚未确定；一键入口不意味着这些专项已经持续调度或通过。

第二批默认清单：**Node 2083项，包含83项原生/依赖opt-in；Python 3文件、13项用例**。连续三轮 Node 均为 **2000 pass / 83 skipped / 0 fail**，Python 均为 **13 pass / 0 skipped / 0 fail**；三个fixture修复文件54项全部通过。以下1226项记录仅为首批维护基线，不代表第二批结果。

| 第二批直接命令轮次 | Node tests/pass/skipped/fail | Python tests/pass/skipped/fail |  总时长 |
| ------------------ | ---------------------------- | ------------------------------ | ------: |
| 1                  | 2083 / 2000 / 83 / 0         | 13 / 13 / 0 / 0                | 81.380s |
| 2                  | 2083 / 2000 / 83 / 0         | 13 / 13 / 0 / 0                | 64.087s |
| 3                  | 2083 / 2000 / 83 / 0         | 13 / 13 / 0 / 0                | 64.295s |

结果见 [汇总](../../artifacts/codex-batch2/final-default-summary.json)；Node增加857项＝57文件796项＋修复54项＋runner单测7项。新增文件自带37项条件跳过，故83＝46＋37。原15–70秒为增量估算，本批成功全程64.087–81.380秒；没有同条件改动前成功计时，不把绝对时长当增量或声称精确性能改善。

Python默认使用 `python3`，可通过 `FOUNDATION_TEST_PYTHON` 指定解释器。`test-patterns.json` 的 `pythonPatterns` 与Node清单分别校验；两段任一非零退出使总任务失败，Python输出文件级pass/fail及原始unittest用例数。

`delivery:test:ci` 默认生成 Node `artifacts/foundation-v2/delivery.junit.xml` 与 Python `artifacts/foundation-v2/delivery.junit.python.xml`；Python按文件生成3条case，13个unittest的明细摘要写入system-out。设置 `FOUNDATION_TEST_JUNIT=artifacts/codex-batch2/delivery.junit.xml` 可将本批两份报告写入新目录，避免覆盖历史记录。Jenkins同时采集两份报告，要求Node24与Python3.9+。

以下区分维护基线的执行环境，不能将原生 opt-in 记录写成默认命令结果：

| 执行环境                                                             | tests | pass | skipped | fail | 来源与限制                                                                                                          |
| -------------------------------------------------------------------- | ----: | ---: | ------: | ---: | ------------------------------------------------------------------------------------------------------------------- |
| 默认命令，允许本机回环网络，原生开关关闭                             |  1226 | 1180 |      46 |    0 | 2026-10-26 正常环境复核结果；46 项为 AppStore、Session、Boot、fresh-policy、ModuleStorage、HTTP HAR 等原生 opt-in。 |
| 原生开关开启，JDK17／Kotlin、Android SDK、Xcode 与真实 HTTP HAR 齐备 |  1226 | 1226 |       0 |    0 | 2026-10-26 维护记录；与默认命令结果分开记录。                                                                       |

默认命令：`tools/with-node24.sh npm run -s delivery:test`。

需要 Node 24、锁定 npm 依赖及 [项目原生缓存约定](../../CLAUDE.md)。基础回归入口：

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run delivery:build
npm run delivery:check
npm run delivery:format
npm run delivery:test:ci
```

`tools/delivery/test-patterns.json` 为本地和 Jenkins 共用的唯一回归清单；重复匹配去重，目录越界、符号链接或空匹配立即失败。默认无原生工具链环境会明确跳过 opt-in；上述历史零跳过运行使用以下开关，并提供已编译 HTTP HAR：

```sh
FOUNDATION_APP_STORE_ANDROID_TESTS=1 \
FOUNDATION_NATIVE_SESSION_PORTS=1 \
FOUNDATION_NATIVE_BOOT_PORTS=1 \
FOUNDATION_BOOT_CONSUMER_PORTS=1 \
FOUNDATION_HTTP_HAR=/absolute/foundation_native_http.har \
node tools/delivery/run-tests.mjs --junit /absolute/results.junit.xml
```

该命令需要 JDK17／Kotlin、Android SDK、Xcode SDK 及相应原生工具，不能在纯 Node runner 上假定零跳过。Jenkins 配置已接入同一回归入口；本次是在本机执行同入口，没有部署或宣称远端 runner 已运行。

移动原生故障组的独立入口不依赖历史 artifacts 中的命令或测试清单：

```sh
# 38 个保留故障 harness，579 项对应的命令；约需数分钟。
node tests/consumers/native-consumer/run-session-native-regressions.mjs legacy
# 当前 NativeSession／NativeBoot，33 项；新入口本次也已实际执行通过。
node tests/consumers/native-consumer/run-session-native-regressions.mjs owner
```

两者需要同一原生工具链。设置 `JAVA_HOME` 指向 JDK17，或按 harness 支持配置 `FOUNDATION_NATIVE_TEST_JDK`；`legacy` 的各原生 opt-in 由该入口明确打开。`all` 合并两组，结果仍不能与统一回归重复相加。

冻结候选消费者检查不重建、不重打包：

```sh
node tools/delivery/consumer-smoke.mjs \
  --archives-ledger /absolute/release-candidate-r3/packages.json \
  --report /absolute/new-consumer-report.json
node tools/delivery/upgrade-consumer-check.mjs \
  --archives-ledger /absolute/release-candidate-r3/packages.json \
  --report /absolute/new-upgrade-report.json
```

## 仍需接入方验证的边界

- 外部发布资格：生产认证 provider、HTTPS 业务端点、正式签名、商店发布、物理设备与真实业务账号由接入方提供并验收；本轮未配置这些秘密或执行线上发布。
- 历史生产安装的保留数据覆盖迁移、真机硬件／断电和系统备份回滚，不由新身份薄壳的首次／冷启或测试端口证明。
- 完整生产模块 OTA 的签名准入、真实构建身份、组合健康和回退需针对实际发布配置验收。既有测试、Federation 加载和运行时故障回归不扩展为该组合的生产证明。
- Harmony controlled tokenView 已在 owned API23 模拟器的真实 Session2／HUKS 路径完成 PNG 显示、query、release 清空、错误 owner 隔离、取消／身份退休迟到结果和首次／冷启验证：8 个 barrier、16 张系统截图通过。范围为隔离 fixture 账号与开发 unsigned HAP；不代表物理设备、生产认证或备份／断电资格。candidate／schema3 业务语义仍不属于 Harmony 当前支持范围。
- 长期自部署包源和远端 runner 按用户要求暂不部署；本地安装、自部署配置和可复现测试入口已保留。

Harmony controlled Image 隔离系统探针复用 `tools/runtime-acceptance/harmony-session-build.py`：先以公开归档 ledger、仓库外 `--work`、独立且持续保留的 `--application-id` 执行 `--phase prepare`，再以同一输入执行 `--phase probe --image-probe`。设备窗口获准后运行 `harmony-session-runtime.py --build <构建输出目录> --out <新运行目录> --image-probe`。仅隔离探针允许 loopback；A/B 的 Session2 凭据明确是 fixture，不代表后端认证。8 个截图 barrier 检查实际 PNG、错误 owner、release 清空与身份退休，原 binding 不由 JS 提前卸载；迟到请求等待原 native Promise 收尾。首次和冷启保留应用数据，未知结果不自动重置或换身份。

`PYTHONDONTWRITEBYTECODE=1 python3 tools/runtime-acceptance/harmony-image-probe.test.py` 只验证截图判据和入口边界，不能替代 HAP 构建、系统显示或物理设备验收。本轮实际系统回执见 [verification.json](../../artifacts/foundation-v2/revalidation-20261031T2345/harmony-controlled-image-system-r1/runtime-r2/verification.json)，截图判据见同目录 `visual-evidence.json`；同一安装的两次进程均完整完成后才停止，installation 文件 SHA 相同，未卸载或清数据。
