# NativeSession 接入

R27 接入坐标以归档 [BOM](BOM.md) 为准；当前公开 API／可信初始化见[@foundation/native-session README](../../packages/foundation-native-session/README.md)。历史构建与运行段落只保留其原版本和资格，不自动作为 R27 全平台通过。

`@foundation/native-session` 提供 Android、iOS、HarmonyOS 的原生 Session owner；`@foundation/session` 提供公开协调器、恢复和清理适配器。精确配套版本按当前 [BOM](BOM.md) 安装，开发分支的后续修复不能视为已进入封存 SDK。宿主通过版本依赖引用库，只保留可信初始化、应用配置和模块目录 IO 适配。当前测试结果和系统运行范围见[测试报告](testing-report.md)。

## 依赖与公开接口

原生包没有 JavaScript 根入口。Android 使用 Gradle library，iOS 使用 `FoundationNativeSession` Pod，Harmony 使用独立 HAR。npm 依赖固定配套 NativeBoot、NativeStorage、NativeHTTP、NativeSecurity 和 NativeFiles；具体坐标由发布包依赖及 BOM 共同约束，不能自行混配。Harmony HAR 单独依赖 RNOH 与 NativeBoot，不存在 NativeStorage HAR。各端消费者应按平台实际依赖安装，不能从 npm 版本推断 HAR 已发布到远端。

本文 V2 和历史锁序按对应接口保留；当前 Source3 业务路径以已发布包 README／公开声明为准，不以 V2 示例替代。

RN模块为`FoundationSession`。V2基本接口的四个方法是 `getCapabilities`、`attach`、`execute`、`inspect`。这些V2方法的wire为`protocolVersion: 2`；Source3原生常量与新增生命周期／域方法由安装版本提供，使用`@foundation/session/host-v3`并严格检查能力，不在V3失败后退回V2。完整类型见 [Session 声明](api/session.api.d.ts)。`execute` 接受 begin、acknowledgeCleanup、commit、beginRefresh、commitRefresh、fail。每个操作绑定 installation、bootId、realmId、environment、generation、revision。结果未知时查询原 operationId 的持久回执，不能换 ID 重做提交。

network、query、images、debug、storage 五个域的真实清理完成后，协调器才能确认新身份。回执不保存 token 或候选凭证。原生权限、密钥与围栏不能通过安装 JS 包或返回模拟 capability 获得。

## 宿主初始化

新建薄壳使用 BOM 中的 `@foundation/native-consumer` 版本，并指定 `--base foundation`。省略该参数生成的是 Connectivity 示例，不包含 Session 初始化。Android Foundation 模板显式配置 `:foundation-native-storage`、`:foundation-native-boot`、`:foundation-native-http`、`:foundation-native-session` 等 Gradle project，目录指向已安装 npm 包；相应包的 Android autolinking 关闭，RN package 只手工注册一次。已有宿主接入也需保持这些 canonical project 名称；不要同时保留 RN 自动生成的另一份同库 project。iOS 使用正常 Pod 发现。

Android 在 `MainApplication` 的 RN 初始化前调用 `FoundationSessionHost.configure(SessionHostConfiguration(...))`，再配置并启动 Boot。配置包含签名构建中的 applicationId、internalHost、candidateKeyProviderEnabled、candidateKeySigningPolicyHash 和 `SessionModuleStoragePort`。该 port 提供真实模块目录独占锁与 legacy inventory 校验；目录不为空时不能虚报空清单。Boot preflight 调用 `FoundationSessionHost.preBootCheck(context)`。HTTP 通过公开 `FoundationSessionHttpService` 接入。只注册一个 `FoundationSessionPackage`，不要同时启用自动链接和手工重复注册。

iOS 在 Boot 之前创建 `FoundationSessionHostConfiguration`，调用 `FoundationSessionConfigureHost`。实现 `FoundationSessionModuleStoragePort` 的真实 `withExclusiveLock`、`validateDebugInventory`；签名 Info 配置和主 Bundle 身份仍由原生代码读取。使用 `FoundationSessionNativeServices.h` 给 HTTP 等能力注入受限服务，不公开私有 Store。实现头保持在库内同一编译单元，不能再将旧宿主 Session.mm 加入 PBX 编译。

Harmony 的 Ability 在 RN 启动前 `await BootCoordinator.begin(context)`；recoveryRequired 时进入恢复页。随后 `SessionService.initialize(context, 'production')`，ETS 与 C++ 分别注册唯一 Session Package。HTTP 构造器第四个参数接收 `NativeSessionAccess`：assertAvailable、withFence、retireIdentity 均委托实际 SessionService。Image、Debug 通过 native-only 锁内身份回调接入；JS 不能替换这些可信 provider。原生接线示例在主工程 `HostSessionService.ets`、`PackageProvider.ets`、`BaseAbility.ets`；生成器 `--base foundation` 生成相同边界的薄壳适配。

## 持久化与锁

Android／iOS 的原有目录、安装标记、系统密钥身份、AAD、密封格式、WAL、水位、candidate witness、恢复顺序与 HTTP ABI 保留。Android 将完整 owner 迁到 `org.foundation.session`；iOS 将实现和必要头归入独立 Pod。主宿主保留应用配置和文件端口，不再编译第二份 owner。

普通事务保留 Boot → Session。Debug 身份准备的历史顺序按平台保留：Android Boot → ModuleStorage → Session；iOS ModuleStorage → Boot → Session。不得为了外观一致改变锁序。已有平台间的 attach、编码和 gate 阈值差异也未借抽库统一。

Harmony 使用私有 `foundation-session-v2` 数据域、安装标记、HUKS AES-GCM 密封、受保护的序号／密文摘要水位、prepare WAL 和 OS 文件锁。配套 NativeBoot 的 `withSessionGate` 在认证 Boot 账本、校验 bootId 后，持有同一个 queue／ledger.lock，直到原生异步事务结束；可信 callback 不得重入 Boot。Session 再持有自己的事务锁；网络只在授权派发及结果发布时进入围栏，等待远端响应时释放事务锁。

Harmony 系统能力要求包含 API 23 的 HUKS alias 查询；不满足时明确拒绝。Harmony当前未交付与移动Source3等价的业务reducer；Android／iOS已提供Source3实现及受控系统验证。各端应读取原生声明和当前测试范围，不能据恢复检查或JS返回值伪造schema3就绪。平台保护水位不等于硬件断电或完整设备备份回滚保证。

## 版本升级和排障

先升级匹配的公开依赖与 HAR，再通过正常原生构建产生新宿主。不要复制 Session 实现到 App、换目录或清空旧记录。已签发的旧制品继续使用原归档；本轮新原生接口采用新版本，不覆盖已封存旧版本。

开发分支的 V3 embedded 域登记使用独立的原生私有事务类型，将 head 和登记记录一次持久化；旧类型继续按原有 head-only 语义恢复，不重解释旧 WAL。旧、新加密 WAL 的进程中断与冷恢复已在明确系统端口下验证，端上资格仍以对应安装包的报告为准。这些修复随各NativeSession版本交付，以所用SDK的BOM／变更记录为准；旧原生二进制不认识新事务类型，回退前应先由支持该类型的宿主完成待恢复事务。

- `E_SESSION_HOST_NOT_CONFIGURED`：初始化晚于首次 Session 使用，修正宿主启动顺序。
- `E_SESSION_UNAVAILABLE`：缺失原生 provider、未 attach、恢复或能力准入失败；不能退回无围栏请求。
- cleanup pending：读取原操作回执，恢复同一五域清理；不要直接 ACK。
- `restart-required`：当前 realm 已执行旧身份模块，关闭并通过受控宿主重启，不原地复用。
- 签名、密封或水位不一致：保留记录并进入恢复，不能用新 key 或匿名成功掩盖。

NativeSession `.1` 修复 Harmony 文件锁争用错误码的重试和异常路径文件描述符关闭，保留原持久化格式与密钥身份。原生端口测试及 Harmony 独立薄壳 HUKS／首次／冷启动已实际执行；Android／iOS 独立薄壳结果、历史安装迁移和真机边界统一以[测试报告](testing-report.md)为准。长期包源和远端 runner 按用户要求暂不部署。
