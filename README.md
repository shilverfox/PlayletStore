# Mobile Foundation

当前验收截点（2026-10-20）：[本地 CI r31](artifacts/p1-batch15b-root-local-ci-r31-validation.json)通过，1,063 个实际输入前后与回执一致；Node **1,260 pass / 729 skip / 0 fail**，React 七组 **96/31/8/25/8/4/67**、类型/lint 通过。已精确合入 iOS S2a/S2b 与 PBX 接线，并修复初始化前缀 P1。手动原生验收单列，skip 不计通过。完整 36C/8H 尚未完成。

- [x] [C3 双端新工程](docs/tasks/b15b-generic-module-host-c3-root-validation.md)首次/冷启动、图片字体与健康计数已独验；iOS plain 对照恢复页与 -34018 保留。
- [x] [Android S2b](docs/tasks/c05-android-inbox-s2b-root-validation.md)实际 ART/KeyStore 17 项通过；硬链接设备夹具受限，nlink 门禁仍待。
- [x] [Android S3a](docs/tasks/c05-android-inbox-s3a-root-validation.md)、[S3b](docs/tasks/c05-android-inbox-s3b-root-validation.md)、[S3c Journal](docs/tasks/c05-android-inbox-s3c-root-validation.md)已独验合入；S3c 新 750 项、旧 24/24、四次真实主机 SIGKILL、21 TU 与完整 Kotlin 编译通过，ART/真实 KeyStore 与 Store/Ingress/Session 尚待。
- [x] [Android ART 测试 APK](docs/tasks/c05-android-inbox-s3-art-sdk-root-validation.md)：R6 新 r3 独立应用 N00/N01 已 Root 独验，UID10162 同 PID12475 暖调用及真实249字节别名创建/使用/删除通过；22包UID/APK与旧控制数据保持。D0/D1实际对照确认single-top驱动修复；旧r1/r2 N01仍不确定。N02/N03默认初始化与冷恢复、N04合成WAL恢复/N05真实Journal提交/N06新进程current恢复已独验；临时文件/UNKNOWN六项反例已独验，N11实际失败后停止，独立 FD01 探针实测 `/proc/self/fd/4` 的元数据访问返回 EACCES，FD02 直接 fstat 亦 EACCES，owned handle/跨进程记录锁验证继续，N12未派发；真实WAL捕获与完整Journal ART未完成。
- [x] [鸿蒙独立模拟器](docs/tasks/harmony-owned-emulator-root-validation.md)官方镜像已下载，独立 API23 实例运行；保留旧环境和全部数据。
- [x] [H18 R4/H20 整合包](docs/tasks/harmony-secure-storage-diagnostics-root-validation.md)当前 R4 新目录双 ABI 构建通过；同包首次/冷启动、RN/native bootstrap ready、安全区、图片字体与网络通过；同包补验 Files/SHA256/路径拒绝和元数据通过。
- [x] 两个 RN 入口 SafeAreaView 与两个原生入口创建时错误对象开关已独验合入；当前诊断 React 65/65、RNOH host 源码检查 4/4。
- [x] 空 UTF-8 修复后 R4 同源 HAP 实际通过 HUKS 0/1KiB/64KiB 读写、覆盖、删除与 65537 字节拒绝；同包首次/冷启动、安全区与网络通过。仅模拟器验收，没有硬件安全等级结论。
- [x] 文件锁兼容 13900010/13900034 与逐锁销毁修复已合入；R5历史包与当前H19A各自同源双ABI HAP均通过，API23 实际锁竞争通过。同包 HUKS、网络、Files/元数据和首次/冷启动复验通过。
- [x] [鸿蒙 AppInfo 锁修复与 R6 整合验收](docs/tasks/harmony-app-info-lock-root-validation.md)：3 文件精确合入，18/18反例回归，官方双ABI构建及实际同包首次/冷启、基础诊断、同进程前后台恢复通过；独立私有探针首进程实际getInfo稳定读取通过，新r3实际同安装冷进程身份稳定、私有HUKS策略恢复通过，旧失败保留。
- [x] [可复现加密备份镜像](docs/tasks/ops-age-tool-image-root-validation.md)空库存真实构建、隔离容器 21 项实际测试通过；Root 另独立核验 7 个真实 daemon 异常场景、226 份原始证据及现存 5 容器/3 卷，生产工具未被机器专用探针修改。
- [ ] daemon A4 管理员重放、完整 caller/build 取消及生产 TLS/身份/告警、异地备份与 RPO/RTO 仍待。
- [x] Xcode 官方初始化成功，CoreSimulator1174.9.2；28 份旧设备数据目录保留。
- [x] H19 A SDK兼容版已精确合入21文件：Root同源真实图234/234、锁反例4/4、官方双ABI HAP、15 rawfile和20 ELF及runtime构建标识重算通过，CI r25/r27覆盖。新包首次/冷启、基础诊断与同进程前后台恢复通过；独立私有策略探针首进程13项实际P256/HUKS/拒绝检查通过；旧r1冷失败与r2首seed失败均保留；新r3官方HAP Root独验、实际seed13+同安装cold3通过，TM空/abc/P256及AppInfo/私有HUKS恢复通过；B/C和正式执行仍待。
- [x] 生产 Security 空字符串编码边界已精确两文件修复：Root 独立旧16过/6败→新22/22，其余1,032输入不变；CI r28通过。旧r2失败现场保留；新r3两轮SDK与实际首进程/冷进程标准摘要回归通过。
- [ ] H19 原生生命周期/签名准入/真实绘制健康/失败 outbox、三端收件与业务授权、正式 CI runner/签名和真机矩阵继续开发。
- [ ] CI r20 曾出现既有 HTTP 测试 ECONNRESET；原样单独复跑及 r21/r22/r25 均通过，精确原因未证明，失败历史保留。


- [x] [Security 空输入 SHA256](docs/tasks/harmony-security-digest-root-validation.md)历史三作者修复后，空编码边界两文件增量已合入，Root 22/22；新 r3 首进程及冷进程实际 TM 空字符串/abc 标准摘要通过。
- [x] [H19 B1 渲染适配器 R3](docs/tasks/harmony-h19-b1-render-host-root-validation.md)独立host评审通过：core56/adapter7及sanitizer、额外组合反例通过；原R2负控3/4保留；原 R3 真实 SDK 暴露 Folly 类型推导错误且未产 HAP；R4 显式类型修复已通过真实双 ABI SDK、链接与 HAP 独验；旧 AppStore 固定首项测试已修正，13 个适配作者及一个测试作者精确合入，CI r29 通过；设备真实绘制仍待。
- [x] [H19 A 私有策略设备冷恢复](docs/tasks/harmony-h19-a-private-policy-device-root-validation.md)：新r3独立UID首进程13项、同安装新PID冷恢复3项实际通过；旧r1/r2失败现场保留，正式执行仍待。

以下为历史冻结记录，保留原证据范围；历史段落中的“正在/待办/最新”不覆盖上述当前状态。


最新截点：[CI r12](artifacts/p1-batch15b-root-local-ci-r12-validation.json)通过，939 输入一致，Node952 pass/678 skip/0 fail，React五组及类型/lint通过。iOS S1已合入；C2 Android模块首次/冷启及health通过，但页面视觉和iOS Recovery未通过。页面修复已进r12，新签名/运行对照接续；S2a候选待独验。整体36C/8H仍未完成。[当前看板](docs/development-progress.md)。

此前统一回归：[完整本地CI r11](artifacts/p1-batch15b-root-local-ci-r11-validation.json)已通过，934份输入一致，Node952 pass/675 skip/0 fail，React96/31/8/25/8和类型/lint通过，968文件已归档。覆盖双端收件文件层、管理器状态诊断/准确target复用及新Android S1认证封装；[S1](docs/tasks/c05-android-inbox-crypto-s1-root-validation.md)另独立444条主机JCA、54份加密对照和完整Kotlin编译通过。新增[Android真实ART/Keystore69条](docs/tasks/c05-android-inbox-crypto-appuid-root-validation.md)与[iOS G73项](docs/tasks/c05-ios-inbox-appuid-g-root-validation.md)已独验并精确清理；[新工程C2](docs/tasks/b15b-generic-module-host-c2-root-validation.md)双端构建/四轮发布/Root四层签名和100文件HTTP核验通过，正执行新设备首次及冷启。iOS S1对应实现、Android S2设计继续；完整36C/8H尚未完成。

历史验收：[完整本地CI r9](artifacts/p1-batch15b-root-local-ci-r9-validation.json)通过，929份输入一致，Node944 pass/672 skip/0 fail，5组React及类型/lint通过，951文件归档。双端existing-only收件文件层已合入；Android默认backend实际三App/六阶段66条断言、iOS UIKit模拟器四阶段/400FD迭代已独验并清理专用环境，[当前看板](docs/development-progress.md)逐项列出边界。全新非demo工程双端真实构建、内部发布及100文件HTTP已收证；其inspect诊断缺陷后经57项回归修复合入，晚于r9。同身份重复发布冲突修复中，新模块设备运行未执行。完整36C/8H未完成，下方为历史截点。

最新截点：[完整本地CI r7](artifacts/p1-batch15b-root-local-ci-r7-validation.json)已通过，921份输入前后与回执一致，Node943 pass/666 skip/0 fail，5组React及类型/lint通过，[957文件归档](artifacts/p1-batch15b-root-local-ci-r7-source-and-evidence.tgz)。新增[iOS纯收件组件](docs/tasks/c05-ios-ingress-codec-root-validation.md)经258个Foundation用例、三种SDK object编译验收；[平台发布管理工具C](docs/tasks/b15b-generic-module-host-stage-c.md)经55项真实HTTP/SQLite工具闭包验收并合入。双端持久化收件层、真实新工程构建发布及设备下载运行继续，完整36C/8H未完成。

前一CI截点：[完整本地CI r6](artifacts/p1-batch15b-root-local-ci-r6-validation.json)910份输入一致，Node913 pass/664 skip/0 fail、5组React及类型/lint通过。Android投递编码/判定层另经6项360条JVM断言、SDK及完整Kotlin编译独立验收，[范围与证据](docs/tasks/c05-android-ingress-codec-root-validation.md)。r6不含后续iOS纯收件组件和管理器C，原报告保留其范围。

Host A/B历史截点：通用模块受信[Host A](docs/tasks/b15b-generic-module-host-stage-a.md)与[Host B编译配置](docs/tasks/b15b-generic-module-host-stage-b.md)已分别独立验收合入；iOS缓存修复53项与新Debug/Release完整构建已验收。Host A截点的完整本地CI r5为Node896 pass/636 skip/0 fail、5组React及类型/lint通过，[886份输入已冻结归档](artifacts/p1-batch15b-root-local-ci-r5-validation.json)。后续管理器和统一回归见上述r7；新模块设备运行、真实P/R源授权、鸿蒙设备与完整36C/8H仍待。

新增有限验收：Android P/R 五个隔离 App 的实际加密/文件异常探针已独立核验并[冻结1086文件](artifacts/p1-batch15b-root-android-pr-appuid-r2-validation.json)，15完整阶段40命名断言通过；另保留失败阶段、进程终止观察和hardlink创建不支持项。安装密钥与source元数据为synthetic，不代表业务授权闭环。iOS缓存r3修复已合入；[新App及478文件验收](artifacts/p1-batch15b-root-ios-prebuilt-cache-r3-validation.json)属于Host B合入前的Host A/defaultRoot截点，本轮未安装运行。

前一截点（保留原范围）：通用模块创建/构建回执已独立60项与非demo模块双端真实构建验收，完成每端50文件实际上传和读回，见[模块闭包](docs/tasks/b15b-generic-module-closure.md)。CI源码范围补强后，872份输入的实际本地validate通过（Node881 pass/635 skip/0 fail，5组React及类型/lint通过）。Android完整provider实际App UID五App/10阶段/22断言已验收，上游proof仍synthetic；typed attach339项、iOS恢复展示20项及后台分页47项保留各自范围。iOS本地签名包已实际首次/冷启动进入RN。该截点的新模块受信Host、真实P/R探针方案与SwiftUI修复仍在开发；完整36C/8H未完成。证据和边界见[开发看板](docs/development-progress.md)，下方保留此前截点。

当前接续 B15b：公共 UI 已接入导航，页面8项、共享UI25项、字体配置7项与双端JS bundle通过。Android gate/provider r4独立292项与完整Kotlin编译、iOS实例attach独立106项通过；iOS主App完整Simulator Release双架构构建及实际包检查通过，未安装运行。鸿蒙字体/图片4项和unsigned HAP独立重建通过，无设备。真实本地CI validate通过，585个Node跳过项明确保留。Android typed attach与鸿蒙资源冲突保护继续开发，schema3业务/Host、C05原生投递及完整36C/8H未完成。既有B15ar2正式包及数据保留。见[当前开发看板](docs/development-progress.md)、[UI字体接入](docs/tasks/b15b-ui-font-consumer.md)、[iOS整包验收](artifacts/p1-batch15b-root-ios-main-release-r1-validation.json)及[正式包截点](artifacts/p1-batch15ar2-validation.json)。

第十四批新完整包双端首次与冷启动HostSession、A/B组合及健康确认通过；Android前台调试链接经持久handoff和真实RN reload运行模块A，下一冷启动清理52个debug文件且102个release文件保持。双端健康上报断网入队→实际停进程→新凭证冷启动补报真实SQLite→ACK后清队列通过；双端离线兼容升级通过，B13r2安卓首屏问题已在新包复验。鸿蒙v9内部HAP及独立校验通过，无设备。Debug/Image身份历史256条容量上限已由实际生产policy+Host编排反例确认，安全压缩和C05原生投递去重进入下一批；完整36C/8H仍未完成。见[第十四批验收](artifacts/p1-batch14-validation.json)和[消费者接线](docs/tasks/host-consumer-admission.md)。

## 本地启动

需要 Node 24、Yarn 1.22.22，以及 Android SDK/JDK 17 或 macOS/Xcode/CocoaPods。应用依赖暂独立安装在 `apps/mobile`，根目录命令负责两个示例模块。

```sh
cd apps/mobile
yarn install --frozen-lockfile
cd ../..
npm run modules:build
npm run modules:check
npm run modules:serve
```

模块服务仅监听 `127.0.0.1:9100`。Android 模拟器使用 `adb reverse tcp:9100 tcp:9100`；iOS 模拟器直接访问 localhost。宿主默认使用该地址，真机或远程环境须在构建宿主及模块时设置相同的 `FOUNDATION_MODULE_ORIGIN`。正式环境必须使用 HTTPS；当前 Android 网络策略仅为 localhost/127.0.0.1 放行 HTTP。

配置和发布fixture默认关闭。当前模块入口需要可信策略，单独启动静态模块服务器不能放行业务模块。内部联调须先按当前原生基线生成manifest和installation fixture，再启动`config-diagnostic-server.mjs serve`及`release-diagnostic-server.mjs`生成本次公开信任配置，最后构建明确启用internalHost的测试包。生产工程须配置自己的可信端点、凭证provider和运行时信任；内部loopback provision仅用于验收。

```sh
cd apps/mobile
# 类型和原有模板测试
yarn lint:type-check
yarn test --runInBand
# Android Release（当前为模板测试签名）
cd android
./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a
# 回到 apps/mobile 后执行 iOS
cd ../ios
pod install
cd ../../..
npm run ios:simulator:build
```

iOS 原生目标和 Android 包名在当前验收工程保留模板名称；[项目生成器](docs/tasks/project-generator.md)可创建独立身份工程，默认关闭内部诊断与旧运行时信任。Release内置宿主JS，不依赖Metro。内部发布验收宿主已支持签名完整组合安装、组合健康确认与离线冷启动；共享健康写入与原生ACK的全部故障切点仍待验收。普通未安装的远程模块仍需要HTTP服务。iOS模拟器脚本使用本地测试签名与Keychain entitlement，不替代真机或商店签名。

## 目录和来源

- `apps/mobile`：由 TCM 模板固定 revision `1a8b1d5b3cc1140e6fbcb5d3ded06324e6703387` 派生；保留 `UPSTREAM-LICENSE`。
- `modules/demo-a`、`modules/demo-b`：独立 bundle 示例。
- `packages/tooling`：双平台模块构建与制品检查。
- `artifacts`：本地产物与日志，不纳入源码。
- [整合方案](docs/app-foundation-integration.md)：Android/iOS/鸿蒙范围、阶段与验收门槛。
- [开发总清单](docs/foundation-development-backlog.md)：36 项核心任务、8 项鸿蒙工作包、12 项按需扩展。
- [实施记录](docs/implementation-status.md)：实际完成与限制。

模块共享React/RN。SDK、签名安装、发布/配置自部署API及管理界面已有局部实现；完整三端能力、正式CI、运维演练和真机门禁仍待，逐项证据以开发看板为准。本地静态服务器仅用于内部模块联调。

## P1 核心与制品校验

```sh
npm run foundation:verify
# 先有模块产物与双端原生 Codegen 输入，再生成/校验工程制品清单
npm run modules:manifest
npm run modules:verify
```

`modules:manifest` 不等于签名或发布，生成的指纹仅标记 build-inputs；缺少原生生成输入时明确失败，不能生成假兼容基线。首次项目按原生构建、模块构建、清单生成的顺序补齐输入。鸿蒙暂无可验证 runtime baseline，工具不会套用 Android 身份。

[子 agent 分工与主验收](docs/development-progress.md)。

## 网络诊断与鸿蒙最小工程

```sh
npm run network:serve
adb reverse tcp:9200 tcp:9200
```

内部诊断页面分别通过 RN fetch 和 FoundationNetwork 原生桥接请求本地 /health，并验证 timeout、302拒绝及响应限制，已在 Android/iOS Release 模拟器实测。

[鸿蒙最小工程](apps/harmony/README.md)已构建无签名 Debug HAP；尚未设备运行，不代表完整三端基座完成。[最新批次验收](docs/development-progress.md)。

## 原生网络 文件与图片诊断

双端宿主已注册FoundationNetwork、FoundationFiles与FoundationSecurity。小文件内容桥接最大1MiB；大模块文件使用原生流式下载、受控句柄、SHA256/P256校验和目录提交，内容不经JS Base64。安全存储为Keystore AES-GCM/Keychain。完整升级恢复及图片私有缓存仍待验收。

## 安装与调试服务（开发验收）

```sh
npm run modules:build
npm run modules:manifest
npm run installation:fixtures
npm run modules:serve
```

另一终端启动 `npm run network:serve`，Android设置reverse9100/9200。内部InstallationDiagnostics使用编译进宿主的诊断公钥，仅运行第一方演示模块；临时签名私钥不落盘。生成器会复用仍有效的同平台签名，平台制品变化才重新生成。诊断缓存按公钥摘要隔离，避免测试信任代次混用；正式坏安装修复、密钥轮换仍属于C24/C35。

iOS模拟器测试Keychain需通过 `npm run ios:simulator:build` 构建带本地测试entitlement的ad-hoc包。单独 `CODE_SIGNING_ALLOWED=NO` 的包可运行普通RN能力，但Keychain返回缺entitlement错误；模拟器测试身份不是设备发布签名。源码和失败定位记录见最新开发看板。

[自部署Debug API](services/debug-api/README.md)提供SQLite会话、期限、撤销及真正SVG/PNG二维码，`npm ci --prefix services/debug-api` 后按私有配置启动。Android系统深链→下载执行→健康确认及原生RN重载已有真实模拟器证据；相机识别、iOS完整流程、退出/切换及正式发布管理仍待验收。

鸿蒙新增 [双模块构建试验](docs/tasks/harmony-modules.md)，与设备执行和正式发布分开验收。最新成果与边界见开发看板第三批。

## 第五批调试与安装进展

共享安装器新增OS锁、journal/quarantine坏安装修复、同内容签名元数据替换、逐次launch generation和失败回退；不等于正式组合发布/原生崩溃恢复已完成。双端原生扫码/重载桥接已构建，Android默认发行配置调试禁用已实测。累计193项回归通过，详见 [第五批验收](docs/development-progress.md#第五批分工与验收)。

内部联调：生成模块清单及`installation:fixtures`后构建宿主，启动9100/9200服务，再运行`npm run debug:diagnostic`启动9300并生成两端临时会话二维码。Android reverse三个端口，内部构建使用`-PfoundationInternalHost=true`；默认false。`ios:simulator:build`是明确启用内部能力的本地模拟器测试包，工程默认发行配置仍为NO。

会话绑定当前runtime；改变依赖/原生工程输入后必须重新生成清单、fixture、宿主和调试会话。二维码/链接包含短期token，保存在私有`artifacts/debug-service`，不应归档到公开报告。Mobile入口最早加载`react-native-url-polyfill/auto`，避免RN默认URL解析器拒绝自定义协议。

鸿蒙新增公共/每账户私有图片provider和持久LRU/TTL，已构建核验，设备仍未运行。第六批自部署发布控制面、统一日志和鸿蒙文件bundle adapter正在开发，全部C/H核心清单保持原范围。

## 第六批发布与诊断进展

新增[发布API](services/release-api/README.md)、[管理台](apps/release-console/README.md)、[日志/符号接收服务](services/telemetry-api/README.md)，均可自部署。发布服务9500，telemetry9400，管理台9600。`npm run release:diagnostic`在独立私有development测试目录上传真实签名RN模块并创建发布；`npm run release:console`启动同源代理管理台。临时review凭证保存在私有artifacts目录，不能公开。

累计241项统一回归通过；双端原生日志进程重启保留已实测，真实移动上报仍待。原生安装库存校验修复了目录路径重复的缺陷，新增4项修前失败/修后通过回归。管理台真正浏览器登录/权限/组合/渠道读取已验证。Harmony完整shared controller恢复链已构建，默认配置禁用、无设备运行。完整三端消费/CI/S3/运维及其余核心能力仍待，详见[第六批验收](docs/development-progress.md#第六批分工与验收)。
