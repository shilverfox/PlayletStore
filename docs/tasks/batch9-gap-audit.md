# 第九批前置审计：36C / 8H 剩余差距与可开发工作包

日期：2026-10-14。独立核查：platform_ops；整合及最终验收：root。审计工作只修改本文件，不变更总看板或任务完成状态；另按root紧急指令修复两处图片JS共享注册，范围与复验在下文单独记录。依据为[总清单](../foundation-development-backlog.md)、[方案第15—18节](../app-foundation-integration.md)、当前源码、专项报告和实际留存证据；审计时第八批宿主运行验收仍在推进，后续新增证据须追加核对。

## 结论与证据口径

下一批优先补齐宿主公共能力整合：C04生命周期、C07统一原生信息/环境切换、C09账户普通存储与迁移、C10安全会话恢复及跨服务清理、C16权限/插件登记。C29可信远程配置和C30二进制升级引导目前缺少成套实现，可并行落地可自部署服务与客户端。C14/C15已有模板基础，需要补共享组件和真实适配用例，不能重做模板或把依赖存在当成交付。

已有实际实现应保留：A/I安全存储、文件锁/安装事务、发布控制面、完整组合消费、日志接收、私有图片producer、上传/进度和JS前启动账本均有代码。剩余问题主要是未统一接线、未补公共能力，或运行/故障门禁不全。36C/8H不能因上述局部闭环而结项；H项是C项鸿蒙工作包，不重复计数。

本报告分六种证据，不能混计：

| 层级 | 能证明什么 | 不能推导什么 |
| --- | --- | --- |
| E0 契约/接口/声明 | schema、类型、capability、设计存在 | provider已实现或运行可靠 |
| E1 实现源码 | 实际调用原生/SDK/数据库/OS的路径存在 | 已通过编译、设备执行 |
| E2a 注入/模拟测试 | 状态机、故障、迟到/所有权等逻辑成立 | 原生API行为、UI、磁盘或系统网络真实结果 |
| E2b 真实主机测试 | Node真实HTTP、SQLite、主机FS/子进程/锁及浏览器DOM路径 | 手机原生transport或厂商S3已验收 |
| E3 原生构建/制品 | Kotlin/Swift/ObjC/ArkTS/C++编译、链接和精确制品内容 | 安装启动、系统权限、跨进程执行 |
| E4 模拟器运行 / E5 真机运行 | 指定系统/构建/路径的UI、OS文件、请求与日志结果 | 未覆盖的异常或另外平台；模拟器不是发行真机门禁 |

读取的第七批证据包括[看板](../development-progress.md#第七批分工与验收)、[双端健康聚合](../../artifacts/p1-batch7-mobile-health.json)、[Android离线View树](../../artifacts/p1-batch7-android-offline/android-uiautomator.xml)、[iOS离线截图](../../artifacts/p1-batch7-ios-offline.png)。它们支持本次A/I模拟器组合消费/离线局部结论；不将文字`healthy`当作C01—C36全面验收。

第八批现有[统一测试日志](../../artifacts/p1-batch8-foundation-verify.log)为308/308；[iOS Release日志](../../artifacts/p1-batch8-ios-release.log)末尾有`BUILD SUCCEEDED`；[Android Kotlin日志](../../artifacts/p1-batch8-android-kotlin.log)、[app类型](../../artifacts/p1-batch8-app-tsc.log)及[早期app Lint](../../artifacts/p1-batch8-app-lint.log)已有记录，新增/修改源码以[本批root Lint](../../artifacts/p1-batch8-root-lint.log)为准。308是混合自动测试总数，必须再按E2a/E2b解释，不能称308个设备用例。本审计不重跑这些测试，也不把本轮未检索到的第八批UI/重启/故障证据补为通过。仅Kotlin compile不等于完整APK Release构建。

重要编译边界修正：root另发现iOS PBX实际引用`ios/AppDelegade.swift`，而启动账本/AppDelegate接线修改在`Boilerplate/AppDelegade.swift`，此前“iOS Build Succeeded”未实际编译该接线，不能计入C03/C25 ledger入口门禁。PBX目标已由root改正；本轮真实Swift编译由harmony agent验证，最终重建/运行结果需单独入证，native运行缺口继续保留。

审计期间root实际双端启动发现`Tried to register two views with the same name FoundationImageView`的JS preinit fatal；已按紧急指令把注册集中到图片包导出`FoundationImageTokenView`，诊断页复用同一组件。两文件修复后package/app TypeScript、诊断页严格ESLint和图片15/15通过；这仍需root重打双端JS并重新运行确认。该实际失败进一步说明E3构建成功不能推导第八批E4启动通过。该问题的修复不代表后续所有原生/图片用例已通过。

最新运行截点补充：root随后报告双端真实raw/multipart/TLS等22项传输检查、18项图片producer检查和冷启动disk命中通过；本轮审计未独立重放这些设备操作，具体窗口以root对应结果为准。Android [实际图片截图](../../artifacts/p1-batch8-android-images/screen.png)仍出现第五个并发preview（memory-only紫）的E_IMAGE_BUSY错误，说明producer通过不能替代最终所有view显示。已补JS组件仅对E_IMAGE_BUSY做120/240ms有界自动重试（与点按共享maxRetries默认2），scope/unmount/账户清理/换源清定时器、非busy不自动轮询；原生并发上限保持不变。新增8项真实React组件挂载+注入native adapter回归（E2a）、图片原有15项、package/app类型与诊断页严格ESLint通过。最终五图loaded+404error仍需root重打JS及截图确认；iOS PBX实际Swift ledger入口和native启动恢复门禁独立保留。当前审计截点为上述JS冻结后、最终preview复验前。

本轮另做只读环境复核：`adb devices -l`有`emulator-5554` arm64在线；`xcrun simctl list devices booted`为iPhone17Pro/iOS26.5 Booted；DevEco `hdc list targets`为`[Empty]`；`docker info --format '{{.ServerVersion}}'`因`/var/run/docker.sock`不存在失败。可以继续A/I模拟器与Node自部署服务实现/运行验证；HAP构建不受设备缺失阻断，但H设备门禁保持未验收。未启动/安装Docker或设备环境。

## 36C 全量核查

下表“已有”只登记可定位的局部成果，不重新授予整项已验收状态。A/I=Android/iOS，H=HarmonyOS。

| ID | 已有实现与最高相关局部证据 | 尚缺的完整交付/门禁 |
| --- | --- | --- |
| C01 | 固定A/I RN0.84.0/Re.Pack5.4.2及工具链；H独立RN0.84.1/RNOH0.84.4；真实构建和baseline工具 | 独立干净环境重建、全部依赖/许可证/补丁及SDK矩阵；H商用系统/API/签名设备组合；实际发行配置 |
| C02 | A/I多模块Release模拟器运行；H内置/文件bundle、shared-base+A+B adapter及HAP | H真实双模块/资源/重载；A/I完整runtime销毁/重建、原生页面往返；全部发行消费者 |
| C03 | initialize依赖/超时/降级核心；BootHost必需provider检查；第八批JS前原生守卫 | 所有启动任务实际纳入表（环境/会话/配置/SDK等），可选失败基础页、启动超时和冷/热耗时；三端恢复入口实测 |
| C04 | ModuleScope释放/取消、局部组件unmount/native invalidate；CoreDiagnostics订阅AppState | App/页面/模块/realm各自作用域注册与主生命周期adapter；前后台/低内存/重载释放且B不误取消；进程恢复矩阵。B9-01 |
| C05 | mixed-router完整共享状态机及18项注入测试；Android调试专用深链实测 | 通用native↔RN↔A/B真实navigation open/close、系统返回/手势结果；三端冷启动链接去重和页面scope。不是用debug链接代替业务路由 |
| C06 | FoundationClient调用envelope/版本能力、TypedEventBus；多个真实原生provider | 宿主统一可信registry、schema/权限/线程/事件/取消登记，模块共用SDK入口；语义版本协商和缺plugin说明；三端示例。B9-11 |
| C07 | EnvironmentPolicy/AppInfo校验；诊断固定development；ReleaseHost局部安全存储安装ID | 真实native应用/系统信息provider、统一安装ID生命周期；编译发行端点策略和内部切环境清理；坏配置启动诊断。B9-02/04 |
| C08 | 分区/配额核心、真实FS/原生OS锁、journal/quarantine/CAS及安装修复 | 一般业务/图片/上传缓存协调、启动清扫残留上传快照、原生低盘/掉电/多进程矩阵；H原子rename/锁设备结果。不可误删current/previous/健康资产 |
| C09 | Keychain/AndroidKeyStore/HUKS、read/write/delete与完整性；A/I局部读写/重启证据；模板MMKV | 普通KV作用域/schema/迁移journal/备份/恢复/回退；安全存储key丢失/损坏/锁屏/重装/轮换矩阵；真实凭证store接会话。B9-03/05 |
| C10 | SessionManager换代/单flight/失败失效；SessionAuthProvider及真实NodeHTTP联调 | read/restore/subscribe、宿主安全CredentialStore、环境/Query/图片/调试/日志协调、清理失败可恢复；A→B/退出重启双端。B9-04/05 |
| C11 | 统一网络策略、fetch/native adapter；A/I HTTP/超时/302/上限局部运行；第八批TLS错误映射 | 网络变化provider及可达性区分；RN/native/原生页面共用认证请求服务、两业务模块所有权；TLS真网络/切网/写操作不重放/Query清理三端矩阵。B9-06 |
| C12 | 原生流式download/hash、上传raw/multipart/快照及进度源码；主机HTTP测试、三端构建/诊断入口 | root已报告A/I第八批22项真实传输检查通过，具体取消/进度/断流证据逐项归档；Hlibcurl设备执行；快照进程死亡清扫/容量；大文件RSS。后台续传/断点续传不属于首版强制项 |
| C13 | A/I账户tokenView/private default disk/memory-only/no-store、尺寸/TTL/LRU；H图片provider；测试/构建 | root已报告18项producer/冷启disk通过，但最终并发preview busy修复需重打复验；清理/4MP结果归档；JPEG/方向、快速列表/RSS、两业务module及独立native页面；H账户切换销毁已解码图、noDisk真设备、统一调用差异。详[图片报告](image-loader.md) |
| C14 | 模板ThemeProvider/MMKV、SafeScreen/ErrorBoundary/Skeleton、SVG图标/静态图；依赖已构建 | 共享Button/Input/List/分页/刷新/Dialog/Toast/Loading/Empty/Error、主题token稳定入口；模块资源/自定义字体/原生页一致展示。B9-07 |
| C15 | i18next英/法模板、SafeAreaProvider/SafeScreen；并非零实现 | RTL、locale/timeZone/date/number格式、长文本/大字/键盘/旋转/读屏；两模块共用资源，H Intl/provider兼容；三端约定屏幕矩阵。B9-08 |
| C16 | 手写Kotlin/ObjC/ArkTS包注册；扫描器局部相机权限；内部能力门禁 | 通用权限check/request/settings/恢复状态、交互触发/并发/销毁；插件声明metadata和Kotlin/Swift/ArkTS示例；跨模块事件/线程契约。B9-10/11 |
| C17 | 真实manifest/schema、完整资源/共享依赖/runtime拒绝、四组产物及H基线 | 生产基础包/原生能力范围与宿主可信registry一致；三端真正加载前拒绝，包括未知capability/重复依赖/ABI；与C06/C29联动 |
| C18 | A/I独立Re.Pack清单/摘要/maps；H固定图/可信签名fixture；签名服务/工具 | 正式模块签名及密钥注入CLI/流水线、symbols/maps全链归档、独立构建复现；H发行签名/资源真实执行。ephemeral fixture密钥不是生产密钥治理 |
| C19 | detached完整下载/原生SHA/P256/库存/commit/quarantine；A/I本地执行；真实故障FS测试 | 原生强杀每个事务窗口/低盘/锁争用；全部三端文件/资源本地解析，H真设备/缺包拒绝；与正式配置/恢复入口联动 |
| C20 | 内部扫码/粘贴/相机与深链bridge、会话严格校验；Android调试链接闭环 | 实际QR画面识别、拒权/后台/取消/无相机/iOS系统确认；三端真机扫码；不得把PNG软件解码当camera识别 |
| C21 | 自部署debug API/SQLite/二维码、创建撤销/TTL重启真实HTTP；H可信fixture | 三端扫码指定模块/页面真正执行+buildId关联，过期/撤销/会话切换运行；部署TLS/权限生产配置 |
| C22 | 真实模块静态服务；Android原生手动RN reload运行；H重载provider | 真机可达dev-server、修改代码后的Fast Refresh独立证据、A/I/H手动reload与实例释放矩阵；静态重载不等于Fast Refresh |
| C23 | debug/production namespace与startup-plan隔离、TTL/退出/新realmcontroller；A/I局部active | 两端实际退出/到期/撤销/重启无旧代码，异常/清理失败可恢复；H新realm/旧文件删除真设备；诊断覆盖环境/权限/缓存。C04/10整合 |
| C24 | 不可变组合、全量安装、单CAS候选、新realm ticket/healthy及离线；A/IRelease模拟器 | 正式compiled配置/credential provider、原生故障回退、数据schema回退兼容、设备灰度停止/回滚；H正式resolve消费者，不能以debug HAP替代 |
| C25 | 第八批A/I/H JS前持久启动账本、阈值3、原生恢复入口/host与release ACK源码/构建 | root最新故障/强杀/健康超时/原生Retry证据；密钥/账本损坏fail-closed、Release blocked恢复、H设备；账本不等同crash定位采集 |
| C26 | 应用/模块/制品/组合/渠道API与console、真实上传commit/CAS/幂等、浏览器读取 | 浏览器签发/复制/撤销/文件选择上传完整UI证据；三端消费者；大规模列表分页需先backend cursor合同再UI，现无分页不能伪造 |
| C27 | 稳定分桶/签名组合/停止/回滚/CAS/统计与审计；A/I真实healthy回执 | 离线健康回执持久重试、设备灰度/停止/回滚、各平台独立质量门禁、H正式消费；多版本数据兼容 |
| C28 | app/env RBAC、权限收窄/服务凭证TTL/撤销、short grant、source-map管理权限及真实越权HTTP | 三端正式credential provider、密钥撤销/轮换演练、生产TLS/限流/保留期；账号隔离移动端实测 |
| C29 | router snapshot有`module.enabled`及module-disabled拒绝；没有完整remote-config实现 | 管理/读取API、签名schema/revision/expiry/context、last-good持久及乱序拒绝、flags/module-disable宿主接线与明确生效边界。B9-12/13 |
| C30 | runtime/base/capability不兼容已可拒绝模块；没有完整binary-upgrade服务/UI | 最低/建议宿主版本、平台/渠道链接、取消/离线/open失败恢复；错误宿主不循环下载；三端用户界面。B9-14 |
| C31 | bounded脱敏队列/原生storage/重启保留；业务adapter；A/I局部运行 | 真正移动上报及恢复ACK、全宿主网络/图片/路由/启动上下文接线；账户清理及Hnative日志设备；统一诊断能力页 |
| C32 | 自部署telemetry SQLite/ACK/maps/archive、真实JS source-map符号化与重启测试 | 真JS/native crash/卡顿捕获、Hermes PC/组合maps、dSYM/ProGuard/H原生symbols定位、保留期/用户删除、三端注入故障及容器运维 |
| C33 | 本地build/check/verify/sign simulator脚本、锁文件和Dockerfile | 自建runner真实双流水线、签名/上传/source-map/晋级/回滚/secret并发权限、H签名/分发；没有项目CI workflow闭环，研究仓库workflow不算本项目 |
| C34 | 两个手写demo模块和文档；不是生成器 | app/module create/rename/env/依赖命令，独立第二App三端构建+模块发布；禁止拷贝模板替代可复验生成工具 |
| C35 | CLI/Dockerfile、SQLite文件锁、S3 SigV4/非覆盖/验证/purge/location pin；真实HTTP mock/子进程 | 厂商自部署S3条件PUT/private IAM/TLS、真实容器、DB+objects+配置/secret恢复与新旧key撤销演练、容量/告警/retention/orphan GC及storage迁移；本机daemon不可达 |
| C36 | 可重复本地自动验证与分批模拟器日志 | 所有强制用例的三端设备/发行矩阵、新装/升级/重装、签名与内部关闭检查；完整fail-closed gate必须汇总未通过项，不能用308代替 |

## 8H 全量核查

| ID | 已有局部证据 | 剩余内容与最先可做的小项 |
| --- | --- | --- |
| H01 | 固定RNOH/RN/HAR/CLI/API24 Beta1/DevEco与工具实读、baseline输入指纹 | 商用目标系统/API/设备/引擎与签名政策定案；独立重建/license留存；不将0.84 npm存在判生产可用。补最新固定矩阵及signed-build输入合同可先做 |
| H02 | ArkTS/ArkUI RNAbility/RNApp、native底库双ABI unsignedHAP | 签名安装、启动/返回/Ability页面/realm生命周期实测；通用生命周期adapter可先实现，device门禁保持未验收 |
| H03 | 逐依赖适配研究及若干native替代（文件/网络/图/扫描） | navigation/gesture/reanimated/worklets/MMKV/Nitro/SVG/Intl逐包确切构建与设备结果；旧研究声明不替代新版工程矩阵。优先导航/安全区/Intl构建与诊断入口 |
| H04 | base+A+B独立Metro资源图和可信fixture，全库存/签名/HAP解包 | 真Hermes顺序执行、图片/字体等模块资源、共享依赖、离线/独立更新；最新图有资源inventory不能推出UI能解析 |
| H05 | 平台独立Metro/RNOH file-provider及BundleRuntime/HarmonyBundlePlan源码；统一发布协议可消费 | 正式平台独立adapter选择记录与Re.Pack兼容试验结论、共享deps/engine/runtime明确；真bundle文件执行/销毁/重载；不默认Federation支持 |
| H06 | registered网络/文件/HUKS/图片/扫描/启动、C++curl上传；E1/E2a/E3 | 通用权限/信息/生命周期/会话整合；API/签名/取消/进度/锁屏/图片noDisk/清理设备用例；上传快照启动清扫。可先做与A/I同schema adapter和HAP |
| H07 | debug扫码/签名安装/new realm/ready确认、state MAC、v3可信HAP、C25守卫 | 正式release-api resolve/grants/健康/灰度/回退consumer，原生恢复/扫码/退出设备路径与故障符号；default disabled必须保留，不能启用fixture便标正式支持 |
| H08 | 自建unsigned构建脚本/双ABI/libs许可证/固定fixture及精确hash验证 | 本机/runner secret注入签名、真实签名HAP安装和设备调试、发行分发/CI；证书不入仓库。无hdc目标不阻断实现signed命令，但不能验收安装 |

H已有代码详[SDK](harmony-sdk.md)、[图片/扫描](harmony-ui.md)、[更新/boot](harmony-update.md)。[最早基线报告](../../research/harmony/README.md)的“尚无provider/尚未构建”是历史范围，已被后续实现推进；保留其版本/许可证来源，不能照搬其旧完成度。当前仍未有H设备运行记录。

## 重点十项的源码差距

### C04：作用域尚未成为宿主生命周期服务

[ModuleScope](../../packages/foundation-core/src/index.ts)有真实释放语义；[CoreDiagnostics](../../apps/mobile/src/foundation/CoreDiagnostics.tsx)仅把AppState写入label，监听也仅归其自身scope。网络/图片/scanner/file锁有各自invalidate/unmount，H EntryAbility.onBackground取消scanner；这些不是一套App/page/module/runtime资源registry。需要显式策略：后台只取消被声明foreground-only的任务，页面隐藏不等同模块退出；退出A不终止B；低内存清可重建缓存而保留current/previous。关键状态在事务完成时持久，不指望进程退出callback。

### C07：公开信息校验不能替代原生信息读取

[environment](../../packages/foundation-environment/src/index.ts)是schema/policy，没有native getAppInfo或环境协调器；[NetworkDiagnostics](../../apps/mobile/src/foundation/NetworkDiagnostics.tsx)内固定development并不是发行端点固定的系统实现。[ReleaseHost](../../apps/mobile/src/foundation/ReleaseHost.tsx)已把anonymous installation-id写安全存储，应复用/迁移这个局部能力，而不是判安装ID完全没有。仍需统一ID作用域与卸载重装/备份策略、宿主版本/build/runtime来源、动态screen/locale/capability状态。API要区别无法取得与虚构值。

### C09：不是再造Keychain/Keystore，而是存储契约/迁移/恢复

[security README](../../packages/foundation-security/README.md)及native源码已有安全存储和异常不降级明文；[App](../../apps/mobile/src/App.tsx)仍以默认`createMMKV()`供模板使用，ThemeProvider直接读`theme`并断言Variant。没有统一业务KV的module/environment/account namespace、schema版本、迁移journal/备份恢复/旧版兼容门禁。现有安装journal解决制品事务，不能据此声称业务schema迁移已完成。会话需要安全读/恢复adapter，key失效/损坏时明确匿名/恢复而非凭空重建旧授权。

### C10：已有状态机，但缺真实宿主完整会话服务

[SessionManager](../../packages/foundation-session/src/index.ts)有switch/logout/refresh与generation防迟到，但CredentialStore仅write/clear，没有read/restore/订阅；store promise无界阻塞也仍有可靠性问题。[sessionAuth](../../apps/mobile/src/foundation/sessionAuth.ts)已提供network adapter；当前App的QueryClient没有账户key隔离与logout cancel/remove；[ScopedImageDiagnostics](../../apps/mobile/src/foundation/ScopedImageDiagnostics.tsx)的假账户直接控制图片native generation，是测试入口，不能替代SessionManager集成。真实账户切换要串联网络、Query、privateImage、安全凭证、日志及调试计划的边界，失败不激活新账户。

### C11：主要缺网络状态和共用服务接线，不再把上传写成“接口-only”

[网络方案](../app-foundation-integration.md#15-网络模块与原生网络桥接)、[最新原生网络报告](native-network.md#第八批-c12文件上传与原生传输进度)与`foundation-native-network/{download,upload}.ts`已有流式实现。TLS错误映射也已新增。未见统一网络变化provider；连接状态不可当健康检查。RN fetch的redirect/Cookie参数是否真实被平台尊重、native实际TLS、非幂等write断连时系统重放，仍需服务器计数和双端真实证据。两个demo模块现在只展示Text，尚未真共享网络客户端并验证A退出/B继续。

### C14 / C15：模板基础存在，公共交付还不全

`apps/mobile/src/{components,theme,translations}`有SafeScreen/Skeleton/ErrorBoundary/ThemeProvider/SVG图标/i18next英法资源；不是空白框架。缺公共Button/Input/List/分页刷新/Dialog/Toast/empty等完整组合，demoA/B没有消费它们；自定义字体打包和跨module资源未形成专项。i18n固定初始法语、语言切换仅changeLanguage；未见RTL策略、持久locale/timeZone格式服务与长文本/字体倍率/键盘/旋转/读屏运行矩阵。`SafeAreaView`存在只能证明使用了组件，不能证明键盘和大字主操作可达。

### C16：扫描器权限不等于通用权限/插件SDK

Android FoundationScanActivity与iOS FoundationDebug处理camera，但没有统一not-determined/granted/denied/restricted/blocked/check/request/settings状态服务与返回设置页重查。FoundationClient的Capability只有name/protocolVersions，没有platform/nativeDependencies/permissions/config/lifecycle登记。已有手写native package构成基础；还缺最小Kotlin/Swift/ArkTS事件插件样例、schema/主线程/销毁恢复验证。无需为这一缺口强制引入新plugin框架。

### C29 / C30：应新增实际服务和客户端，不用现有相近功能冒名

[router](../../packages/foundation-routing/src/index.ts)已能拒绝`module.enabled=false`；它的snapshot来自宿主，未有可信远程配置producer。服务端停止rollout属于C27，不能代替C29业务开关/模块入口停用。manifest/runtime不匹配拒绝属于C17/C24，不能代替C30最低/建议binary版本与渠道引导。需要管理+读取API、持久策略客户端与真正用户页面；服务均可复用现有Node24/SQLite/签名/RBAC/audit primitives，保持可自部署。

## 下一批具体可开发任务

以下为建议派工，尚未改变总进度或指定已排期负责人。小任务有可review实际行为及独立文件边界，root持有宿主工程注册/总配置/共享入口；公共binding先冻结再接线。参数写成实现值后须与设备/异常证据一同登记，本报告不给未实现参数伪造“已确定”标签。

| 子任务 | 范围 / 具体产物 | 前置 / 本机可交付部分 | 必要验收，不能只写接口 |
| --- | --- | --- | --- |
| B9-01（C04/C03）生命周期协调 | 新`foundation-lifecycle`及A/I/H native events；process/realm/module/page标识；resource注册、visibility/background/lowMemory/reload策略；诊断页 | 复用ModuleScope/现native invalidate；无需业务后台服务；root绑定App/页面/模块真正生命周期 | 100次前后台/挂卸载、A/B各有网络/事件/缓存资源，退出A只清A；reload前release、低内存后新请求可用；进程重建不靠onDestroy。E2a+E3+双端E4，H E3/E5分别记录 |
| B9-02（C07）原生应用信息/安装身份 | `getAppInfo/getInstallationIdentity`与public schema；真实bundle/application版本、OS/API、locale/timeZone/screen；capability registry来源；安装ID政策/局部ReleaseHost迁移 | 现security/files可持久；尽量不加原生依赖；不使用硬件唯一ID | 重启ID稳定、环境/app域不串、损坏/重装/系统backup策略明确；rotate/缺能力字段不伪造；双端实际native值与OS对照、H真实API构建 |
| B9-03（C09）账户普通存储 | 新`foundation-storage`typed KV wrapper；app/env/module/account schema envelope、版本迁移registry、backup/journal原子commit、unsupported-version恢复；MMKV/nativeFS adapters | 复用已有Files/OS锁；先定义业务schema回退策略（读兼容/拒绝/恢复），不能无脑downgrade迁移 | A/B同key隔离、迁移前后杀进程、坏JSON/key超限/低盘/锁竞争；失败保留旧schema且可启动；旧module读新schema明确拒绝或兼容；Node真FS+双端重启E4 |
| B9-04（C07/C10）环境切换事务 | 宿主EnvCoordinator，固定compiled releasePolicy，内部allowlist UI；换代取消network/Query/image/debug，完成清理后发布新context；清理失败恢复UI | 依赖B9-01/02/05及现session/network/image接口；业务token不能写public config | development→staging两个真HTTP服务，请求、Query、图、凭证和调试计划零串域；故障/取消仍fail-closed；发行包无切换入口且拒动态endpoint；迟到响应不能更新新UI |
| B9-05（C09/C10）安全会话恢复/协调 | 扩展read/restore/subscribe和有界store操作；生产注入auth provider；宿主SecureCredentialStore、冷启动恢复策略、native图片代次与session同源；Query key/cancel/remove；cleanup失效恢复 | 可用假业务认证HTTP测试服务做真实客户端集成，接口不绑定商业登录；真实密钥读写必须调用native | 两并发401单refresh、A→B晚返回拒、logout后强杀再开匿名、密钥失效/锁屏/清理失败不激活；query/图/凭证清理实际可查，公共资产/B模块不误删；subscribe退出无残留 |
| B9-06（C11/C12）连接状态与统一网络验收 | A/I/H `getState/subscribeNetworkState`，unknown/offline/connected等原生状态、事件owner/节流；业务共享NetworkClient+native页面入口；TLS/断流/重定向server计数 | 不自动重放任务；状态只诊断、服务可达需实际请求；复用9700/9701fixture | 网络切换通知一次且dispose后无事件，connected但服务停止显示不可达；native自签TLS拒绝；RN/native正常/parse/取消同contract；非幂等POST服务器只收一次；A退出B正常 |
| B9-07（C14）共用UI套件和资源样例 | 先Screen/Button/Input/Loading/Empty/Error，再List分页刷新/Dialog/Toast；typed主题tokens、静态图/SVG/字体样例；两个独立业务bundle实际消费 | 复用模板theme/safearea和既有受控图片；分页用可控带cursor服务，未有backend时不能画假页码 | dark/default即时与重启保持、loading/empty/error/disabled/submit失败和焦点可操作；A/B独立产物含真实资源清单、离线显示字体/图标；native示例页与H adapter |
| B9-08（C15）locale/RTL/适配诊断 | locale/timeZone/number/date服务、fallback资源/持久语言；RTL切换生效边界；长文本、大字、KeyboardAvoidingView/安全区/旋转/读屏页 | 依赖B9-07基础组件；三端Intl能力真实probe，不按JS库存在假设支持 | 首版明确最小/最大屏幕与字体倍率；操作+输入+提交可达，RTL读序/返回、旋转无跳位；双端截图/结构+读屏人工记录；H无设备时只能声明构建待E5 |
| B9-09（C08/C12）传输快照启动恢复 | native upload私有snapshot/temp目录清扫、活动任务保护、容量/并发计数；任务终态/强杀恢复与FS枚举诊断 | 属上一批upload后续可靠性，不重做网络协议；只删本provider已知临时文件 | 文件上传校验中/发送中强杀→重启清残留；正在发送不误删；无完整目标暴露；低盘/预算超限可控拒绝且current/previous保持。双端实际FS，H同schema+构建 |
| B9-10（C16/C20）通用权限服务 | check/request/openSettings/恢复recheck，camera首个实际permission；各平台restricted/blocked等保留扩展；交互触发、并发合并与scope取消 | 复用scanner权限路径，但统一state不破坏扫码；root注册编译权限描述 | 未申请→允许/拒绝/blocked→设置页恢复；后台/无Activity/限制/重复调用/取消单终态；发行internal=false；模拟器permission改变可先验，相机识别仍需真机 |
| B9-11（C06/C16）插件声明与三端最小样例 | registry schema包括capability/protocol/platform/nativeDeps/permissions/config/lifecycle；输入输出验证/线程规则；Kotlin+Swift+ArkTS/C++ echo/事件插件与native/RN调用 | 复用FoundationClient/TypedEventBus/现native注册；不加不必要框架；native变更入runtime inputs | 未装/协议错/权限不足拒绝；主线程UI调用和worker任务回主线程可验证；A监听退出B继续、realm重建无重复事件；双端编译+E4，H build+待device |
| B9-12（C29）可信配置服务 | release-api或独立可自部署配置API/SQLite；schemaVersion/revision/issuedAt/expiresAt/app/env/platform/runtime/flags/disabledModules；管理CAS/RBAC/audit、读取signed envelope | 复用签名/角色/可信key；冻结new API不改旧release/download合同；与C30策略共享存储可由一个owner负责 | 真实HTTP签名/权限/环境隔离、并发CAS、同revision不同内容拒绝、TTL、发布审计、close/reopen；生产key配置启动；独立服务启动命令和备份边界，不能只注入虚拟provider |
| B9-13（C29/C05）配置客户端和停用入口 | signed verify/context/schema、maxRevision持久、last-good/default/expired策略；flags订阅；router/module入口门禁与安全reload/下次启动停用；保留内置恢复页 | 依赖B9-12/C07/真实route adapter；compiled trusted keys；持久指针采用现Files/完整性模式 | 篡改/未知key/错误app-env-runtime/乱序/失效配置不中招；cached valid/offline/default；A被禁不能新进入，正在执行不承诺即时卸载；启动/重载后实际禁用且B可用 |
| B9-14（C30）宿主二进制升级引导 | 可自部署policy API和signed客户端；minimum/recommended版本、平台/channel allowlisted URL、compat解释；可取消/可重试/mandatory离线/open失败UI；native外链adapter | 复用B9-02/12、现runtime reject；internal安装链接与公开商店渠道分开；不需商用托管 | 旧宿主零模块下载循环（server计数），平台/渠道链接错误拒绝；cancel/离线/URL无法打开仍可进恢复；相同策略不重复弹/反复下载；A/I真实链接失败+UI，H adapter/E3 |
| B9-15（C27/C31）离线健康回执队列 | 按app/env/channel/release/generation/launchId持久有界队列，去重/重试/ACK原子删除、注销/环境清理策略；与真实服务健康接口接线 | 已有真实healthy+pending路径，复用observability/Files但不要把业务日志ACK代替health ACK | 9500停止→healthy待报→杀进程→服务恢复只ACK同一launch一次；旧generation不污染新组合统计、凭证撤销不泄漏；保留期/配额/退避具体化及双端证据 |

建议优先级：第一组B9-01/02/03/05（补基座共享整合）；第二组B9-04/06/10/11（把平台行为接宿主）；并行平台组B9-12+14与客户端B9-13；UI组B9-07+08；B9-09/15补现成链路的明确可靠性缺口。C05真实混合路由、C13独立native页/两module、C25强杀恢复为同期验收工作包，不能为了新开发跳过第八批遗留。

## 验收门禁与派工边界

1. **契约门禁**：先冻结binding/schema、source of truth、scope、取消/单终态、重载/生效规则、参数默认值及范围；输入错误/能力缺失可诊断。仅contract-only不能交“实现完成”。
2. **独立实现门禁**：真实native API、真实普通/安全存储、真实自部署CLI；对功能依赖的上游事实需要核验官方固定来源。签名/环境/安装ID不能由业务输入冒充。新native输入纳入runtime fingerprint并重生成匹配清单，不能跳过旧fixture不匹配。
3. **自动门禁**：共享策略用故障注入覆盖race；服务用真实HTTP/SQLite/restart/CAS；存储用真实FS/强杀/锁窗口；app严格typed ESLint/tsc。每套标E2a或E2b，未知provider例外不能静默fallback。
4. **构建门禁**：Android最终Release APK、iOS签名模拟器Release、H最新unsigned/signed HAP分别hash与解包；“源码无报错”“某个Kotlin task过”只保留E3局部范围。证书/真实凭证不能入仓或日志。
5. **运行门禁**：明确平台、系统、ABI、签名、internal/release、APK/HAP/app hash、设备/模拟器、服务端口和fixture；动作前后OS状态/FS/request计数+截图/结构支持结果。loaded/healthy/ready label必须有实际事件来源。
6. **故障与重启门禁**：切账户/环境/realm、迟到回调、初始化失败、断流、低盘、key/schema损坏、进程死亡；公共制品/current/previous/另一模块资源保留。低内存缓存预算不是应用RSS，必要时另取OS内存基线。
7. **最终平台门禁**：真机相机/权限、锁屏密钥、读屏、大字/屏幕、网络切换、商用签名/渠道及H设备，不用模拟器替代。缺设备保持未验收，继续可独立实现与构建。

拆分时避免公共文件多owner：生命周期/会话/环境由一个客户端owner先冻结协调协议；存储独立package/native文件；权限/registry独立package/native文件；C29/30服务route/DB由同一平台owner；UI/locale独立components/package；root集中注册工程、ModuleLab/App/模块入口、runtime指纹与总看板。本审计未派生任务、未改上述待开发工作包实现；紧急图片注册修复单独记录。

## 除第九批外仍需保留的最终任务

- C33/C34：真实自建CI+生成/rename/env CLI，独立目录第二App三端构建/签名/模块发布；不能继续只堆本地脚本而不编排运行。
- C32：实际原生crash/卡顿/JS-Hermes定位与原生symbols工具链；现telemetry收JSON/archive不是采集实现。
- C35：真实S3产品部署验收、TLS/IAM、DB与对象同步备份恢复、secret轮换撤销、容量/孤儿/保留期；本机daemon不可达不阻断编写迁移/恢复检查工具，但不能填写部署通过。既有mock条件PUT不等于厂商条件PUT。
- H01—H08：补缺公共provider、固定正式目标/签名和依赖矩阵、签名设备端执行全部公共用例；shared JS测试或unsignedHAP不会解除设备门禁。
- C36：将每条强制用例绑定实际结果/失败/未验与artifact；全量36C/8H只有完整消费者和三端门禁齐备才结项，不给主机测试或文件数量设“完成率”。

审计局限：这是一轮源码/报告/日志核查及只读环境探测，未重跑全部自动测试、未在本轮操作UI或制造故障；没有把最新构建当新增设备证据。后续root第八批实测和新源码会改变局部证据，以可定位实际结果补充本报告，保持原总清单范围。
