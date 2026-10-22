# B9-02 / C07 原生应用信息

2026-10-18 当前接续：[鸿蒙 AppInfo 锁修复与 R6](harmony-app-info-lock-root-validation.md)已精确合入，18/18 主机反例与官方双 ABI 构建通过；实际 API23 Main 同包基础诊断/首次/冷启/前后台恢复通过。Main默认关闭base未正向调用getInfo；独立r3探针已实际getInfo读取稳定、同安装新PID冷持久化与私有HUKS策略恢复通过，见[专项](harmony-h19-a-private-policy-device-root-validation.md)。下文保留原批次范围。

2026-10-14。本包提供 `FoundationAppInfo.getInfo({protocolVersion:1})`，返回严格 schemaVersion 1，字段为 appId、hostVersion、buildId、platform、systemVersion、apiVersion、language、timeZone、screen(width/height/scale)、installationId。协议不支持返回 E_UNSUPPORTED，系统/存储失败返回 E_APP_INFO；共享 adapter 将错误净化为 unsupported/native-unavailable/invalid-native-info。

Android 取 PackageManager 的包名/versionName/longVersionCode，Build.VERSION 系统版本/API，Resources 当前 locale/displayMetrics，TimeZone 当前时区。屏幕 width/height 为资源显示区域逻辑单位（px/density），不保证等于应用窗口/安全区域。iOS 取实际 Bundle 标识/version/build，UIDevice 系统版本、首选语言、系统时区和 UIScreen 的 point bounds/scale；iOS 没有 Android 式整数 API level，apiVersion 明确映射为系统版本字符串，不伪造 API 编号。每次调用重新读取可变化的系统信息；这是快照，不是旋转/语言变化订阅。主屏幕信息不替代窗口尺寸或 safe-area。

共享 `createAppInfoProvider(native, {runtimeId,capabilities})` 捕获绑定，验证协议、字段、平台、字符串边界、屏幕值和随机标识。返回 `{appInfo,installationId}`；appInfo 经现有 foundation-environment.validateAppInfo 验证。runtimeId 和 capabilities 必须来自宿主可信构建/registry，由组装方提供，provider不伪造 runtime 指纹，也不把 JS 输入当 native 支持声明。此映射保持既有 AppInfo strict schema 不变。

安装标识为独立随机 UUID 去连字符的32位小写hex，不使用 IDFA、IMEI、ANDROID_ID、厂商标识、硬件序列号或账户ID。Android 位于 noBackupFilesDir/foundation-app-info；iOS 位于 Application Support/foundation-app-info 并设置 NSURLIsExcludedFromBackupKey。升级和进程/RN重载保留；卸载/清应用数据后重新生成；备份恢复不承诺保留、通常生成新值；不得用作认证凭证或跨应用跟踪。正常 iOS 容器 UUID 迁移保留文件，因此不将路径绑定到 ID。它不与 BootLedger 安装标记或 ReleaseHost 旧匿名ID自动合并；迁移/服务端采用由root组装决定。

两端使用受控私有目录、原生OS文件锁（3秒有界）、禁止符号链接、固定32字节校验、临时文件 fsync 和原子发布、目录 fsync。损坏既有标识拒绝读取而非静默重置。iOS 创建以 link 禁止覆盖，Android在锁内atomic move；目录不在 FoundationFiles 公开root内。标识文件不是密码，但权限仅应用私有；无默认reset API。

验证：共享 adapter 3项注入契约测试（真实provider设备行为待root验证）；Android compileReleaseKotlin通过，日志 /tmp/foundation-app-info-android.log；iOS使用实际Xcode FoundationBoot.mm编译命令/SDK/header flags替换源码做clang -fsyntax-only，退出0，日志 /tmp/foundation-app-info-ios-syntax.log。新增iOS文件尚待root加入PBX，Android package尚待root注册；本报告不把语法检查计作已链接或设备运行。Harmony未实现，不改动已验证H07 baseline与fixture。

待root接线：Android MainApplication添加FoundationAppInfoPackage；iOS PBX增加FoundationAppInfo.mm；可信registry登记 app-info.v1；诊断调用 adapter，验证值对照实际系统、重启/更新ID不变、清数据/卸载ID变化、损坏failclosed、协议拒绝。备份/恢复边界需独立设备门禁，不由模拟器升级推导。

## Root 第九批运行验收

前述“尚待注册/运行”是初次交付历史状态。本批已完成MainApplication与实际iOS PBX注册、完整Release编译/安装，并列为BootHost必需任务。Android/iOS真实core各22检查通过；新进程安装ID摘要相同，普通存储计数0→1。字段与真实Android14/API34、iOS26.5、实际包名/Bundle及build1对照；AndroidResources显示区域与wm物理屏幕分别记录，不混同。证据与剩余环境/安装/损坏/备份门禁见[第九批主验收](../development-progress.md#第九批分工与验收)。Harmonyprovider/v4源码与构建已交付，设备未验，见[harmony-host-services](harmony-host-services.md)。
