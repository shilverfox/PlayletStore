# Session Lite：第0阶段设计与影响清单

基线：codex/remediation-1 @ da51bbbc（2026-11-04）。本阶段只读调查；本文中的接口、阈值、增删行均为拟议设计，未实施、未性能达标。范围Android/iOS；Harmony仅列影响。逐文件表是实施审查清单，删除必须先解除实际引用，不能按文件名直接批量删。

## 0. 用户决定（2026-11-04，已批准）

| 事项 | 决定 |
| --- | --- |
| 方案 | 按本文推荐批准 |
| 旧数据迁移 | **不做**。不写V2/V3迁移reader；Lite文件不存在时一律生成新installation、匿名、generation=0，并以pendingCleanup全域清理；用户重新登录一次。§5迁移表与附录中“迁移期保留/迁移reader”条目作废，相关旧代码在切换阶段直接删除 |
| 降低保证 | 接受：无逐域账本、防回滚floor、持久operation receipt |
| 旧版回滚 | 接受：Lite启用后回到旧版本需重新登录 |
| 多进程/App Group/多RN surface | 本轮不支持，显式单进程 |
| 同账号重新登录 | 算身份变化，generation+1 |
| 安装重置 | 新installation+全域清理，外部用户文件不删 |
| ≤1秒口径 | API34模拟器、Production包、嵌入bundle、10–20轮中位数；远程模块下载不计入；pendingCleanup重做单独报告 |
| Boot | 每个状态事件一次原子写（begin、health至少两次） |
| Harmony | 本轮不做，新BOM只覆盖Android/iOS |

以下正文中凡与本节冲突处，以本节为准。

## 1. 当前启动链与实测依据

| 层 | Android | iOS | 顺序/日志 |
| --- | --- | --- | --- |
| 原生启动 | MainApplication.kt:138配置Session；139–155 guard/4owner/Boot配置；159 beginHostBoot；160 loadReactNative | 实际文件名是AppDelegade.swift:125–145，SessionHostAdapter.configure→BootHostAdapter→Image/Network等→beginHostBoot；Scene:62 startReactNative | 都在RN业务初始化前；Boot配置带Session preflight |
| Boot耦合 | native-boot/FoundationBootLedger.kt:266–285 locked内preflight；:442 withSessionGate | native-boot/FoundationBoot.mm:37–51 preflight；:541 BootLocked；:659 withSessionGate | Session操作还会持Boot锁，存在锁序与重复检查成本 |
| JS原生门禁 | apps/mobile/src/foundation/BootHostRuntime.tsx:283 boot.attach→:286 initialize；:433再attach、:436 markHostReady→:446 bootstrapSession | 同一JS链 | host-health确认目前早于业务Session ready，不能直接作为新性能ready |
| Session恢复 | host-session-bootstrap-runtime.ts:35–85→host-session-platform-runtime.ts→@foundation/session/fenced-v2.ts:562–625 capabilities/lifecycle negotiate→native.attach→lifecycle.ensure | 同一JS，原生FoundationSession.mm:1305起；ResourceAuthorityV3Internal.h:248 | 必须完成ensure、域清理/准入后才返回可用resources |
| 资源服务绑定 | host-v3.ts:300起bind；BootHostRuntime.tsx:232 setServices、:244 ready文字 | 同一JS | ProductionApp.tsx:40 Application ready仅渲染文字，尚无统一原生单调时钟ready标记 |

核心放大路径：Android ResourceAuthorityV3.kt:274/296→AttachV3.kt:1441 commitDomainFact、:1476 commitBusiness→recoverPendingExact/authorized/WAL；iOS ResourceAuthorityV3Internal.h:248→AttachV3.h:1041。源码路径均在packages/foundation-native-session内。用户提供的每次启动约12笔提交是业务解释，不能把重复内部计数直接当成独立提交数。

R27证据：artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r27/device-logcat.log。:7展示RAW_DECRYPT/SOURCE_BINDING/ATTACH_PROOF/ATTACH_OPEN/ATTACH_PEAK/ATTACH_WAL_COMMIT嵌套计数；:2236附近含STORAGE_ADMISSION_FACT，:2239的PERFORM约34.27秒。日志含PID3029与11424的多轮观测，最后PID计时跨度约517.9秒；该文件未检出独立ready/Activity START标记，**465秒采用Claude已提供的冷启动测量结论，尚不能仅凭此文件独立复算ready耗时**。所有inclusive计时禁止相加。用户给出的241次解密等是某次提交样本，不是所有提交固定次数。

进程调查：仓库Android manifests未发现android:process/isolatedProcess/multiprocess声明；当前宿主呈单进程。实施前须检查合并后的Production manifest及消费者App/extensions；库不能替所有接入方保证单进程。Lite默认单进程owner，第二进程访问明确拒绝；真有业务需要才新增跨进程store+失效通知，不能只加文件锁而继续读旧内存缓存。iOS需确认是否有共享App Group/extension，当前未见该接入，不承诺支持。

## 2. 简化边界与保留原则

| 保留 | 从常规运行删除 | 暂只供迁移 |
| --- | --- | --- |
| AES-GCM、原子落盘、身份切换门控、真实认证、请求取消与物理drain、幂等清理、过期realm拒绝 | 每启动持久化boot/realm、逐域admission/cleanup事实、Session业务WAL/多floor/witness/proof、反复解密绑定 | 旧V2/V3 reader、必要旧WAL恢复与candidate/Keychain读取，完全独立模块，禁止正常启动再次进入 |
| 模块签名/TTL/依赖图、Hot Update回退/坏模块黑名单、Inbox自身可靠性 | Session对Boot锁的依赖、各域对Session持久化事实提交 | 旧network-legacy composite只为读取旧凭据，不继续生产新composite |

**不顺带删除Inbox WAL、通用metadata原子写、HTTP身份校验或模块签名。**可删除的是Session旧状态机，不是名称里有WAL/fence的全部基础设施。文件级清单见附录A，每行给当前行数、最终估算与动作；迁移过渡期会暂增代码，不能据最终净减省略迁移成本。

## 3. 新状态、存储与原生API

### 3.1 持久化格式（提议schema=4 / protocol=4）
状态明文严格JSON：
    {schema:4, installation:"随机128bit或更强安装ID", environment:"production",
     generation:0, accountId:null, credentials:null, expiresAt:null, pendingCleanup:null}
credentials仅在加密文件内保存accessToken/refreshToken及认证需要字段；不通过snapshot/RN导出。pendingCleanup为目标generation整数，或null；清理策略为“所有非当前身份资源+未分区的旧缓存”，因此无须持久化逐域fact/前一身份账本。accountId/null、expiresAt约束和字段/文件大小上限必须固定；不接受unknown schema、无穷数、重复键。安装重置用新installation和generation=0，围栏比较完整元组，不能只比generation。

信封：
    {format:1, algorithm:"AES-256-GCM", installation:"...", nonce:"12字节base64",
     ciphertext:"base64", tag:"16字节base64"}
AAD采用有长度前缀的固定编码 ["foundation.session.lite",1,实际包ID,installation]，schema/环境在认证明文中。installation来自信封后参加AEAD认证；密文未通过前不能信任其身份。环境不在AAD重复引入外部状态。nonce每次写随机生成，严禁复用。
Android文件：context.noBackupFilesDir/foundation-session-lite/state.enc；Keystore alias为foundation.session.lite.aes.v1（App独立UID内），AES-GCM key不导出。
iOS文件：ApplicationSupport/foundation-session-lite/state.enc，排除备份、受Data Protection保护；Keychain service=实际bundleID+".foundation.session.lite.v1"，account="aes-key"，默认无App Group，ThisDeviceOnly、AfterFirstUnlock。Keychain保存随机AES key；**不是Secure Enclave直接托管AES运算**。首次解锁前或权限错误应blocked/retry，不能误判损坏而删除用户身份。

只有一个持久业务状态文件；临时state.enc.<uuid>.tmp在同目录不算第二份状态。旧Secret/旧Keychain保留至迁移验证和清理完成。

### 3.2 内存与提交
- 原生进程owner首次open在IO队列解密一次，持有不可变快照；同进程JS重载只换realm，不重新读盘。线程mutex/串行写队列保证一致性，JS不持有明文token缓存。
- 用户要求“先更新内存再落盘”解释为：先建立锁内新draft、关闭producer admission，再serialize/encrypt/temp写/fsync/rename/目录fsync；成功后发布快照/成功回调。不能在写盘失败后仍向外暴露新登录。
- 失败在rename前：回退到旧快照、删除本次tmp；失败在rename后耐久性未知：进入blocked并重读认证文件，结果明确后再发布，不用旧内存覆盖新盘。错误回调不自动重试身份突变。
- 崩溃恢复：正式文件有效则以它为准，删除孤立tmp；不把未rename的tmp自动升级为成功状态。正式文件缺失+仅tmp视为未提交，触发未登录/全域清理；正式密文认证失败同样重置（设备暂锁/IO拒绝除外）。
- 这是允许丢失最近一次未确认写、接受重新登录的模型；不提供旧WAL级跨域事务、反回滚floor或跨进程线性一致性。操作成功只在持久提交后返回。
- 认证/refresh网络IO不持mutex；带捕获的identity+realm，回来后重验内存当前身份，过期结果拒绝。内存授权不是取消真正文件锁/物理IO保护的理由。

### 3.3 身份变更与清理
login/退出/账号切换/环境切换才generation+1（同账号主动重新登录也算登录）；同身份token refresh不加generation，但持久写新token。boot、JS reload、进后台再回来都不写Session、不改变域身份。
过程：立即撤销旧realm/任务并阻断新资源→写目标状态+pendingCleanup=g（第1次原子提交）→异步取消网络/Debug/Release并drain→依次清各域（按完整身份隔离，只删旧/未分区资源）→写pendingCleanup=null（第2次）→发布ready。
启动发现pending标记则完整重做幂等清理；失败保留标记并blocked，不能开放用户数据。没有每域fact/WAL。多个切换请求串行，清理完成前不能启动下一代；旧回调不能清理新代数据。删除/登出成功不承诺抹除闪存物理痕迹。
域矩阵：http/network取消请求/transfer并drain；image取消加载、清内存与旧盘缓存；storage切namespace并清旧账号数据；files/Debug停执行与持有句柄后清旧staging；release失效旧授权/下载，保留公共签名包缓存和Boot黑名单。外部永久用户文件不属于缓存清理。

### 3.4 原生公开接口
| 现有 | Lite（RN异步Promise，protocol=4） | 行为 |
| --- | --- | --- |
| getCapabilities(v2)/getLifecycleCapabilitiesV3 | getCapabilities→{protocol:4,platform,storeSchema:4,singleProcess:true} | 不宣称atomicFence/WAL receipt能力 |
| attach({bootId,environment}) | open({environment}) + createRealm() | open返回public snapshot；createRealm返回随机processNonce/realmId的内存句柄 |
| execute/prepareCandidate/inspect… | login(已验证native认证输入)、logout、switchEnvironment、refresh、getSnapshot | 禁止公开任意raw凭据写入/路径；operationId仅进程内去重，不伪称持久receipt |
| ensureLifecycleV3/acknowledgeCleanup/逐域admit | 删除；内部resumeCleanup | snapshot.status=loading/cleanup/ready/blocked，不暴露逐域事实 |
| ResourceAuthority/StorageLeaseV3 | LiteIdentityAuthority.withCurrent(identity,realm,work)、capture/assertCurrent/revokeAndDrain | 同锁/同进程内存校验；保留域自己的文件/stream lease |
| Boot.withSessionGate | 删除 | Session与Boot无嵌套锁 |
| releaseModuleFile/executeScript | 保留能力，改Lite identity+realm入参 | 签名/路径限制、执行排空仍在，旧opaque witness不再作为授权 |
public snapshot：{status,installation,environment,generation,accountId,expiresAt}；凭据不外露。realm={processNonce,realmId}进程内随机、不落盘，每次JS绑定新建。原生producer必须校验完整identity和realm；进程结束自动无效，不因新realm清域。
同进程并存多个RN surface时realm由实例管理，不能一个surface reload撤销所有surface；是否允许多实例须在实现前确认。


### 3.5 Boot Lite独立小文件
路径：Android noBackupFilesDir/foundation-boot-lite/boot.json；iOS ApplicationSupport/foundation-boot-lite/boot.json（排除备份）。提议明文有界JSON {schema:2,binaryId,hostAttempt:{id,pending},releaseAttempt:{id,moduleId,artifactHash,scopeKey,pending}|null,blockedArtifacts:[...]}；其中attempt id是Boot回退票据，不是Session围栏，禁止参与账号身份。
Boot独立mutex/串行IO队列，与Session互不调用、互不嵌套锁。beginHostBoot一次原子写pending；上次pending未健康的release加入黑名单并选内嵌/上一健康模块。markHostReady/markReleaseHealthy各自一次原子写清pending；重复相同票据幂等，过期票据拒绝。黑名单按binaryId+artifactHash隔离并有容量上限，宿主异常和坏模块须区分，不能因切账号清黑名单。
RN注册前只触发异步Boot读取/登记，首屏可渲染内嵌安全UI；远程模块执行必须等Boot登记完成，业务ready等对应健康标记可确认。Session的IO、Keychain、清理均不持Boot锁。签名/健康来源仍由真实原生加载器绑定，不接受远程JSON直接“mark healthy”。
“启动一次写入”与持久健康确认两者不能合并为总计一次：至少begin与health两次事件，否则下次进程无法区分崩溃和正常启动；本文建议每事件只做一次小文件原子写，此口径需批准。

### 3.6 各域接入要点（附录A同包文件逐一适配）
| 域/包 | 具体改动与保留 |
| --- | --- |
| native-http/native-network/network | 认证header从native Lite快照取token，开始及交付回调核对identity+realm；取消/drain/transfer真实实现保留；删network-legacy与Session域fact调用，TLS/重定向/凭据保护不变 |
| native-image/image | 缓存键用identity（公共无账号图片可显式公共缓存），realm只拒绝晚回调；换身份清旧缓存；ExistingSessionInstallationProvider改独立原生安装/域key provider，不能继续依赖将删除的installation.secret |
| native-storage/scoped-storage/files | 账号namespace只用installation/environment/generation，不因reload切目录；幂等purge；文件锁与原子写按域原需求保留，禁止删除共享metadata引擎 |
| native-debug/Session Debug域 | 保留生产构建边界、路径白名单、脚本执行、取消与物理句柄排空；移除embedded-domain ledger、持久admission/cleanup事实与Session proof。Debug单独registry若实际业务需要则保留最小结构，删除前待确认用途 |
| release-runtime/native Release | 保留签名、依赖图、TTL、原生evaluator调用者归属、热更新执行/下载；Current改identity+realm；失败/健康进Boot小ledger，不再写Session业务事实 |
| native-security/security/config | 加密/HMAC/签名能力不变，Session AES key独立；配置/发布服务自己的凭据不随账号缓存被全量删除；检查Session scoped facade适配 |
| native-deeplink/Inbox | 保留其格式、锁和恢复，隔离依赖旧Session floor/commit的兼容接口；不存在消费者后才删共用旧helpers，不把Inbox可靠性作为本轮减码收益 |

## 4. JS公开API、版本与Harmony

| 包/类型 | 兼容结论 |
| --- | --- |
| @foundation/session根Credentials/SessionSnapshot/SessionManager | 根入口目前是另一套轻量manager（src/index.ts:2–23），保留原入口或明确deprecated；不能假设它就是当前V3入口 |
| ./fenced-v2 SessionFence/PublicSessionV2/NativeSessionV2 | 破坏兼容：移除持久revision/boot与原receipt保证，新./lite导出LiteIdentity、Realm、LiteSnapshot、NativeSessionLite、LiteCoordinator |
| ./host-v3、lifecycle-v3、storage/image-cleanup | 重写为Lite适配；snapshot/subscribe/refresh/logout概念保留，类型与错误语义版本升级 |
| @foundation/native-session、各native owner | 同时升级host SDK protocol；禁止新JS连接旧native后静默降级到V2/V3 |
| @foundation/boot BootState/ReleaseAttempt/NativeBootBinding | 新ledger版本；保留createNativeBoot、markHostReady/beginRelease/markRelease的业务能力，删除SessionGate与旧authority receipt形状 |
| release-contracts/release-runtime/module-runtime/native-network/scoped-storage | signed artifact/release内容规则保留；Session scope改完整identity+realm；新旧协议分别门禁 |
| foundation.packages.json/foundation.bom.json/生成器/API快照 | 用实际脚本生成新catalog/BOM，联动peer/native exact版本、模板及文档；旧R27档案只读不重生成 |

建议同名包新主版本1.0.0-lite.0（未发布的拟议坐标，需检查本地包源是否冲突），一套新的BOM ID如session-lite-v1-r1；affected包统一登记验证组合但不强迫无变化包升版。新SDK archive另命名。R27及现有next坐标不可覆盖；不同App允许钉住旧BOM。迁移代码是新native内部reader，不把旧JS协议恢复成fallback。

Harmony：native-session/harmony/src/main/ets/SessionStore.ets:279–330校验formatVersion=2及pending/refresh内boot/realm；目前不实施Lite。列待办：Lite协议能力探测、JS conditional entry/单独Harmony BOM、Session/Boot锁与清理策略影响、V2迁移、包源平台支持矩阵。新的移动BOM只宣称Android/iOS；不能升级共享JS后让Harmony运行新版接口而没有实现。细节另议。

## 5. 旧数据处理（已决定：不迁移）

Lite正式文件不存在（含存在旧V2/V3数据）时：不读取旧状态，生成新Lite（新installation、匿名、generation=0、pendingCleanup=0）→全域清理→清标记→ready。旧Session文件与旧Keychain/Keystore条目在旧代码退役阶段（P3/P5）按从旧writer导出的固定allowlist删除，删除失败可重入、不阻塞ready，不递归删App目录。下表为原拟议迁移方案，**已作废，仅留档**。


| 输入/中间态 | 拟议处理 |
| --- | --- |
| Lite正式文件存在且认证成功 | 只用Lite，绝不再运行旧reader；pendingCleanup不空先恢复清理 |
| 无Lite，旧V2完整状态 | 在私有迁移reader按旧Keychain/Keystore/AAD读取，导出身份与凭据；不执行旧JS attach以制造boot/realm提交 |
| 旧V3完整/FINAL | 复用旧decode及必要认证，提取账号/token；不把candidate、域facts、witness写入Lite |
| 旧WAL/prepared/journal/witness残留 | 用隔离reader做旧规则唯一可判定恢复；必须限制时间/大小；若需要联网/用户签名权限/无法确定结果则迁移失败，不伪造FINAL |
| 只有C temp/P/R、缺secret、旧Keychain无法认证、未知schema/损坏 | 接受重新登录：生成匿名Lite、pendingCleanup=g，并全域清理；不采纳残留tmp为已提交新账号 |
| 系统暂未解锁/临时文件访问拒绝 | blocked可重试，和“数据坏了”分开；不删除旧数据 |
| 迁移过程中被杀 | Lite commit前仍有旧数据，下次重试；Lite commit后只读Lite并按pending重做清理；旧文件删除可重入 |

成功路径：冻结业务producer→读旧数据一次→原子写Lite（新installation绑定可沿用已验证旧安装材料派生ID，但不可直接沿用旧secret为AES key）并pendingCleanup→清理全部旧域→写null→删除旧文件及旧私有Keychain条目（独立固定allowlist，不递归删App目录）→ready。
安装ID映射规则待确认：推荐首次Lite生成新installation，generation保留旧业务generation或0均不能单独用作授权，以新installation阻断旧回调；统一采用新installation、generation=0并全域清理最简单。新用户登录才+1。

旧数据不能先删后写。删除失败记录重试，不回滚已成功Lite。旧reader迁移窗口期间留在独立模块、禁止被正常操作引用；用户确定支持窗口后才删代码。共享metadata/Inbox依赖先迁到现有storage或独立兼容模块，避免删旧Session导致Inbox编译失败。平台密钥/文件白名单必须在实施时逐项从旧writer导出并测试，不能凭“candidate”字符串批删。

回退策略：不能直接安装旧App读到过期凭据。新版本先交付匿名/清理后的状态再移除旧格式；一旦提交Lite就不支持无损回滚到V2/V3，回滚须保持新native reader或接受登出。此行为需用户确认。

## 6. 测试保留/替换与新增

附录B列出实际源码命中及native-suites登记的测试文件，动作指向被删机制。它是影响清单，不是授权“全部删测试”。混合文件必须拆分：candidate证明/逐域receipt/多floor/持久boot-realm用例可随实现退役；AES认证、文件锁/路径安全、取消drain、签名/TTL、凭据隐私和故障恢复有效覆盖继续保留。冻结R27证据与历史向量不改；当前active向量只在无消费方后移除。

| 新测试 | 核心验收 |
| --- | --- |
| Store双端roundtrip | guest/auth/refresh/环境切换；错误AAD/key/tag/nonce/超长/unknown schema拒绝；每进程第一次解密计数=1 |
| 原子写kill矩阵 | write前/部分temp/fsync后/rename后/目录fsync后分别SIGKILL；旧或新完整状态、从不半态；孤立tmp不自动提交 |
| 身份清理kill矩阵 | 两次提交每个切点与每域清理中杀进程；重启重复清理、始终pending阻断；无新代数据被旧代删除 |
| realm/concurrency | 同账号refresh不换generation；reload不落盘/不清域；旧JS/网络/图片/Debug回调被拒；并发login/logout串行 |
| V2/V3迁移 | 正常、WAL/witness/仅C等中间态、签名/密钥缺失、系统暂锁；只迁移一次；失败匿名并全域清理 |
| Boot | 开始写后被杀、健康确认前崩溃回退、坏模块拉黑、重复健康幂等；Session阻塞不持Boot锁 |
| 性能JVM回归 | 独立新JVM、临时真实文件+AES-GCM软件key：冷open(≤128KiB状态)≤150ms；10000次snapshot≤100ms；10次真实fsync原子write≤1000ms，总≤1500ms；解密次数=1、普通read/reload写盘次数=0 |
| Release设备性能 | API34、Production非debug包、每轮force-stop，至少10轮冷进程；启动→宿主ready中位≤1000ms，p95同时报告，前一阶段目标另见§7 |

JVM阈值是拟议CI门限，先在固定runner校准一次后锁定；硬盘异常不能被偷改为skip。JVM软件key不代表Android Keystore耗时，设备指标必须另测。写10次是压力回归，不允许把正常启动变成10次写。真正OS kill/Keychain/Keystore验证不能用JVM单测冒充。默认delivery:test和native-suites显式更新；用例总数下降必须按删除机制逐项解释，不能仅报告全绿。

## 7. Release冷启动测量

生产入口apps/mobile/src/production/host-config.ts目前undefined；ProductionApp.tsx:47起缺配置会挡业务。测量必须在临时/APFS clone工作区注入本地测试配置，不能把它写回正式入口或宣称生产配置。
- 使用ProductionHostConfiguration（host-configuration.ts:8–73）：site.environment=staging（禁止development），baseUrl为HTTPS，提供明确测试authProvider，不钉死runtimeId而读取实际AppInfo；release.enabled=false作为嵌入bundle最小基线。停用非必要配置/升级轮询，但不跳过Session/Boot。
- 不要求本地HTTPS服务：匿名本地冷启动可不发网络请求，URL可为受控测试HTTPS origin，authProvider被调用时明确拒绝；不能返回假认证成功。若测已登录恢复/refresh或热更新，需真正测试HTTPS服务与可信CA（模拟器测试CA配置需显式仅测量包），可用adb reverse tcp:9443与受信任证书域名；不能关闭TLS校验、绕过Production HTTPSOnly或把127.0.0.1 HTTP当生产路径。
- Android apps/mobile/android/app/build.gradle:83–118,177–195：production是独立buildType，release仍是旧内部目标；参数 -PfoundationInternalHost=false，不得启用qualification Debug开关。命令：tools/with-node24.sh apps/mobile/android/gradlew -p apps/mobile/android :app:assembleProduction -PfoundationInternalHost=false。使用默认~/.gradle，不设私有GRADLE_USER_HOME。Production如未提供外部非debug签名则unsigned，必须显式配置本地测量专用非debugkeystore或对unsigned产物签名；密钥不进仓库，记录签名与APK SHA。不得只构建assembleRelease就称Production。
- 现有build.gradle:106–109禁止ENTRY_FILE替换；因此临时副本只改编译输入host-config.ts并记录diff/SHA，使用真实index.production.js与rspack.production.mjs，不走diagnostic fallback。安装App ID/Activity从最终manifest读取，不能假设R27 ID。
- 新增测试build观测：Activity launch起点用系统单调时钟；JS渲染第一帧记录FIRST_FRAME；Boot独立记录已写、Session open/清理状态；在BootHostRuntime setServices且ProductionApp首次布局后调用native reportFullyDrawn并log FoundationHostReady(runId,elapsedRealtimeNanos,identityReady,bootReady,bundleSHA)。这是建议新增标记，当前文字ready不能直接抓日志代替。
- ready定义：嵌入JS已可交互、Session已恢复或明确匿名、无pendingCleanup、Boot已登记且未触发回退；不能将“首屏骨架”当业务ready。FIRST_FRAME单独报告，Session异步不阻塞它。首次迁移是用户允许的慢路径，单列；pendingCleanup重做应另报恢复耗时，是否豁免≤1秒需用户决定，不能静默排除。
- API34模拟器固定ABI/硬件/动画/存储与设备负载；安装一次后force-stop，清logcat，adb shell am start -W -n <包>/<Activity>。采集ThisTime/TotalTime/WaitTime与同runId原生ready，不能把WaitTime和ready延迟直接相加（起点不同）；以原生统一时钟/Perfetto关联启动事件到ready。准备脚本应同时记录命令发起时间并明确测量边界。
- 至少10轮（推荐20），每轮force-stop不清数据，报告全部样本、中位数/p95、失败和超时，分首装空状态/已登录/进程冷启动/迁移四组。磁盘缓存冷和进程冷不是一回事。目标Release普通进程冷启动（包括首装匿名和正常已登录；明确允许慢的一次性迁移单列）ready中位≤1秒；如果RN/系统固有开销超预算，先测分段，再决策，不能靠提前打ready达标。BootHostRuntime当前protectedStartupBudget=60s（:272起）不是性能标准。

## 8. 分阶段实施与退出门禁

| 阶段 | 范围/预计规模 | 独立退出条件 |
| --- | --- | --- |
| P1 Android Lite核心（不含迁移，旧生产路径不切） | 6–10文件，+1200–1800行 | 新Store/kill/首启全域清理/JVM性能通过；既有全量回归不变 |
| P2 Android各域与JS Lite可选接入 | 25–45文件，+1500–2300/−3000–6000行 | 全量JS+Android native、真实身份清理/旧回调/drain通过；生产BOM仍旧，独立Lite测试App可运行 |
| P3 Android切新BOM、退役旧常规路径 | 20–35文件，+300–700/−8000–12000行 | 每个旧测试按机制替换，迁移仍可读V2/V3；Debug/Production主工程构建通过 |
| P4 iOS Lite核心/迁移+真实owner接入 | 25–45文件，+2200–3300/−4000–7000行 | 默认回归+iOS native/真Keychain+kill矩阵，独立新BOM；不再堆macOS完整App替代模型 |
| P5 iOS切换/旧路径退役、共享JS/API收口 | 20–35文件，+400–900/−7000–10000行 | 两端协议一致、消费者接入升级；Harmony旧BOM验证；签名/Release/Inbox仍完整 |
| P6 Boot独立小ledger，两端 | 10–18文件，+500–1000/−1500–2500行 | 回退/黑名单/健康确认与Session无锁依赖；begin和health分别原子写，不能强称整次启动总共一次写 |
| P7 Release性能与收尾 | 6–12文件，+400–800/−100–400行 | 全量回归+两端主构建+API34正式入口重复测量≤1秒；归档新BOM，不改R27 |

顺序可先在P1并行开发Boot设计，但切换必须保持一个App内JS/native版本组合一致。每阶段新增可选路径或新SDK坐标，不能半切域导致旧授权漏过。上述行数阶段存在同文件多次编辑，不可简单加减当最终净变化；最终估算见附录汇总。迁移reader窗口结束前不删除其最终必要旧代码。

## 9. 风险与待用户决定

- 这是主动降低故障/回滚安全保证：不再有旧逐域账本、防回滚floor与持久operation receipt；需接受备份/回滚状态可能回到旧generation，Keystore/NoBackup绑定仍保留。
- 第一阶段能否接受旧reader因异常直接登出、且新格式迁移后不支持无损旧版回滚，需确认。
- 迁移reader支持窗口（最低可迁移版本/保留多久）需决定，不能立即整体删除V2/V3。
- 静态检查未见Android显式多进程、iOS extension product/App Group配置；最终Production合并manifest未找到可核验产物。App多进程、iOS extension/App Group、多个RN surface是否必须支持，待确认；未确认前默认显式单进程能力。
- 安装号重置/匿名数据/账号缓存的保留策略需决定，推荐新安装号+全域清理，外部用户文件不删。
- refresh保持同generation；同账号重新登录是否算身份变化，本文建议算，待确认业务需要。
- ≤1秒指标的硬件/ABI、median还是每次、是否包含迁移/后台清理和远程模块下载，本文建议上述分组与嵌入bundle基线，需批准测量口径。
- 原子write失败必须blocked/回退而非内存假成功；首帧可先展示，业务请求仍受Session ready门控。
- Boot“一个小文件一次写”应理解为每次状态事件一次原子写；启动登记与健康确认至少两次事件，否则无法保留跨进程崩溃判断。
- Harmony不在本轮实现；共享JS主版本升级必须通过平台能力门禁与独立BOM，不能形成假支持。

## 附录A：逐文件实现影响与行数估算

范围为Android/iOS Session、Boot全部原生源，以及实际文本引用Session/fence/ResourceAuthority的相关包与宿主源；无命中的纯UI/算法文件不在表中。每个路径附首个相关引用/声明的行号，可直接复核，行数为当前HEAD物理行；行号只是定位证据，不能视为整个文件可删的依据。目标行数是机制删除并完成迁移窗口后的粗估，尚未逐个实现验证；跨包共享/清理用途拿不准的行均视为“待确认”，实施需重新审核引用闭包；“迁移期保留”不能在P1当作已删。新文件单列；未列生成dist/锁文件逐行估计，配置项另表。

| 文件 | 当前→最终估算（Δ） | 动作/原因 |
| --- | ---: | --- |
| apps/mobile/android/app/src/main/java/com/boilerplate/ExistingSessionHttpService.kt:4 | 9→10 (1) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/android/app/src/main/java/com/boilerplate/FoundationBootLedger.kt:4 | 4→10 (6) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/android/app/src/main/java/com/boilerplate/FoundationDebugIdentityCleanup.kt:5 | 36→32 (-4) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/android/app/src/main/java/com/boilerplate/FoundationDebugIdentityFilePolicy.kt:3 | 188→169 (-19) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/android/app/src/main/java/com/boilerplate/FoundationDebugIdentityFiles.kt:3 | 98→88 (-10) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/android/app/src/main/java/com/boilerplate/FoundationDebugModule.kt:3 | 784→706 (-78) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/android/app/src/main/java/com/boilerplate/FoundationDebugRuntimeV3.kt:6 | 91→82 (-9) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/android/app/src/main/java/com/boilerplate/FoundationInstalledModulePolicyV3.kt:6 | 8→10 (2) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/android/app/src/main/java/com/boilerplate/MainActivity.kt:16 | 65→59 (-6) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/android/app/src/main/java/com/boilerplate/MainApplication.kt:3 | 162→146 (-16) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/ios/Boilerplate/AppDelegade.swift:10 | 202→182 (-20) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/ios/Boilerplate/FoundationBoot.h:3 | 3→10 (7) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/ios/Boilerplate/FoundationBootHostAdapter.h:4 | 6→10 (4) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/ios/Boilerplate/FoundationBootHostAdapter.m:1 | 14→13 (-1) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/ios/Boilerplate/FoundationCandidateEnrollmentGate.h:2 | 3→10 (7) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/ios/Boilerplate/FoundationDebug.h:7 | 12→11 (-1) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/ios/Boilerplate/FoundationDebug.mm:3 | 373→336 (-37) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/ios/Boilerplate/FoundationDebugIdentityMethods.inc:2 | 289→260 (-29) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/ios/Boilerplate/FoundationDebugIdentityRegistry.h:2 | 83→75 (-8) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/ios/Boilerplate/FoundationDebugRuntimeV3.inc:6 | 84→76 (-8) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/ios/Boilerplate/FoundationImageHostAdapter.h:3 | 7→10 (3) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/ios/Boilerplate/FoundationImageHostAdapter.mm:14 | 64→58 (-6) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/ios/Boilerplate/FoundationInstalledModulePolicyV3.inc:2 | 28→25 (-3) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/ios/Boilerplate/FoundationNetworkFenceGuard.h:2 | 4→10 (6) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/ios/Boilerplate/FoundationNetworkHostAdapter.h:7 | 9→10 (1) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/ios/Boilerplate/FoundationNetworkHostAdapter.mm:5 | 63→57 (-6) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/ios/Boilerplate/FoundationSceneDelegate.swift:8 | 32→29 (-3) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/ios/Boilerplate/FoundationSceneHostState.swift:3 | 69→62 (-7) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/ios/Boilerplate/FoundationSession.h:2 | 3→10 (7) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/ios/Boilerplate/FoundationSessionHostAdapter.h:3 | 10→10 (0) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/ios/Boilerplate/FoundationSessionHostAdapter.mm:1 | 93→84 (-9) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/BootHost.tsx:3 | 37→33 (-4) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/BootHostRuntime.tsx:3 | 561→505 (-56) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/CoreDiagnostics.tsx:16 | 67→60 (-7) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/DebugHost.tsx:3 | 1375→1255 (-120) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/FoundationUIScreen.tsx:86 | 172→155 (-17) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/HostContext.tsx:7 | 35→31 (-4) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/HostDiagnostics.tsx:52 | 476→428 (-48) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/HostQueryProvider.tsx:1 | 39→35 (-4) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/ImageIdentityDiagnostics.tsx:1 | 474→427 (-47) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/InstallationDiagnostics.tsx:88 | 421→379 (-42) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/ManagedSessionDiagnostics.tsx:5 | 70→63 (-7) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/ModuleAcceptanceRoot.tsx:4 | 38→34 (-4) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/ModuleLab.tsx:8 | 216→194 (-22) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/ModuleReleaseBoundary.tsx:68 | 171→154 (-17) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/NativeDebugDiagnostics.tsx:13 | 73→66 (-7) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/ReleaseHost.tsx:89 | 146→131 (-15) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/SessionDiagnostics.tsx:1 | 473→426 (-47) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/SessionNetworkDiagnostics.tsx:1 | 419→377 (-42) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/StaticModuleHost.tsx:45 | 196→176 (-20) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/bootstrap-diagnostics.ts:10 | 66→59 (-7) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/host-control-network.ts:8 | 134→121 (-13) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/host-module-admission.ts:1 | 195→175 (-20) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/host-session-bootstrap-runtime.ts:1 | 76→68 (-8) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/host-session-bootstrap.ts:1 | 11→10 (-1) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/host-session-debug.ts:2 | 19→17 (-2) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/host-session-identity.ts:3 | 840→756 (-84) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/host-session-network.ts:2 | 7→10 (3) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/host-session-platform-runtime.ts:2 | 228→205 (-23) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/host-session-platform.ts:2 | 18→16 (-2) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/host-session.ts:1 | 663→597 (-66) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/host-site.ts:1 | 92→83 (-9) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/managed-session-observer.ts:1 | 228→205 (-23) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/release-host-preparation.ts:1 | 372→335 (-37) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/release-native-io-v3.ts:2 | 33→30 (-3) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| apps/mobile/src/foundation/sessionAuth.ts:5 | 37→33 (-4) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-boot/src/index.ts:13 | 510→280 (-230) | 重写：新Boot ledger API；旧健康/失败authority契约联动替换 |
| packages/foundation-image/src/FoundationImage.tsx:14 | 365→329 (-36) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-image/src/controlled.ts:4 | 389→350 (-39) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-image/src/identity-cleanup.ts:3 | 123→111 (-12) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-image/src/identity-diagnostic.ts:1 | 75→67 (-8) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-image/src/identity-ledger.ts:4 | 183→165 (-18) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-image/src/index.ts:12 | 142→128 (-14) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-image/src/native.ts:85 | 247→222 (-25) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-module-runtime/src/index.ts:124 | 514→463 (-51) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-module-runtime/src/native-storage.ts:1 | 178→160 (-18) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-module-runtime/src/node.ts:1 | 339→305 (-34) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-boot/android/src/main/java/org/foundation/boot/BootHostConfiguration.kt:1 | 55→28 (-27) | 重写：独立小文件/内存锁；移除Session preflight与withSessionGate；保留回退黑名单 |
| packages/foundation-native-boot/android/src/main/java/org/foundation/boot/FoundationBootLedger.kt:1 | 873→250 (-623) | 重写：独立小文件/内存锁；移除Session preflight与withSessionGate；保留回退黑名单 |
| packages/foundation-native-boot/android/src/main/java/org/foundation/boot/FoundationBootPackage.kt:1 | 255→128 (-127) | 重写：独立小文件/内存锁；移除Session preflight与withSessionGate；保留回退黑名单 |
| packages/foundation-native-boot/ios/FoundationBoot.h:2 | 28→20 (-8) | 重写：独立小文件/内存锁；移除Session preflight与withSessionGate；保留回退黑名单 |
| packages/foundation-native-boot/ios/FoundationBoot.mm:1 | 1245→250 (-995) | 重写：独立小文件/内存锁；移除Session preflight与withSessionGate；保留回退黑名单 |
| packages/foundation-native-boot/ios/FoundationBootConfiguration.h:5 | 19→20 (1) | 重写：独立小文件/内存锁；移除Session preflight与withSessionGate；保留回退黑名单 |
| packages/foundation-native-debug/android/src/main/java/org/foundation/debugtools/FoundationDebugHost.kt:6 | 133→120 (-13) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-debug/android/src/main/java/org/foundation/debugtools/FoundationDebugModule.kt:17 | 622→560 (-62) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-debug/ios/Bridge/FoundationDebugHost.h:3 | 10→10 (0) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-debug/ios/Bridge/FoundationDebugHost.mm:2 | 92→83 (-9) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-debug/ios/Bridge/FoundationDebugModule.mm:4 | 478→430 (-48) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-debug/ios/Scanner/FoundationNativeScannerViewController.mm:6 | 206→185 (-21) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-deeplink/android/src/main/java/org/foundation/deeplink/FoundationDeepLinkInboxBootstrapCodecV1.kt:6 | 116→116 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/android/src/main/java/org/foundation/deeplink/FoundationDeepLinkInboxBootstrapFilesV1.kt:3 | 225→225 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/android/src/main/java/org/foundation/deeplink/FoundationDeepLinkInboxBootstrapKeysV1.kt:17 | 127→127 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/android/src/main/java/org/foundation/deeplink/FoundationDeepLinkInboxBootstrapV1.kt:5 | 95→95 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/android/src/main/java/org/foundation/deeplink/FoundationDeepLinkInboxCodecV1.kt:10 | 333→333 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/android/src/main/java/org/foundation/deeplink/FoundationDeepLinkInboxCryptoV1.kt:11 | 146→146 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/android/src/main/java/org/foundation/deeplink/FoundationDeepLinkInboxExistingLoaderV1.kt:7 | 55→55 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/android/src/main/java/org/foundation/deeplink/FoundationDeepLinkInboxFilesV1.kt:3 | 405→405 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/android/src/main/java/org/foundation/deeplink/FoundationDeepLinkInboxHeadProviderV1.kt:21 | 96→96 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/android/src/main/java/org/foundation/deeplink/FoundationDeepLinkInboxJournalV1.kt:6 | 31→31 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/android/src/main/java/org/foundation/deeplink/FoundationDeepLinkInboxKeyProviderV1.kt:16 | 130→130 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/android/src/main/java/org/foundation/deeplink/FoundationDeepLinkInboxPreparedCryptoV1.kt:12 | 128→128 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/android/src/main/java/org/foundation/deeplink/FoundationDeepLinkInboxStoreCodecV2.kt:11 | 2366→2366 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/android/src/main/java/org/foundation/deeplink/FoundationDeepLinkInboxStoreCryptoV2.kt:11 | 146→146 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/android/src/main/java/org/foundation/deeplink/FoundationDeepLinkInboxStoreJournalV2.kt:7 | 69→69 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/android/src/main/java/org/foundation/deeplink/FoundationDeepLinkInboxStorePreparedCryptoV2.kt:12 | 159→159 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/android/src/main/java/org/foundation/deeplink/FoundationDeepLinkIngressReducerV1.kt:6 | 150→150 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/android/src/main/java/org/foundation/deeplink/FoundationSessionDeepLinkCommitV1.kt:11 | 323→323 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/android/src/main/java/org/foundation/deeplink/FoundationSessionDeepLinkFloorV1.kt:11 | 385→385 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/android/src/main/java/org/foundation/deeplink/NativeInbox.kt:5 | 62→62 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/ios/FoundationDeepLinkInboxBootstrapCodecV1.h:27 | 31→31 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/ios/FoundationDeepLinkInboxBootstrapCodecV1.mm:1 | 119→119 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/ios/FoundationDeepLinkInboxBootstrapKeysV1.mm:1 | 304→304 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/ios/FoundationDeepLinkInboxCodecV1.h:7 | 655→655 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/ios/FoundationDeepLinkInboxFilesV1.h:9 | 158→158 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/ios/FoundationDeepLinkInboxHeadV1.h:2 | 82→82 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/ios/FoundationDeepLinkInboxHeadV1.mm:58 | 1306→1306 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/ios/FoundationDeepLinkInboxJournalV1.h:3 | 52→52 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/ios/FoundationDeepLinkInboxKeyProviderV1.mm:135 | 242→242 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/ios/FoundationDeepLinkInboxPreparedCodecV1.h:7 | 57→57 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/ios/FoundationDeepLinkInboxPreparedCryptoV1.h:5 | 43→43 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/ios/FoundationDeepLinkInboxStoreCodecV2.h:5 | 32→32 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/ios/FoundationDeepLinkInboxStoreCodecV2.mm:87 | 1788→1788 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/ios/FoundationDeepLinkInboxStoreJournalV2.h:5 | 29→29 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/ios/FoundationDeepLinkInboxStorePreparedCodecV2.h:7 | 67→67 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/ios/FoundationDeepLinkInboxStorePreparedCryptoV2.h:5 | 45→45 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/ios/FoundationDeepLinkIngressReducerV1.h:4 | 220→220 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/ios/FoundationNativeDeepLink.h:5 | 48→48 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/ios/FoundationSessionDeepLinkCommitV1.h:2 | 38→38 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/ios/FoundationSessionDeepLinkCommitV1.mm:2 | 192→192 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/ios/FoundationSessionDeepLinkFloorV1.h:3 | 22→22 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-deeplink/ios/FoundationSessionDeepLinkFloorV1.mm:1 | 107→107 (0) | 审查并改适配，保留Inbox可靠性：Inbox自己的锁/格式不在本次删减范围；移除对旧Session/floor的直接依赖前必须验证兼容 |
| packages/foundation-native-files/android/src/main/java/org/foundation/files/FilesHostConfiguration.kt:1 | 13→12 (-1) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-files/android/src/main/java/org/foundation/files/FoundationDebugModuleStoreV3.kt:24 | 627→564 (-63) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-files/android/src/main/java/org/foundation/files/FoundationFilesModule.kt:84 | 710→639 (-71) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-files/ios/FoundationDebugModuleStoreV3.m:91 | 649→584 (-65) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-files/ios/FoundationFiles.m:8 | 999→899 (-100) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-files/ios/FoundationFilesHostConfiguration.h:1 | 24→22 (-2) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-files/ios/FoundationFilesHostConfiguration.m:1 | 37→33 (-4) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-files/ios/FoundationModuleLockLeaseV3.h:4 | 15→13 (-2) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-http/android/src/main/java/org/foundation/http/FoundationNetworkFenceGuard.kt:17 | 64→58 (-6) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-http/android/src/main/java/org/foundation/http/FoundationNetworkLifecycleOwnerV3.kt:27 | 1366→1246 (-120) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-http/android/src/main/java/org/foundation/http/FoundationNetworkModule.kt:63 | 2016→1896 (-120) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-http/android/src/main/java/org/foundation/http/HttpHostConfiguration.kt:7 | 36→32 (-4) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-http/android/src/main/java/org/foundation/http/NativeHttpReleaseProviderV3.kt:4 | 48→43 (-5) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-http/android/src/main/java/org/foundation/http/NativeHttpSessionService.kt:4 | 43→39 (-4) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-http/android/src/main/java/org/foundation/http/NativeHttpSessionServiceV3.kt:3 | 24→22 (-2) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-http/ios/FoundationNetwork.h:6 | 11→10 (-1) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-http/ios/FoundationNetwork.mm:26 | 2138→2018 (-120) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-http/ios/FoundationNetworkFenceGuard.h:6 | 124→112 (-12) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-http/ios/FoundationNetworkHostConfiguration.h:4 | 73→66 (-7) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-http/ios/FoundationNetworkHostConfiguration.mm:7 | 156→140 (-16) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-http/ios/FoundationNetworkLifecycleOwnerV3.h:3 | 49→44 (-5) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-http/ios/FoundationNetworkLifecycleOwnerV3.mm:30 | 1491→1371 (-120) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-http/ios/FoundationNetworkLifecycleOwnerV3Internal.h:3 | 67→60 (-7) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-http/ios/FoundationNetworkReleaseProviderV3.h:2 | 32→29 (-3) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-http/ios/FoundationNetworkSessionProviderV3.h:3 | 16→14 (-2) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-image/android/src/main/java/org/foundation/image/ExistingSessionInstallationProvider.kt:7 | 14→13 (-1) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-image/android/src/main/java/org/foundation/image/FoundationImageDomainHeadV3.kt:5 | 191→172 (-19) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-image/android/src/main/java/org/foundation/image/FoundationImageDomainV3.kt:11 | 744→670 (-74) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-image/android/src/main/java/org/foundation/image/FoundationImageLifecycleOwnerV3.kt:4 | 61→55 (-6) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-image/android/src/main/java/org/foundation/image/FoundationImageModule.kt:178 | 2407→2287 (-120) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-image/android/src/main/java/org/foundation/image/ImageHostConfiguration.kt:5 | 23→21 (-2) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-image/ios/FoundationImage.h:6 | 21→19 (-2) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-image/ios/FoundationImage.mm:4 | 2000→1880 (-120) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-image/ios/FoundationImageExistingSessionInstallationProvider.h:5 | 10→10 (0) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-image/ios/FoundationImageExistingSessionInstallationProvider.mm:1 | 27→24 (-3) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-image/ios/FoundationImageHostConfiguration.h:3 | 39→35 (-4) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-image/ios/FoundationImageHostConfiguration.mm:8 | 66→59 (-7) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-image/ios/FoundationImageLifecycleOwnerV3.h:5 | 23→21 (-2) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-image/ios/FoundationImageLifecycleOwnerV3.mm:3 | 1853→1733 (-120) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-network/src/download.ts:8 | 270→243 (-27) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-network/src/fenced.ts:7 | 290→261 (-29) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-network/src/index.ts:6 | 241→217 (-24) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-network/src/session-contract.ts:6 | 50→45 (-5) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-network/src/upload.ts:6 | 323→291 (-32) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-network/src/v3.ts:10 | 750→675 (-75) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationCandidateEnrollmentGateV1.kt:1 | 227→0 (-227) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationDebugIdentityRegistry.kt:1 | 659→0 (-659) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationInstalledModulePolicyV3.kt:1 | 609→609 (0) | 保留并改授权入参：安装包签名/模块允许策略继续有效，解绑旧Session proof |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationMetadataCommitPolicy.kt:1 | 17→0 (-17) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationNetworkLegacyComposite.kt:1 | 1065→0 (-1065) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationNetworkLegacyFiles.kt:1 | 28→0 (-28) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionAnonymousPolicyV3.kt:1 | 33→35 (2) | 重写：保留真实认证/匿名限制，移除Source2/3 proof绑定；Source2仅迁移适配 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionAttachV3.kt:1 | 1747→0 (-1747) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionBusinessReducerV3.kt:1 | 1130→0 (-1130) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionCandidateCommitmentV3.kt:1 | 116→0 (-116) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionCandidateCompositeStageV1.kt:1 | 149→0 (-149) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionCandidateEnrollmentBudgetV1.kt:1 | 102→0 (-102) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionCandidateEnrollmentCodecV1.kt:1 | 533→0 (-533) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionCandidateEnrollmentPublicationV1.kt:1 | 651→0 (-651) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionCandidateEnrollmentSidecarsV1.kt:1 | 325→0 (-325) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionCandidateKeyPossessionV1.kt:1 | 100→0 (-100) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionCandidateKeyProviderV1.kt:1 | 888→0 (-888) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionDebugCommandsV3.kt:1 | 325→124 (-201) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionDebugDomainV3.kt:1 | 906→344 (-562) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionDebugFilesV3.kt:1 | 151→57 (-94) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionDebugIdentity.kt:1 | 193→73 (-120) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionDebugNativeV3.kt:1 | 66→25 (-41) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionDebugTaskV3.kt:1 | 50→20 (-30) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionDebugTransitionV3.kt:1 | 105→40 (-65) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionEmbeddedDomainReducerV3.kt:1 | 250→0 (-250) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionLifecyclePolicyV3.kt:1 | 707→0 (-707) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionLifecycleServiceV3.kt:1 | 488→0 (-488) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionNativeServices.kt:1 | 241→92 (-149) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionPackage.kt:1 | 2591→650 (-1941) | 重写：Lite桥/原生owner；旧解码与恢复抽为迁移模块，主桥不保留旧状态机 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionPayloadCodecV3.kt:1 | 1074→0 (-1074) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionPersistenceV3.kt:1 | 393→0 (-393) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionReferenceGraphV3.kt:1 | 65→0 (-65) | 删除：旧schema3诊断/引用图；只在迁移reader需要时临时保留 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionReleaseFilesV3.kt:1 | 264→100 (-164) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionReleaseRuntimeV3.kt:1 | 347→132 (-215) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionReleaseScriptV3.kt:1 | 101→38 (-63) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionResourceAuthorityV3.kt:1 | 516→196 (-320) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionStorageLeaseV3.kt:1 | 60→23 (-37) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/SessionAuthentication.kt:1 | 133→80 (-53) | 重写：保留真实认证/匿名限制，移除Source2/3 proof绑定；Source2仅迁移适配 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/SessionHostConfiguration.kt:1 | 141→54 (-87) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/android/src/main/java/org/foundation/session/SessionSource2Authentication.kt:1 | 360→216 (-144) | 重写：保留真实认证/匿名限制，移除Source2/3 proof绑定；Source2仅迁移适配 |
| packages/foundation-native-session/ios/FoundationCandidateEnrollmentGate.h:5 | 35→0 (-35) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/ios/FoundationDebugIdentityRegistry.h:11 | 280→0 (-280) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/ios/FoundationInstalledModulePolicyV3.h:1 | 27→27 (0) | 保留并改授权入参：安装包签名/模块允许策略继续有效，解绑旧Session proof |
| packages/foundation-native-session/ios/FoundationInstalledModulePolicyV3.mm:2 | 549→549 (0) | 保留并改授权入参：安装包签名/模块允许策略继续有效，解绑旧Session proof |
| packages/foundation-native-session/ios/FoundationNetworkLegacyCompositeV3.h:4 | 751→0 (-751) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/ios/FoundationSession.h:3 | 8→45 (37) | 重写：Lite桥/原生owner；旧解码与恢复抽为迁移模块，主桥不保留旧状态机 |
| packages/foundation-native-session/ios/FoundationSession.mm:1 | 1696→650 (-1046) | 重写：Lite桥/原生owner；旧解码与恢复抽为迁移模块，主桥不保留旧状态机 |
| packages/foundation-native-session/ios/FoundationSessionAnonymousPolicyV3.h:5 | 26→35 (9) | 重写：保留真实认证/匿名限制，移除Source2/3 proof绑定；Source2仅迁移适配 |
| packages/foundation-native-session/ios/FoundationSessionAttachV3.h:2 | 1212→0 (-1212) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/ios/FoundationSessionAuthentication.h:7 | 58→35 (-23) | 重写：保留真实认证/匿名限制，移除Source2/3 proof绑定；Source2仅迁移适配 |
| packages/foundation-native-session/ios/FoundationSessionAuthentication.m:1 | 186→112 (-74) | 重写：保留真实认证/匿名限制，移除Source2/3 proof绑定；Source2仅迁移适配 |
| packages/foundation-native-session/ios/FoundationSessionAuthenticationInternal.h:2 | 20→35 (15) | 重写：保留真实认证/匿名限制，移除Source2/3 proof绑定；Source2仅迁移适配 |
| packages/foundation-native-session/ios/FoundationSessionBusinessReducerV3.h:2 | 1017→0 (-1017) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/ios/FoundationSessionCandidateCommitmentV3.h:8 | 110→0 (-110) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/ios/FoundationSessionCandidateEnrollmentGateV1.h:3 | 335→0 (-335) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/ios/FoundationSessionCandidateEnrollmentPublicationV1.h:2 | 365→0 (-365) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/ios/FoundationSessionCandidateKeyEnrollmentV1.h:2 | 835→0 (-835) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/ios/FoundationSessionCandidateKeyPossessionV1.h:9 | 72→0 (-72) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/ios/FoundationSessionCandidateKeyProviderV1.h:5 | 703→0 (-703) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/ios/FoundationSessionCandidateRetainedCommitV1.h:2 | 358→0 (-358) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/ios/FoundationSessionDebugCommandsV3.h:3 | 247→94 (-153) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/ios/FoundationSessionDebugDomainV3.h:2 | 60→23 (-37) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/ios/FoundationSessionDebugDomainV3.mm:1 | 990→376 (-614) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/ios/FoundationSessionDebugFilesV3.h:23 | 122→46 (-76) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/ios/FoundationSessionDebugTaskV3.h:2 | 18→20 (2) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/ios/FoundationSessionDebugTaskV3.mm:1 | 56→21 (-35) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/ios/FoundationSessionDebugTaskV3Internal.h:2 | 11→20 (9) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/ios/FoundationSessionDebugTransitionV3.h:2 | 81→31 (-50) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/ios/FoundationSessionEmbeddedDomainReducerV3.h:2 | 195→0 (-195) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/ios/FoundationSessionHostConfiguration.h:3 | 60→23 (-37) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/ios/FoundationSessionHostConfiguration.m:1 | 188→71 (-117) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/ios/FoundationSessionHostInternal.h:2 | 14→20 (6) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/ios/FoundationSessionLifecyclePolicyV3.h:7 | 610→0 (-610) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/ios/FoundationSessionLifecycleServiceV3.h:2 | 502→0 (-502) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/ios/FoundationSessionNativeServices.h:3 | 23→20 (-3) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/ios/FoundationSessionPayloadCodecV3.h:4 | 996→0 (-996) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/ios/FoundationSessionPersistenceV3.h:2 | 591→0 (-591) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/ios/FoundationSessionPreparedCommitV3.h:4 | 70→0 (-70) | 移出启动；迁移期保留，窗口结束删除：V2/V3 codec/WAL/candidate/floor/witness/嵌入域账本；共享依赖须先迁出 |
| packages/foundation-native-session/ios/FoundationSessionReleaseV3.h:3 | 12→20 (8) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/ios/FoundationSessionReleaseV3.mm:1 | 750→285 (-465) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/ios/FoundationSessionReleaseV3Internal.h:2 | 43→20 (-23) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/ios/FoundationSessionResourceAuthorityV3.h:2 | 42→20 (-22) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/ios/FoundationSessionResourceAuthorityV3Internal.h:2 | 542→206 (-336) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-session/ios/FoundationSessionSource2Authentication.h:2 | 28→35 (7) | 重写：保留真实认证/匿名限制，移除Source2/3 proof绑定；Source2仅迁移适配 |
| packages/foundation-native-session/ios/FoundationSessionSource2Authentication.m:1 | 338→203 (-135) | 重写：保留真实认证/匿名限制，移除Source2/3 proof绑定；Source2仅迁移适配 |
| packages/foundation-native-session/ios/FoundationSessionSource2AuthenticationInternal.h:2 | 40→35 (-5) | 重写：保留真实认证/匿名限制，移除Source2/3 proof绑定；Source2仅迁移适配 |
| packages/foundation-native-session/ios/FoundationSessionStorageLeaseV3.h:2 | 50→20 (-30) | 重写：改用Lite身份/内存lease/撤销；保留真实文件锁、签名、取消及排空 |
| packages/foundation-native-storage/android/src/main/java/org/foundation/storage/FoundationRecoverableCommit.kt:125 | 603→543 (-60) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-storage/android/src/main/java/org/foundation/storage/FoundationStorageLegacyBarrierV3.kt:17 | 56→50 (-6) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-storage/android/src/main/java/org/foundation/storage/FoundationStorageLegacyManifestV3.kt:12 | 296→266 (-30) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-storage/android/src/main/java/org/foundation/storage/FoundationStorageLegacyPlanV3.kt:10 | 481→433 (-48) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-storage/android/src/main/java/org/foundation/storage/FoundationStorageLifecycleOwnerV3.kt:16 | 569→512 (-57) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-storage/android/src/main/java/org/foundation/storage/FoundationStorageManagedLockV3.kt:18 | 93→84 (-9) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-storage/android/src/main/java/org/foundation/storage/FoundationStorageProtectedSlotV3.kt:21 | 385→347 (-38) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-storage/android/src/main/java/org/foundation/storage/FoundationStorageScopeV3.kt:9 | 173→156 (-17) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-storage/android/src/main/java/org/foundation/storage/ResourceSessionAuthorityV3.kt:6 | 417→375 (-42) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-storage/ios/FoundationRecoverableMetadataCommit.h:15 | 528→475 (-53) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-storage/ios/FoundationResourceJsonV3.h:3 | 16→14 (-2) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-storage/ios/FoundationSessionCrypto.h:7 | 13→12 (-1) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-storage/ios/FoundationSessionCrypto.swift:4 | 20→18 (-2) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-storage/ios/FoundationStorageLegacyBarrierV3.h:7 | 10→10 (0) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-storage/ios/FoundationStorageLegacyManifestV3.h:4 | 674→607 (-67) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-storage/ios/FoundationStorageLifecycleOwnerV3.h:3 | 43→39 (-4) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-storage/ios/FoundationStorageLifecycleOwnerV3.mm:52 | 628→565 (-63) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-storage/ios/FoundationStorageProtectedSlotV3.h:3 | 441→397 (-44) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-storage/ios/FoundationStorageScopeV3.h:5 | 139→125 (-14) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-storage/ios/ResourceSessionAuthorityV3.h:5 | 202→182 (-20) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-native-storage/ios/ResourceSessionAuthorityV3.m:1 | 463→417 (-46) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-network/src/index.ts:33 | 773→696 (-77) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-release-contracts/src/index.ts:4 | 93→84 (-9) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-release-runtime/src/health-commit.ts:1 | 2→10 (8) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-release-runtime/src/health-outbox.ts:19 | 253→228 (-25) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-release-runtime/src/host-controller.ts:1 | 1153→1038 (-115) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-release-runtime/src/index.ts:122 | 1066→959 (-107) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-release-runtime/src/native-installer.ts:1 | 206→185 (-21) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-release-runtime/src/native-io-v3.ts:3 | 494→445 (-49) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-release-runtime/src/native-storage.ts:236 | 297→267 (-30) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-release-runtime/src/validator.ts:1 | 435→391 (-44) | 改身份边界/保留独立域实现：以installation/environment/generation隔离，realm只管当前callback；身份变化才清理；仅估接口/调用点改动，独立算法保留 |
| packages/foundation-session/src/fenced-v2.ts:2 | 1178→212 (-966) | 重写：新Lite协议，废除逐域fact/receipt；保留过期响应拒绝、取消与清理 |
| packages/foundation-session/src/host-v3.ts:1 | 614→111 (-503) | 重写：新Lite协议，废除逐域fact/receipt；保留过期响应拒绝、取消与清理 |
| packages/foundation-session/src/image-cleanup.ts:6 | 27→35 (8) | 重写：新Lite协议，废除逐域fact/receipt；保留过期响应拒绝、取消与清理 |
| packages/foundation-session/src/index.ts:3 | 216→194 (-22) | 保留或薄适配：新Lite协议，废除逐域fact/receipt；保留过期响应拒绝、取消与清理 |
| packages/foundation-session/src/lifecycle-v3.ts:3 | 710→128 (-582) | 重写：新Lite协议，废除逐域fact/receipt；保留过期响应拒绝、取消与清理 |
| packages/foundation-session/src/restoration.ts:2 | 654→118 (-536) | 重写：新Lite协议，废除逐域fact/receipt；保留过期响应拒绝、取消与清理 |
| packages/foundation-session/src/storage-cleanup.ts:6 | 64→35 (-29) | 重写：新Lite协议，废除逐域fact/receipt；保留过期响应拒绝、取消与清理 |

新增实现预算（拟议路径，不代表已创建）：
| 文件 | 新增估算 |
| --- | ---: |
| native-session/android/…/SessionLiteStore.kt、SessionLiteIdentity.kt、SessionLiteCleanup.kt | 350、180、200 |
| native-session/ios/SessionLiteStore.mm/.h、SessionLiteIdentity.mm/.h、SessionLiteCleanup.mm | 450/60、160/50、220 |
| native-session/tests/legacy-reader-* 与native迁移入口（若旧库不能最小裁剪） | 迁移reader暂留4000–8000行，不复制已有全量核心；封装新增约400行 |
| foundation-session/src/lite.ts、lite-types.ts、host-lite.ts | 300、130、300 |
| 两端Boot Lite新增/改写wrapper（与旧文件目标不重复计） | 实现已计原文件目标，0额外 |
| 新原生/JVM/JS/kill/迁移测试与性能脚本 | 1800–2800 |
| 新API快照/包配置/文档/版本/BOM适配 | 300–600 |

配置/工程清单：foundation.packages.json、foundation.bom.json、根package.json/package-lock.json、apps/mobile/package.json与锁、相关包package.json/CHANGELOG/podspec/build.gradle、生成器templates、CI源码摘要/测试发现、tools/delivery/native-suites.json与test-patterns.json、新公开API快照都按新组合更新；其中生成文件由tools/with-node24.sh node tools/delivery/bom.mjs --write生成，再运行delivery:bom/delivery:check验证，不手改冻结R27。每个文件约0–100行变化，整体300–600行预算，不对BOM格式膨胀伪报产品代码增量。

（不做迁移后，下文“迁移reader 4000–8000行”不再需要，最终净减少按约3.2–3.3万行的上限计。）自动核对实现清单共301文件，当前97,583行、原文件最终目标约61,622行，原文件减少约35,961行。新增生产实现约2800–4000行；另保留迁移reader约4000–8000行（原文件删除估算里已按最终窗口结束计0，必须加回过渡期）。因此不含测试/文档的最终净减少约31961–33161行；迁移窗口内少减少4000–8000行。所有数字为文件级粗估而非承诺预算。

## 附录B：现有测试影响清单

下表来自测试源码实际出现的Session/Boot/candidate/ResourceAuthority等引用与native-suites登记对照；纯data fixture不改，专用runner/helper随对应测试迁移。登记“否”不意味着可忽略：仍可能由默认glob或专项CLI调度。机制删除后先按原断言覆盖拆分，再归档；既有publication性能缺口、gate #5旧契约不能被测试删除掩盖，新Lite路径必须有替代端到端测量。

| 测试文件 | 行数 | native-suites | 处理 |
| --- | ---: | --- | --- |
| apps/mobile/scripts/control-runtime-identity.test.ts | 66 | 否 | 重写适配并保留有效覆盖；不能整文件删除 |
| apps/mobile/scripts/debug-capacity-lifecycle.test.mjs | 513 | 是 | 重写适配并保留有效覆盖；不能整文件删除 |
| apps/mobile/scripts/host-session-debug.test.ts | 1254 | 否 | 重写适配并保留有效覆盖；不能整文件删除 |
| apps/mobile/scripts/host-session-network.test.ts | 347 | 否 | 重写适配并保留有效覆盖；不能整文件删除 |
| apps/mobile/scripts/host-session.test.ts | 1014 | 否 | 重写适配并保留有效覆盖；不能整文件删除 |
| apps/mobile/scripts/release-admission-races.test.ts | 388 | 否 | 替换Boot/身份契约断言；保留崩溃回退/签名/过期回调 |
| packages/foundation-boot/boot.test.ts | 450 | 否 | 替换Boot/身份契约断言；保留崩溃回退/签名/过期回调 |
| packages/foundation-boot/public-identity.test.ts | 261 | 否 | 替换Boot/身份契约断言；保留崩溃回退/签名/过期回调 |
| packages/foundation-federation-build/tests/runtime-identity.test.mjs | 447 | 否 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| packages/foundation-native-app-store/tests/host-wiring.test.mjs | 252 | 否 | 替换Boot/身份契约断言；保留崩溃回退/签名/过期回调 |
| packages/foundation-native-boot/tests/mobile-configuration.test.mjs | 163 | 否 | 替换Boot/身份契约断言；保留崩溃回退/签名/过期回调 |
| packages/foundation-native-boot/tests/mobile-preservation.test.mjs | 260 | 是 | 替换Boot/身份契约断言；保留崩溃回退/签名/过期回调 |
| packages/foundation-native-boot/tests/release-execution-gate.test.mjs | 117 | 否 | 替换Boot/身份契约断言；保留崩溃回退/签名/过期回调 |
| packages/foundation-native-boot/tests/release-failure-journal.test.mjs | 277 | 否 | 替换Boot/身份契约断言；保留崩溃回退/签名/过期回调 |
| packages/foundation-native-deeplink/tests/ios.test.mjs | 253 | 是 | 重写适配并保留有效覆盖；不能整文件删除 |
| packages/foundation-native-http/tests/android-network-cleanup.test.mjs | 131 | 是 | 重写适配并保留有效覆盖；不能整文件删除 |
| packages/foundation-native-http/tests/ios-native-http.test.mjs | 214 | 否 | 重写适配并保留有效覆盖；不能整文件删除 |
| packages/foundation-native-permissions/tests/preservation.test.mjs | 113 | 否 | 替换Boot/身份契约断言；保留崩溃回退/签名/过期回调 |
| packages/foundation-native-permissions/tests/wiring.test.mjs | 134 | 否 | 替换Boot/身份契约断言；保留崩溃回退/签名/过期回调 |
| packages/foundation-native-session/patches/boot-harmony/gate.test.cjs | 295 | 否 | 替换Boot/身份契约断言；保留崩溃回退/签名/过期回调 |
| packages/foundation-native-session/tests/android-debug-execute.test.mjs | 1467 | 是 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| packages/foundation-native-session/tests/android-full-owner.test.mjs | 312 | 否 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| packages/foundation-native-session/tests/android-installed-module-policy.test.mjs | 518 | 是 | 重写适配并保留有效覆盖；不能整文件删除 |
| packages/foundation-native-session/tests/android-source-closure.test.mjs | 35 | 否 | 替换Boot/身份契约断言；保留崩溃回退/签名/过期回调 |
| packages/foundation-native-session/tests/ascii-validation-differential.test.mjs | 130 | 是 | 重写适配并保留有效覆盖；不能整文件删除 |
| packages/foundation-native-session/tests/business-reducer-v3.test.mjs | 932 | 否 | 重写适配并保留有效覆盖；不能整文件删除 |
| packages/foundation-native-session/tests/host-configuration.test.mjs | 181 | 否 | 重写适配并保留有效覆盖；不能整文件删除 |
| packages/foundation-native-session/tests/installed-module-policy-fixture-ios.test.mjs | 374 | 是 | 重写适配并保留有效覆盖；不能整文件删除 |
| packages/foundation-native-session/tests/installed-module-policy-v3.test.mjs | 292 | 否 | 重写适配并保留有效覆盖；不能整文件删除 |
| packages/foundation-native-session/tests/ios-native-closure.test.mjs | 63 | 否 | 替换Boot/身份契约断言；保留崩溃回退/签名/过期回调 |
| packages/foundation-native-session/tests/kotlin-declaration-source.test.mjs | 44 | 否 | 重写适配并保留有效覆盖；不能整文件删除 |
| packages/foundation-native-session/tests/mobile-preservation.test.mjs | 117 | 是 | 替换Boot/身份契约断言；保留崩溃回退/签名/过期回调 |
| packages/foundation-native-session/tests/parser-string-differential-ios.test.mjs | 71 | 是 | 重写适配并保留有效覆盖；不能整文件删除 |
| packages/foundation-native-session/tests/release-runtime-v3.test.mjs | 159 | 否 | 重写适配并保留有效覆盖；不能整文件删除 |
| packages/foundation-native-session/tests/source-equivalence.test.mjs | 81 | 是 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| packages/foundation-native-session/tests/source2-authentication.test.mjs | 141 | 否 | 重写适配并保留有效覆盖；不能整文件删除 |
| packages/foundation-native-storage/tests/ios-legacy-manifest-v3.test.mjs | 142 | 否 | 重写适配并保留有效覆盖；不能整文件删除 |
| packages/foundation-release-runtime/host-controller.test.ts | 1253 | 否 | 替换Boot/身份契约断言；保留崩溃回退/签名/过期回调 |
| packages/foundation-routing/deep-link-inbox.test.ts | 1351 | 否 | 重写适配并保留有效覆盖；不能整文件删除 |
| packages/foundation-session/delivery-contract.test.ts | 178 | 否 | 重写适配并保留有效覆盖；不能整文件删除 |
| packages/foundation-session/fenced-v2.test.ts | 357 | 否 | 重写适配并保留有效覆盖；不能整文件删除 |
| packages/foundation-session/lifecycle-v3.test.ts | 687 | 否 | 重写适配并保留有效覆盖；不能整文件删除 |
| packages/tooling/ci-ios-artifact-actual.test.mjs | 242 | 是 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| packages/tooling/ci-ios-artifact.test.mjs | 343 | 否 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| packages/tooling/ios-candidate-key-signing-actual.test.mjs | 288 | 是 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| packages/tooling/ios-candidate-key-signing-gate.test.mjs | 250 | 否 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| packages/tooling/module-build-receipt.test.mjs | 1055 | 否 | 替换Boot/身份契约断言；保留崩溃回退/签名/过期回调 |
| packages/tooling/runtime-baseline.test.mjs | 548 | 是 | 替换Boot/身份契约断言；保留崩溃回退/签名/过期回调 |
| tests/native/mobile-host/android-candidate-composite-stage.test.mjs | 495 | 是 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| tests/native/mobile-host/android-candidate-enrollment-builder.test.mjs | 450 | 是 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| tests/native/mobile-host/android-candidate-enrollment-gate.test.mjs | 1054 | 是 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| tests/native/mobile-host/android-candidate-enrollment-records.test.mjs | 289 | 是 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| tests/native/mobile-host/android-candidate-existing-root.test.mjs | 188 | 是 | 重写适配并保留有效覆盖；不能整文件删除 |
| tests/native/mobile-host/android-candidate-key-provider.test.mjs | 378 | 是 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| tests/native/mobile-host/android-deep-link-inbox-bootstrap.test.mjs | 31 | 是 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| tests/native/mobile-host/android-deep-link-inbox-files.test.mjs | 267 | 是 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| tests/native/mobile-host/android-enrollment-publication.test.mjs | 586 | 是 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| tests/native/mobile-host/android-lifecycle-v3-policy.test.mjs | 232 | 是 | 重写适配并保留有效覆盖；不能整文件删除 |
| tests/native/mobile-host/android-metadata-adapters.test.mjs | 438 | 是 | 重写适配并保留有效覆盖；不能整文件删除 |
| tests/native/mobile-host/android-schema3-attach.test.mjs | 592 | 是 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| tests/native/mobile-host/android-session-v3-persistence.test.mjs | 1069 | 是 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| tests/native/mobile-host/candidate-commitment-native.test.mjs | 255 | 是 | 重写适配并保留有效覆盖；不能整文件删除 |
| tests/native/mobile-host/deep-link-inbox-store-journal.test.mjs | 29 | 是 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| tests/native/mobile-host/ios-identity.test.mjs | 1141 | 是 | 重写适配并保留有效覆盖；不能整文件删除 |
| tests/native/mobile-host/ios-lifecycle-policy.test.mjs | 54 | 是 | 重写适配并保留有效覆盖；不能整文件删除 |
| tests/native/mobile-host/key-possession-native.test.mjs | 291 | 是 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| tests/native/mobile-host/metadata/ios-candidate-bound-publication.test.mjs | 92 | 是 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| tests/native/mobile-host/metadata/ios-candidate-enrollment-formal.test.mjs | 168 | 是 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| tests/native/mobile-host/metadata/ios-candidate-enrollment-gate-tu.test.mjs | 22 | 是 | 替换Boot/身份契约断言；保留崩溃回退/签名/过期回调 |
| tests/native/mobile-host/metadata/ios-candidate-enrollment-gate.test.mjs | 213 | 是 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| tests/native/mobile-host/metadata/ios-candidate-enrollment-publication.test.mjs | 154 | 是 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| tests/native/mobile-host/metadata/ios-candidate-key-enrollment.test.mjs | 83 | 是 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| tests/native/mobile-host/metadata/ios-candidate-key-provider.test.mjs | 116 | 是 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| tests/native/mobile-host/metadata/ios-candidate-retained-commit.test.mjs | 84 | 是 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| tests/native/mobile-host/metadata/ios-commit.test.mjs | 610 | 是 | 重写适配并保留有效覆盖；不能整文件删除 |
| tests/native/mobile-host/metadata/ios-native-recovery-reason.test.mjs | 42 | 是 | 替换Boot/身份契约断言；保留崩溃回退/签名/过期回调 |
| tests/native/mobile-host/metadata/ios-network-legacy-composite.test.mjs | 98 | 是 | 重写适配并保留有效覆盖；不能整文件删除 |
| tests/native/mobile-host/metadata/ios-prepared-commit.test.mjs | 60 | 是 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| tests/native/mobile-host/metadata/ios-schema3-attach-caller.test.mjs | 246 | 是 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| tests/native/mobile-host/metadata/ios-schema3-attach.test.mjs | 318 | 是 | 拆分替换；仅旧机制用例退役，迁移读取/有效通用反例保留 |
| tests/native/mobile-host/metadata/ios-session-v3-persistence.test.mjs | 566 | 是 | 替换Boot/身份契约断言；保留崩溃回退/签名/过期回调 |
| tests/native/mobile-host/session-deep-link-commit-p1.test.mjs | 36 | 是 | 重写适配并保留有效覆盖；不能整文件删除 |
| tests/native/mobile-host/session-payload-native.test.mjs | 670 | 是 | 重写适配并保留有效覆盖；不能整文件删除 |

表内清单用于评审；实施前还须对被删每个export执行git grep，更新专用runner、fixture与CI发现，确认没有冻结路径/SHA被误改。关键shared helpers为packages/foundation-native-session/tests/native-port-process.mjs、ios-native-closure.mjs、mobile-source-locations.mjs及packages/tooling/tests/android-native-closure.mjs/deeplink-native-sources.mjs：替换旧闭包入口但继续检查真实源、实际权限与私有构造负探针；不放宽断言迁就新实现。
