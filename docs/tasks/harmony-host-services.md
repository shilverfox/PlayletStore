# B9 鸿蒙应用信息和生命周期

2026-10-14。新增 `FoundationHostServices.ets`，在ArkTS FoundationPackage和C++ ArkTSTurboModule方法表注册 FoundationAppInfo/FoundationLifecycle。保留现有Boot/HUKS ledger schema和恢复逻辑，不迁移Boot文件，不改变metro-js共享base+A/B方案，不宣称Re.Pack MF支持。

FoundationAppInfo.getInfo({protocolVersion:1})提供与共享包一致schemaVersion1结构：bundleManager真实name/versionName/versionCode，deviceInfo.osFullName/sdkApiVersion，i18n.System系统语言、TimeZone.getID，以及display默认屏幕逻辑尺寸(width/densityPixels,height/densityPixels)/scale。无硬件ID、序列号或广告ID。安装身份为随机UUID去横线32hex，位于filesDir/foundation-app-info，受控私有目录不属于FoundationFiles公开root；文件锁3秒、NOFOLLOW检查、固定长度验证、temp fsync/rename/目录fsync，坏文件失败不重置。正常更新保留，卸载清数据重置；本工程未配置独立BackupExtension排除清单，所以系统备份/恢复若覆盖filesDir可能保留该ID，不能声称与A/I no-backup语义完全一致，此项保留为平台备份策略门禁。它不是认证凭证，不关联Boot安装身份。

FoundationLifecycle.getSnapshot({protocolVersion:1})和FoundationLifecycle NativeEventEmitter事件结构沿用共享契约。processId进程随机，realmId每TurboModule随机，sequence每实例递增。EntryAbility与ModulesAbility的真实onForeground/onBackground驱动前台ability集合，A退后台但B仍前台不误发background；onMemoryLevel发lowMemory。原生__onDestroy__立即closed并移除listener，之后拒绝snapshot且不向旧realm发事件。默认inactive表示尚未收到Ability可见性回调；具体系统启动回调顺序待设备验证。屏幕/locale为调用时快照，非自动变化订阅。

HostServices.js组合实际共享LifecycleCoordinator、createAppInfoProvider和NativeEventEmitter。modules/base.js在编译可信host-config.enabled时建立、显示生命周期并读取校验信息，unmount清理；runtimeId/capabilities只能从编译可信配置输入，默认disabled且空runtimeId不伪造。native新增改变runtime指纹，旧v3内部fixture是历史证据，不应拿其runtimeId运行这次HAP；root后续生成新可信fixture。此次没有重签或覆盖历史.debug-fixture-v3。

验证分层：

- 主机契约：tooling/host-services.test.cjs读取实际ArkTS源，剥离类型并注入RNOH事件接收器，2测试通过，覆盖双Ability可见性/不同realm/顺序号/注销/协议拒绝；不是Harmony设备事件证明。
- 构建：DevEco/API24/RNOH0.84.4实际ArkTS+C++编译；最终BUILD SUCCESSFUL 14.642s，日志/tmp/harmony-host-services-final.log。共享base/A/B重新构建通过，日志/tmp/harmony-host-services-bundle.log。
- 制品：verify-artifact.py与verify-modules-hap.py通过，报告/tmp/harmony-host-services-artifact.json、/tmp/harmony-host-services-modules.json；unsigned HAP双ABI。
- 设备：hdc list targets为[Empty]。应用信息真值、身份升级/卸载/备份边界、前后台/低内存与真实事件交付未验收。

剩余：平台备份排除政策、同源安装ID文件故障/锁设备测试、真实Ability销毁顺序、shared-base可信配置启用后的Host展示和resource绑定、重新生成可信runtime/HAP fixture，均不能由此次编译推导通过。

## v4可信内部制品

2026-10-14 独立输出 `apps/harmony/.debug-fixture-v4`。复用既有generator，新增HostServices.js、foundation-app-info/lifecycle/environment源码至baseline显式sharedDependencies；实际Metro graph/native源码/SDK/HAR与构建flag继续参与，未沿用v3 runtime。两轮固定点完成，native构建后再次计算指纹一致。P256私钥仅生成进程内持有，未落盘。默认host-config恢复enabled:false，旧v3目录未覆盖。

- runtimeId：`harmony:sha256:0a6a6890329e78c6d52cff0c5e8cef76d52de860906a29306bdd347ae643b541`
- basePackageFingerprint：`22b734806fc975437f14bbf0db381c420e422c426a9562121aecbf6d0b6d1d39`
- artifactId：`sha256:f84e9cc9ba011731b8b34a9ac089730ca48a6608d02a4d8deca68d184443a63d`
- unsigned HAP：78,968,561 bytes，SHA256 `7efb6b2c2b10fb8cca6059f08db31c79dbb79598831681140063630e81b05700`
- base 1,431,728 bytes，A/B各1,083 bytes；完整SHA见report.json/signed-artifact.json，不以文件名代替库存验收。

独立verify-debug-fixture验签/manifest目录库存/host兼容/session/runtime/HAP digest通过；真实HAP解包与独立host-config、base/A/B逐字节比对通过；5种篡改（模块字节、签名manifest、信任origin、runtime descriptor、session runtime）均拒绝；runtime-baseline纯验证通过，覆盖固定点、自引用排除、精确信任digest、源码与flag变更敏感性。服务端可读v4 session-host.json与public/harmony树；9100/9300协议不变，session TTL/ID仍由服务端生成。

hdc仍[Empty]，deviceGate:false；此制品证明E3构建/签名/库存，不证明鸿蒙信息provider、Lifecycle通知或模块健康ACK在设备运行。备份排除策略缺口沿用上文。

## B10后续：备份策略明确禁用

审计本机API24声明`@ohos.application.BackupExtensionAbility.d.ts`确认BackupExtensionAbility及onBackup/onRestore为真实可编译接口。官方OpenHarmony文档明确allowToBackupRestore=false禁止备份恢复，fullBackupOnly=true将恢复落在临时目录而不是直接覆盖现有路径：[应用接入数据备份恢复](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/file-management/app-file-backup-extension.md)。未依赖第三方博客或把Android allowBackup套入Harmony。

采用当前最小可验证政策：整个宿主暂不支持系统应用数据备份/恢复，而非声称已实现跨设备安装身份/会话迁移。新增非导出FoundationBackup扩展，metadata绑定foundation_backup.json，明确allowToBackupRestore:false。fullBackupOnly:true作为防意外覆盖的额外配置；回调拒绝执行，不导出数据、不删除安装ID/Boot账本、不清HUKS key、不自动恢复登录。配置禁用才是主边界，不能将onRestore抛错当成能够撤销已发生外部文件覆盖的保证。

因此安装身份/加密账本/未来Session持久状态均不纳入此官方框架备份。若未来开启备份，应先设计普通业务数据白名单、明确排除安装material/Boot/session/token/module指针等，再单独设计恢复后重新认证与代次失效；当前不提供“备份恢复成功”能力声明。手工拷贝、root、厂商迁移绕过官方框架不在此配置的可证明范围；有密文无设备密钥仍按现有HUKS校验失败关闭，未修改旧schema或加重置后门。

实际DevEco编译成功15.991s，日志/tmp/harmony-backup-build.log；tooling/verify-backup-policy.py解包真实unsigned HAP，验证编译module.json中非导出backup扩展及内嵌profile两个禁止/隔离字段，通过。没有设备备份/恢复执行证据。只改Harmony扩展/配置/专项校验和本报告；未重算/修改runtime manifests、B10/v4可信fixture、9100/9300服务，旧v4保留历史证据；未来Root整合此源码必须生成新版本指纹。

## v5备份策略可信制品冻结

独立目录`apps/harmony/.debug-fixture-v5`。baseline新增resources/base/profile显式输入；BackupExtension源码与module.json5原本已由nativeDependencies覆盖。本轮同时增强verify-backup-policy.py：可指定冻结HAP路径，并检查编译metadata中ohos.extension.backup绑定foundation_backup且resourceId为有效整数、srcEntry对应FoundationBackup、type=backup/exported=false。generator将该校验纳入实际HAP构建后的必需门禁及报告，不仅比较源配置。

runtimeId `harmony:sha256:1b79869604802e943fa6d4b5755cca6dd1c4a08fea3f95fa883aa8ce5304984c`；basePackageFingerprint `53e537c7ca08ca7c1359f269afab781d472279e04635c2fa2b54d835b18923c5`；artifactId `sha256:14a5aac15ae3bc38b431ed0fd14d2f9ab3c7a42d0ebe2a7d5fd09940b6517c9c`。

HAP 78,971,035 bytes，SHA256 `67bb73f2540277ac3a4a653d73c3c242ab785a1234f52834dd88dd20179f589a`。两轮固定点、native构建后基线一致、独立签名/全部文件库存/兼容/session校验、HAP信任配置及base/A/B逐字节比对、编译备份profile资源绑定校验通过。5项真实篡改拒绝及runtime-baseline测试通过。默认host-config恢复disabled；v1—v4和当前9100/9300未修改。

本轮仅更新三个Harmony tooling文件、生成独立v5目录及本报告，未修改A/I/B10fixture或主看板。hdc仍Empty，deviceGate=false；不声称设备备份/恢复或模块健康运行通过。完整证据位于v5内report/runtime-baseline/signed-artifact/各校验日志；生成总日志/tmp/harmony-fixture-v5.log。

## v6 网络状态与权限可信制品冻结

独立输出 `/Users/lee/workshop/ai/PlayletStore/apps/harmony/.debug-fixture-v6`，保留 v1–v5 历史。本轮无需修改 generator/baseline：其 nativeDependencies 已包含当前 FoundationConnectivity.ets、ArkTS/C++ 注册、module.json5 的 GET_NETWORK_INFO 权限及 BackupExtension/profile。未修改 A/I、宿主、服务或根总进度。

- runtime：`harmony:sha256:23e34ca94d9427f1a4553eefdbc46fe2a1333eaecdfcb634f9c9b4f6e069b867`
- base fingerprint：`7a2fdf5f19e900c605a814fdff3e3d418f58667547745a5ee0386eae724560b6`
- artifact：`sha256:432586e621d385aeb668e89e6000342629ccc70c904cb8e70946151bd3eb13d7`
- unsigned HAP：78,996,181 字节；SHA256 `7a66e3b3d291b511f2bdfa826d8cb3ec6acb645a8791aa61470501947dd59105`。

真实 Metro base+A+B 两轮固定点、native 编译后 baseline 一致；完整文件大小/SHA 库存与 host compatibility 通过，临时 P256 私钥仅在生成进程内，artifact manifest 已签名（HAP 本身无签名）。独立验签/信任配置/session/runtime 验证、HAP 内 exact config 与 base/A/B 字节比对、五种篡改拒绝、baseline 回归通过。connectivity-exact-validation.json 额外核对实际 HAP 编译 module.json 含 GET_NETWORK_INFO，以及 baseline 含 provider 与 backup profile；backup-exact-validation.log 验证实际 HAP 的非导出扩展/metadata resourceId/profile 禁备份恢复绑定。

证据在该目录的 report.json、runtime-baseline.json、signed-artifact.json、internal-unsigned.hap、generation.log、internal-hap.log、independent-validation.log、tamper-validation.log、baseline-validation.log、hap-exact-validation.log、backup-exact-validation.log、connectivity-exact-validation.json。默认 modules/host-config.json 已恢复 enabled:false；生成 rawfile 内容已还原。hdc list targets 为 Empty（device-targets.log）；deviceGate=false，不声称鸿蒙多 bundle、网络状态、备份或健康 ACK 已在设备运行。

## B12 原生权限与发行渠道 provider 整合

2026-10-15：Harmony `FoundationPackage.ets` factory 与 `FoundationPackage.h` C++ delegate/methodMap 已注册 `FoundationAppStore.openAppStore`（异步、1 参数）。C16 `FoundationPermissions` 和 scanner broker 的既有注册继续保留。新 provider 使用 `UITurboModule` 的实际 UIAbilityContext，检查宿主前台状态、当前具体 Ability 与自身 bundle；默认编译 targets 为空，合法请求明确拒绝 `E_UNSUPPORTED`，不打开泛外链、不猜测公开 AppGallery ID。

真实 API24 ArkTS/C++ 全 HAP 编译通过：`apps/harmony/research/b12/app-store-build.log`；本次初步 unsigned HAP 为 79,039,704 字节、SHA256 `c452e5586d6bbba35129edfd75d3b787764634f05f921b9675d433a68931bedc`，制品检查见同目录 `app-store-hap-validation.json`。这仅是接线编译截点，不能复用 v6 runtime 或当作 v7 可信发布。

`tooling/app-store.test.cjs` 在主机执行实际 ETS 源码去类型后的 guard/lifecycle，4/4 通过：空表/非法参数、完整编译 scope/URI/实际前台 Ability、物理 busy 直到注入 completion、destroy 后拒绝迟到完成，另有双 registry/methodMap 源码断言。注入的 `openLink` 只证明应用代码分支，不证明 Harmony OS 接受打开、页面加载或安装成功。

`tooling/runtime-baseline.cjs` 现自动收集全部 `packages/foundation-*/src`，新增 SDK 不再依赖手工补表；image/permissions/app-upgrade/connectivity/session 均纳入共享输入。baseline 回归用临时真实文件证明修改与新增 SDK 变化进入实际输入库存/digest，拒绝源码 symlink；未修改其他 agent 正在开发的真实 SDK 文件。`tooling/verify-capability-inputs.py <fixture>` 可独立比对冻结 baseline 当前 native/shared SHA，并读取实际 HAP 编译的 CAMERA/INTERNET/GET_NETWORK_INFO、双 Ability 相机场景与非导出 BackupExtension。它不报告设备行为。

`hdc list targets` 当前 `[Empty]`，证据 `apps/harmony/research/b12/device-targets.log`，deviceGate=false。待共享源码冻结后生成独立 `.debug-fixture-v7`，保持 v1–v6 历史，不将初步构建错误标记为可信 fixture 或设备验收。

### B12 v7 可信制品验收截点

Root 通知共享 SDK 冻结后，已生成独立 `apps/harmony/.debug-fixture-v7`；原 v1–v6 未覆写，v6 独立验签/库存复查仍通过。v7 的自动 shared inventory 包含全部 24 个 foundation SDK、56 个 src 文件，关键 native 输入含当前 Image、Permissions、AppStore/空 targets、Connectivity、双 registry、module.json5、BackupExtension 与禁备份恢复 profile。Metro 基座图、全部 SDK 库存均受身份绑定；build/rawfile/测试制品未进入 SDK src 自动库存，InternalBuild 按显式 buildIntent 归一化，避免构建自循环。

- runtime：`harmony:sha256:48468c9f342b6d2a8fe9d339de796408a564d27f535c8385c172c40ed34ff220`
- base fingerprint：`063ce59c8c6a72928c41994ee1cfe315a0c347c2070913bbf1e005287181ba8d`
- artifact：`sha256:37a011a1bad8df00a7c7e5496d2c0384dc59e4dbad23f47f70448c94f2900739`
- unsigned HAP：79,044,486 字节；SHA256 `8ce47b4fe73cfe05becf93a32d02b4fc9f3900b7dcae38ab350e71e18268c119`。

真实 Metro main/base+A+B、两轮固定点、API24 ArkTS/C++ 全 HAP 构建后 baseline 一致。临时 P256 私钥未持久化，签名的是 artifact envelope，HAP 本身无签名。独立验签/manifest 全文件大小与 SHA 库存/host compatibility/session 绑定、五类篡改拒绝、HAP 内 exact trusted config 和 base/A/B 字节、编译权限 CAMERA/INTERNET/GET_NETWORK_INFO、CAMERA 的 EntryAbility/ModulesAbility inuse 场景、非导出 BackupExtension 的 profile resourceId 绑定及禁备份恢复值，全部通过。`capability-input-validation.json` 另独立核对当前全部 24 个 SDK 库存/56 源文件与 10 个关键 native 输入 SHA，防生成后源码偏离当前记录。

证据位于 v7 的 `report.json`、`runtime-baseline.json`、`generation.log`、`internal-hap.log`、`independent-validation.log`、`tamper-validation.log`、`baseline-validation.log`、`hap-exact-validation.log`、`backup-exact-validation.log`、`backup-exact-validation-independent.log`、`capability-input-validation.json`、`app-store-guard-tests.log`、`device-targets.log`。生成后默认 `modules/host-config.json` 已恢复 enabled:false，rawfile 已还原，AppStore targets 仍为空。

- [x] AppStore ArkTS/C++ 注册和 API24 真实编译。
- [x] 当前 SDK/native 输入的新身份与固定点，无 build 自循环。
- [x] 独立签名/库存/五类篡改/HAP 精确字节/权限/备份绑定验收。
- [x] 真实 ETS 空表/前台/scope/busy/destroy 主机分支检查（不当作 OS 操作）。
- [ ] Harmony 设备扫码、权限弹窗/设置、AppStore 链接、图片会话清理/断网转换与实际模块健康运行：`hdc list targets` 为 `[Empty]`，deviceGate=false，未冒认为设备验收。
