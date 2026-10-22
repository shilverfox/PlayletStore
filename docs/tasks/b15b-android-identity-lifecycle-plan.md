# B15b Android 身份资源生命周期落地审计与实施切片

状态：**只读源码审计和待开发计划**。没有修改 runtime/native/SDK，没有操作设备、服务或 fixtures。B15a 可恢复提交继续冻结，本文不表示 v3、压缩、四域原生 ACK 或 native Storage lease 已实现。B15a 的56项主机回归、SDK编译和独立真实Keystore进程中断探针不能给本方案记完成。

上位约束见 `session-identity-retention-v3-contract.md`；Android持久化前置见 `b15a-android-recoverable-metadata-commit.md`。两端锁图及边界同时对照 `b15b-ios-identity-lifecycle-plan.md`。已读取公共类型提案 `docs/contracts/session-lifecycle-v3-wire.ts`，第10节记录逐项核对与未决设计。该文件仅是待冻结类型，不能把类型或本文当作 native binding 能力。

## 1. 最小可独立验收切片

| 切片                   | 交付与真实验收                                                                                                                                                                                      | 本片不能宣称的结果                                                                              |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| A1 Session authority   | 内部v2/v3显式分支；受保护enrollment/producerClosedThrough/candidate/confirmation；新增准确candidate、pending cleanup与native ACK策略；原生产函数/FS/WAL故障切点、错账号/票据/旧fence、四域缺一拒ACK | 四域尚未落地时不开放完整v3 Host，不导出可供JS自报domain完成的接口，不用假的domain成功补空缺     |
| A2 Debug + Network     | 真实producer native gate、native registration/publication、准确取消、受信迁移、有界域头和compaction；各自可用独立native probe验证>256生命周期、旧plan/旧owner反例                                   | 单域成功不代表图片/存储已完成；不能只改MAX_RECORDS或删retired数组                               |
| A3 Image               | Session准入、private producer与dispatch/磁盘/grant/view发布gate、真实临时资源索引、主线程清空屏障、cleanup原生确认；实际Image函数与view caller分层验证                                              | 独立index的prepared状态不再冒充NativeSession授权；JS只传identity不足以证明当前身份              |
| A4 Storage             | native lease +受保护全域manifest/epoch +原子写/CAS/backup/cleanup；generic路径旁路全部封禁；旧实例、同账户新epoch、源/目标跨域rename、每个write cut回归                                             | TS账户JSON或generic lock token不能签发native completion；不是只把prepareSessionIdentity换个包装 |
| A5 迁移/压缩与Host集成 | 按统一wire整合四域native confirmation、Query settled、admit替代空anchor；保留数据升级；10000次匿名/认证恢复及跨账户混合producer，实际字节/磁盘/alias有界                                            | A1–A4未全封口不能v3 ready；不能复用B14/B15a runtime ID或旧包实测给v3验收                        |

A2/A3/A4可以独立派工，但都依赖A1的authority/schema与统一wire；A5不是可省略的“接线”。初始实现不需要永久签名历史token；真实native pending才completed，普通历史只retired-covered，已压缩oldclear明确拒绝。

## 2. NativeSession 与 Host 实际挂点

行号为当前只读源码定位，后续以符号为准。

| 当前源码/符号                                             | 源码事实                                                                                                  | v3 必须做的改动                                                                                                                                   |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FoundationSessionPackage.kt:41–66` decode/read/write/wal | payload schema2；完整state.enc已走WAL1/private commit anchor；Debug/Network仍独立旧floor                  | 显式内部schema3，不在旧对象上默认补空lifecycle；load/save/payload-floor policy双分支；v3域头/确认和公有state同一candidate提交                     |
| `:98–108` validate                                        | exact顶层含state/credentials/pending/receipts/networkRetirements/debugRegistry，未知lifecycle现在会拒绝   | 新字段、域头、负水位哨兵均严格schema；原generation/revision数字校验不能全局放宽为-1                                                               |
| `:167` attach                                             | Boot→Session锁内先store.read，再换boot/realm、bump revision并write                                        | 保留先恢复WAL；在发布新realm前确认可信load/迁移状态；不能持Session锁反向等Image/Module/Storage盘点                                                |
| `:173` begin                                              | 捕获old/cleanupPrevious，generation+1，tombstone，新pending ticket；会复用更早pending.cleanupPrevious     | 同提交关闭**实际before generation**的producer并推进closedThrough，重建当前ticket的confirm容器；不能只关闭更早cleanupPrevious而漏掉失败候选代      |
| `:174` acknowledgeCleanup                                 | 当前只验证JS数组五个名字                                                                                  | enrollment后禁止这条旧ACK作为证明；新增native v3 ACK只读Session内四域准确确认，Query本地结果另报                                                  |
| `:175` commit                                             | 仅要求ticket已ACK、account/credentials匹配及intent约束                                                    | 再校验native登记的exact candidate/ticket/identity；commit outcome解除无用candidate/confirmation，保留真escrow依赖                                 |
| `:176–178` refresh/fail                                   | refresh只revision；fail会generation+1并保留旧cleanupPrevious                                              | refresh不能重开旧代；fail同提交关闭当时generation/candidate；orphan引用先reconcile，不按失票直接删资源                                            |
| `:180–185` Debug transition/committed + writeDebug        | handoff escrow随begin/fail/commit进入同一持久事务                                                         | lifecycle outcome与escrow变更同一原生提交；不得两笔写造成candidate已释放而escrow还指旧代                                                          |
| `host-session.ts:267–297` preCommit                       | anonymous无条件Debug.prepare；authenticated先打开空Storage anchor并prepare mapping，再Image/Debug prepare | 改为native prepareCandidate→四域admit；无producer不分配资源row或业务epoch；不创建永久空anchor                                                     |
| `fenced-v2.ts:584–658` coordinator transition             | begin→真实cleanup→JS-arrayACK→authProvider→preCommit→commit                                               | 新v3分支：native pending cleanup确认→native ACK；auth后prepareCandidate并admit；继续保留真实旧QueryClient cancel+clear/settled；没有fallback旧ACK |

当前exact candidate缺口：Debug.prepare在transitioning时只检查“cleanup已ACK+同代”，各域尚无原生共享的 `{ticket,identity}` 账号准入记录。v3必须先native prepareCandidate，再让admit核对同一候选；候选身份不是active，不能下载、执行或写业务KV。匿名候选仍accountId:null，不能变成伪账户字符串。

wire已区分：`CurrentV3={protocolVersion:3,identity,fence}` 是active identity与同代fence；`CandidateContextV3={protocolVersion:3,identity,currentFence,transitionTicket}` 带已ACK的准确pending ticket；`PendingCleanupV3={protocolVersion:3,previousIdentity,currentFence,cleanupTicket}` 是旧previousIdentity与当前fence/ticket。旧gen不能继承“identity.generation==fence.generation”的Current类型。

`candidateAuthorization` 仅保留当前pending一个槽，native keyed commitment精确绑定ticket/身份/credentials，包含refreshToken缺失与存在的区别；commit必须比较同一目标，不能仅比较账号。四域admit只向这个槽记录coverageId，不产生资源row。另有最多四个`candidates`恢复引用，表示尚未reconcile的失败候选等受保护引用；它们不等于四个可登录的当前authorization。commitment和凭据不进入public receipt/日志。

## 3. Debug：注册、物理生产、发布与退休

| 实际入口                                                                          | 已有门禁/不足                                                                                                          | v3 掛点                                                                                                                                                       |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `host-session-debug.ts:554` beforeResolve；`DebugController.ts:239–250`解析/fetch | JS先prepare后读取QR session；尚未知道服务端debugSessionId                                                              | 原生admit当前身份；解析前的scan/JSON transport要有准确native current owner/purpose，不能因尚无server SID而跑无身份下载                                        |
| `host-session-debug.ts:538–550` beforeInstall                                     | 持久registerIdentitySession，早于artifact fetch/install                                                                | v3 register创建真实live，要求active/current fence+coverage+native owner；不由Host preCommit创建空row                                                          |
| `:453–490` beforeCreateStage；`native-storage.ts:63–70`                           | JS hook登记stage后genericFiles.mkdir                                                                                   | 保留顺序，但native mkdir/download必须验证同一登记/lease；只hook成功不构成覆盖证明                                                                             |
| `:307–340` beforeCreateRepair；`native-storage.ts:101–111` commitStage            | 在写journal/quarantine前登记准确repair                                                                                 | native journal写/隔离/restore/commit的每个路径动作核对owner与登记；锁内fresh-plan、WAL耐久后才允许相关I/O                                                     |
| `:509–535` beforeExecute；`DebugController.ts:350–359`                            | markIdentityExecuting早于execute，current realm执行返回reload-required                                                 | 真实import/fileURL授权也需当前native permit；持久记录executionRealm要在执行入队前；不持Session锁跨JS evaluation。退役遇同realm执行仍restart-required，不能ACK |
| `host-session-debug.ts:345–449` register/clear/consumeHandoff                     | 11方法准确owner/digest/current fence，restore-only escrow                                                              | 沿用精确约束；未知clear保持UI pending。完整旧completed记录可零I/O幂等；压缩后oldclear=E_HISTORY_PRUNED，不能找新link删                                        |
| `FoundationDebugModule.kt:81/121` scan/reload                                     | raw旧接口只有owner/id和internal/foreground限制，没有Session fence                                                      | enrollment后不能让这类managed producer绕开原生current owner gate；scan可以单独登记瞬时owner，不假装已获server SID。正常accepted reload不清handoff             |
| `FoundationSessionDebugIdentity.kt:32–62` operate                                 | Boot→Session原生注册、stage/repair/executing/handoff校验，writeDebug已WAL保护                                          | 真实注册接coverage/candidate/active状态；v2入口对已enrolled managed域明确拒绝；不悄悄把unknown变empty                                                         |
| `FoundationDebugModule.kt:166–204` cancelIdentityOwners/cleanup                   | 持久retiring后捕获Task引用，Session外取消；main fresh-plan取消scan/reload；complete Module锁内fresh-read/清理/finalize | 保留全部对象引用和锁顺序；新native confirmation只在物理/发布屏障完成后写。compaction同样不能用等锁前plan                                                      |

`DebugHost.tsx:230–258` 仍使用protocol1 NativeDownloader、NetworkTransport和genericFiles；`:283–291` Repack文件URL也无identity参数。这是v3必须封口的真实consumer，不是一个仅靠增加registry字段能解决的问题。普通public release artifact路径可保留自己的用途授权；Debug managed路径必须单独native授权，不能拿“public files兼容”放行它。

## 4. Image：当前ledger不是Session gate

当前 `FoundationImageModule.kt` 中所有private路径都需要核对：

| 源码点                                                   | 现有事实                                                                                                    | v3 生产/发布门禁                                                                                                        |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `:136–145` identityOperation；`:271–283` validateInput   | prepare/select/cleanup只有identity，验证安装文件/appId/自报generation，无Session full fence或pending ticket | admit候选/active分开；select只能准确active，cleanup只能native pending；匿名admit可证明无private资源，但不能创建账户缓存 |
| `:103–123` spec；`:147` current                          | local account/generation/selection；identity==null仍有legacy private路径                                    | enrollment后禁managed legacy私有路径；请求必须native current身份/lease，不能以JS accountGeneration代替                  |
| `:186–188` load任务创建；`:217–218` read远程call.execute | 本地Task记录/取消标志，网络开始前没有Session gate                                                           | 在native gate内持久登记/核验并创建/派发准确Call，离开锁等待网络；退休后不再允许旧dispatch                               |
| `:193/196` cache hit、disk read                          | publish仅Image monitor→Image OS indexprepared                                                               | cache/disk读取也要current native gate；旧缓存不能绕过Session切换                                                        |
| `:200–207` decode完成、磁盘temp/rename、grant/token      | 分别publish；磁盘`.incoming-*`由本地代码产生                                                                | temp/namespace先登记；memory、disk rename、grant、Promise publication都再次核验；迟到decoder不能发旧token               |
| `:234–241` render/bitmap                                 | Image monitor/OS锁与local current/grant owner                                                               | native current fence/lease再核验；已退休view实际清空后才能确认，不把排队post当完成                                      |
| `:128–145/:345–351` retire/cleanup                       | 精确Task/cache/grant/selection退休，main refresh后resolve；identity目录删除后completed                      | 持久retiring先行，捕获准确本地对象；两段main屏障；域head先耐久completed，再Session exact pending confirmation           |

不能在Image monitor/OS锁或Session锁内同步等待main回调；main render又会拿Image锁，形成死锁。顺序应为短临界区标记/取引用→释放锁→主线程屏障→重新取Image→Boot→Session fresh-plan/finalize。跨进程不能声称本进程cancel已释放别进程内存；后续发布必须被全局Session/域head拒绝，无法证明已完成的物理引用继续pending。

Image enrollment还要盘点旧 `cacheDir/foundation-images-private-v1` 与新identity私有root；未知旧account-hash目录不能因为TTL已过或新index为空就自动归属/清全局。public缓存有独立配额，不能混为账户清理证明。

## 5. Network：有fenced request，仍有未封口producer

- `FoundationNetworkModule.kt:109–120/:182–233` requestFenced在真实`call.enqueue`临界区经 `FoundationSessionNetwork.withFence` 验证FullFence/current identity并仅native注入凭据；`:97–101` finish也经同gate。v3替换退休查找来源，**保留这些授权检查**，auth:none也不放宽fence。refresh后调用方每次重新capture revision。
- `:123–131` retireIdentity→`FoundationSessionPackage.kt:130–147`：当前持久追加hash，随后取消匹配Task并resolve。v3先耐久retiring，再准确Task引用取消、关闭publication、确认；若取消要出Session锁，就不能在取消前写最终completed。绝不按可复用requestId/owner重新查新Task。
- `:145`旧request、`:251`download、`:377`upload仍protocol1；download创建stage/partial（`:280–296`）、写/fsync/rename（`:315–344`）；upload读取source并创建snapshot（`:425–454`）。这些不是requestFenced已覆盖的能力。enrollment之后managed用途必须换有native identity/lease/purpose的受控入口，旧入口不能读取/写入受管路径或承载账户请求。
- `:83–95` finishRaw是Task对象相等/单次完成保护；`:501–509` Debug cancellation snapshot保留。task-map monitor中不得反向获取Session；finish wrapper在monitor外进入Boot→Session。
- `:363–373` progress事件也要纳入新fenced task的发布审计，避免旧代事件带新owner/requestId被误接收。

取消只证明本进程可达对象和native publication失效，不证明远端服务器没收到包。旧raw模块若仍有不明身份Task，不能由“current map没找到”签发covered-empty；迁移要真实quiesce/准确登记或restart-required，不能清所有未知owner当修复。

## 6. Storage：native lease与封旁路必须一起交付

现状：`foundation-storage/src/index.ts:253–370` accountState/writeAccount是TS维护的普通JSON；identityTargets、cleanupReceipts分别累计256；`:644–688` prepare/lookup只持久保存映射；`:703–776` cleanup记oldEpoch→nextEpoch并覆写scope无数据tombstone，完成receipt长期保留。`:399–578` load/write/CAS/backup主要检查普通JSON与TS缓存epoch。它们提供文件一致性，不是native Session身份或anti-rollback权威。

待交付：

1. 新 `FoundationStorage` native模块与受保护Storage head，专用purpose/AAD/alias/domain、WAL/schema/稳定校验。当前B15a helper只接受session/image，不能冒用其domain来存Storage；新增域须显式扩展并完整回归。
2. `openStorageLeaseV3`只对active exact identity/module签发leaseId/accountEpoch；同代模块共用账户epoch、同账户新代新epoch。candidate admit不创建业务epoch；匿名无账户资源仍要native空域证明。
3. Native恢复scope/路径/期望revision，读、set/remove、CAS、schema迁移publication、backup/restore都带native lease +fresh full fence。JS schema纯校验可保留，最终read/publication和原子CAS由native核验，不能传任意path或捕获最新epoch修旧mapping。
4. native原子写计划先持久登记temp/target/backup，再I/O，发布后清writer pin；cleanup先retiring/拒旧lease/排空写者，再准确旧epoch物理清理/fsync、域完成与Session确认。旧store/oldCAS/旧backup/旧cleanup重放不能触新epoch。
5. 不复用现有TS `ScopedStorage.lock()`包住会自行获取同一OS锁的native lease调用；generic fd lock不是可重入租约。native事务自行持Storage锁并原子完成；否则同进程不同fd也会自锁。

推荐新v3数据根放 `filesDir/foundation-managed-storage-v3`，在generic `filesDir/foundation`之外；native受保护manifest在noBackup独立root。此建议不改变统一wire，具体root名需Root/两端冻结。旧 `pointers/storage/`、`pointers/storage-accounts/` 迁移期间归native migration owner，不能让旧SDK继续写入后再被补签采纳。

封旁路清单必须逐一验收：

| 入口                                                                    | 必须覆盖的检查                                                                                       |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| FoundationFiles readText/readBase64/list/listChildren/fileUrl           | managed私有root读取/枚举/执行均要求native授权，不能只有写受限                                        |
| writeTextAtomic/writeBase64/mkdir/remove/removeTree/clearDebugNamespace | managed root与旧迁移root均封；祖先目录递归操作不能间接命中受管子树                                   |
| commit/moveDirectory                                                    | **source和destination**都验证；不能从managed重命名到public后读取，或把unregistered临时文件移进去洗白 |
| FoundationSecurity.inspectFile                                          | 现直接读取`files/foundation`任意受控handle；同样需要managed授权，不能成为旧epoch读取旁路             |
| NativeNetwork download destination/upload source/snapshot               | Debug受管stage和任何旧Storage临时路径不得借protocol1访问；native lease/purpose而非JS字符串前缀自报   |
| Image controlledFile、Repack fileUrl/readText、repair恢复               | 同一native managed-path策略；known public release artifact可按其用途授权，不得覆盖account/Debug资源  |

新root隔离只是减少旁路面，不能替代对旧root、Debug路径、跨根move及外部consumer的完整盘点。generic `acquireModuleLock`目前允许任意符合格式的名称；Storage lease不能把拿到这个token等同于所有权。

## 7. 有界compaction与受保护引用

每安装域/每固定environment最多三个槽；不能按无限账户建watermark。NativeSession持久推进producerClosedThrough，域head保存coverageStart/retiredThrough +有界live/legacy。不存在row只有在**可信enrollment且全部native producer封口**的范围里才代表空代。

压缩在对应资源OS锁后fresh-read，短暂Boot→Session取得最新权威：新水位不得超过closedThrough，不得越过最早protected generation。current、准确pending.cleanupPrevious、candidate、未完writer/task/publication、stage/repair/quarantine、selection/grant/view屏障、executionRealm、handoff/escrow source/eligible/restoreTicket均受保护。已物理完成但仍待SessionACK的old identity也先pin；ACK/commit outcome确认无引用后才能回收。

压缩只删除已证明完成的**元数据**，不再按旧namespace/owner寻找并删除当前资源。A.gen10完成→压缩→B.gen11复用namespace/owner/requestId时，A历史请求零delete/cancel；普通历史receipt仅证明generation范围，不能证明A账户曾存在/用于ACK；oldclear缺准确record为history-pruned。current pending则由NativeSession准确previous+ticket授权，对范围内旧目标可以completed并写当前确认。

失败preCommit orphan不能直接忘掉；native outcome关闭候选代，逐域reconcile相关已登记资源后再移水位。历史operation receipt只回放公有结果、不重新授予资源，不形成无限pin；仍在恢复中的操作例外，按有界in-flight引用保留。

## 8. 实际容量与持久事务预算

现有上限同时存在才是真实约束，不能把某个count当容量保证：

| 现状             | 容量事实                                                                                                                                                   |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Session          | 密文1048576bytes、plaintext最多1048547；256个LRU operation receipt、公有快照、credentials、Debug、Network共用这一个预算                                    |
| Network旧history | 12000个64hex的compact JSON数组本身804001bytes，尚不含任何Session/Debug字段；只把history上限调高会先突破1MiB                                                |
| Debug            | 身份256、每身份64session、每session256stage/256repair只是结构上限；按合法长度的ASCII路径构造一个重session约333810bytes，64个约21MiB，不可能同时放进Session |
| Image            | index密文262144、body250000、256身份；256个长账户空记录示例约113409bytes；仍要加selection/live/temp/coverage元数据，不能按身份数量单独判定                 |
| Storage          | 旧单账户JSON1MiB、scope4096、receipt/target各256；没有全域无限账户/数据/历史磁盘配额或native protected head                                                |

上述JSON尺寸为compact UTF8/ASCII构造估算，不是原生最大内存/性能实测。实现必须每次按**实际原生序列化的UTF8与最终密文字节**preflight；Unicode/转义、private WAL编码、迁移前后双份和临时文件都要算，且必须在任何floor advance前失败。

建议供Root冻结的首版预算（不是已实现capability）：

- Session 1MiB不变：public/credentials/pending <=96KiB，lifecycle/candidate/confirm/migration摘要<=64KiB，Network新head<=32KiB，Debug live/legacy<=384KiB，recent operation receipts<=256KiB；合计832KiB，余192KiB留schema/编码与演进余量。所有分区之和仍受最终总密文限制，不把余量当可无限借用。
- receipt按count+真实bytes双限制，淘汰只限无in-flight引用的历史项；当前pending/outcome恢复所需项pin。旧operation inspect超出保留期明确unknown，不变成隐式重执行。新保留策略须写进统一v3合同，不能暗改v2保证。
- Debug维持最多256个同时需要保留的live/legacy身份和64session结构上限，但bytes预算先到就精确capacity拒绝；普通无producer启动不消耗row。不能宣称64个最大repair会话保证同时可用。
- Image沿用250000byte body/262144byte cipher，live+legacy合计至多256，真实临时资源/引用有界；不持久复制每张缓存文件的完整路径列表，可用原生固定身份目录所有权+受限temp索引。64MiB私有磁盘范围与32MiB decoded memory配额继续独立执行。
- Storage新native全域head建议1MiB，scope/lease/writer均count+bytes双限；KV record保留现有<=1MiB的显式schema预算。总data/backup/temp另设可发布的全域配额（建议默认64MiB，待产品/Root定），不能4096scope×1MiB隐性承诺4GiB；退休epoch/tombstone、临时计划、旧alias都必须真GC。
- 不把四域所有head塞回单一Session：Image/Storage独立受保护头，Session只存准确摘要/确认；Debug/Network若选择独立侧文件也要有受保护head/digest和完整恢复协议，不能用ordinary JSON旁路“解决容量”。

B15a WAL1上限Session1463701bytes、Image415125bytes，已经是前置而非本片重新放宽的理由。v3新头/sidecar必须重新计算候选/prepare/双份峰值、至少2MiB WAL限制、磁盘free-space和事务前预算；不能序列化超限后才想办法清历史。

## 9. 可信v2迁移、旧history和锁图

先按原schema/floor/privatecommit完整恢复/验证旧v2，再建立显式migration；不能默认加空lifecycle。B15a现有WAL固定Session `[network,debug,commit]`、Image `[image,commit]`，v3如果扩展域/向量，loader必须先能恢复未完成旧WAL，再按固定白名单迁移向量处理新candidate；不得从日志任意字段动态选择alias命名或跳过旧floor校验。

native migration最多一个，记录id、准确source/target digest、phase/完成域；先各域新头耐久，再Session确认/发布enrollment。新的coverage起点E取可信native当前代，初始R=E-1只覆盖E以后，不给更早缺失代补签。旧prepared/retiring/selected/repair/escrow的准确映射保留legacy到物理结案。unknown stage/journal/quarantine、opaque secure旧密文、缺storage/image/debug身份mapping、symlink/FIFO、floor领先无candidate都保持blocked，不reset。

Storage旧JSON不能证明安装前未被篡改；只有准确native current/pending +匹配epoch/scope/全量盘点可在受控迁移建立新信任根。重新hash不等于可信。Image旧private-v1目录也要真实盘点，不按TTL或新index空猜无历史。

**Root已确定Network legacy history必须保留**：它只有不可逆identity摘要，不能由数量/最大值推generation水位，也不能反解accountId。保留最多12000个、迁移后只读永不追加的native legacy negative hash集，继续验证原Session受保护的准确摘要/floor。不能凭fresh/quiescent或v3已封口就废弃该negative authority；v3新退休只走bounded coverage。它与各域最多256个未结案legacy资源mapping是不同结构。缺/坏历史集仍blocked，不能补空、截断或重算成新水位。

### 9.1 Immutable legacy sidecar方案

保留在Session内可维持既有信任，但804001bytes的set与第8节Session预算无法同时容纳。外移必须是native认证不可变资产，不是generic JSON文件；以下是**需要Root、wire与iOS peer共同冻结的设计提案**，尚未实施。

固定private root建议为 `noBackup/foundation-session-v2/legacy-network-v3`，实际必须复用真实Session root解析器并冻结名称，禁止JS路径。每安装域至多一个不可变snapshot，不按账户、generation或migration次数持续归档；内容是完整原set（含全部environment的原identity摘要），不是三个猜测分类后的set。保留原数组顺序及唯一性校验，沿用原native retirementDigest，不能排序后重算并冒充原floor摘要。

wire已补 `LegacyNetworkSource / LegacyNetworkAssetReference / LegacyNetworkAssetPlaintext`：完整sourceVersion/sourceSessionCipherHash/sourceSetDigest/sourceCount/sourceFloors，引用追加formatVersion/purpose/installation/appId/domain/assetId/cipherHash，plaintext追加完整原keys。Android sourceFloors绑定network/debug/commit，iOS绑定protected/fileanchor原完整记录。此处采用该平台联合类型，不另外定义只包含network floor的简化版本。

sidecar使用独立AES-GCM purpose/AAD绑定以上安装域、固定asset版本和原source binding；认证plaintext保存完整原set和相同binding。Session schema3保存完整ref，由其全cipher commit anchor保护。加载时同时验证raw cipher hash、AEAD、exactschema、set计数/摘要及原v2 floor关系；旧floor验证不能因为array从Session移走就省略。若将原floor退役，需要另行批准同等authority接管证明，本片不默认删除。旧不存在network floor且set为空时，也按实际v2校验结果显式编码，不能伪造一个存在过的floor。

### 9.2 多文件提交、恢复与孤儿规则

仅有 `MigrationTransaction.sourceDigests/targetDigests` 不足以恢复丢失candidate。为避免“sidecar已耐久、Session candidate尚未保存”的洞，建议单独purpose的认证composite migration prepare：完整绑定migrationId/installation/app、before Session原始cipher hash及固定floor向量、原set source binding、准确sidecar candidate bytes/hash、准确Session candidate bytes/hash及其固定floor计划。最终Session candidate已包含目标ref及migration完成结果，不能恢复时重新随机加密成等价cipher。所有schema、字节预算、候选和floors在任何advance前验证。

1. 持Boot→Session锁，先恢复既有B15a WAL和任何本次migration prepare；完整验证before。迁移封闭状态阻止并发attach/普通mutation越过本事务。
2. 写认证composite prepare、文件和目录fsync、从磁盘读回并认证；此时还没有floor advance。prepare本身的原子tmp处理仅清严格native命名且已认证归属的候选，未知文件不认领。
3. 原子发布exact sidecar、fsync并读回认证/hash。固定目标已存在只接受完全同cipher hash；不以“能解密/内容等价”覆盖另一份资产。
4. 将prepare内的exact Session candidate交给B15a的固定floor原语，先耐久其Session WAL，再advance floor/发布。这需要明确的native exact-candidate internal入口及prerequisite验证，不能调用现有普通save重新生成cipher。既有WAL恢复前检查本migration资产依赖，不能先恢复Session引用到缺失资产。
5. 重读Session、sidecar、全部floors均为exact target后，再删除本次composite prepare与其已证明可删除的tmp并fsync。正常以后只读验证sidecar，不改写它，不追加退休项。

| 中断/观察                                                                                     | 允许恢复                                                                  | 禁止行为                                             |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------- |
| prepare未耐久，before有效，只有strict受控tmp                                                  | 原子写器按已定义tmp归属规则处理；before authority不变                     | 因找到一个未知sidecar就猜迁移完成                    |
| prepare耐久，sidecar缺或仍未发布，Session仍before                                             | 验证完整prepare+before/floors，先发布同一sidecar，再同一Session candidate | 生成新coverage/新candidate替换hash                   |
| sidecar已exact target，Session仍before或Session WAL/floors合法前缀                            | composite恢复先验证资产，再B15a向前完成exact Session candidate            | 先删原floor、回滚Session或把sidecar当当前authority   |
| Session与floors已after，sidecar exact target                                                  | 校验后仅GC本事务journal/tmp                                               | 再运行物理cleanup或删其它namespace                   |
| Session引用存在但sidecar缺/坏，未知orphan，错安装域/source/version，第三份cipher或缺candidate | recovery-required/migration-required，保留证据，阻新mutation              | 从其它文件猜set、补空、删除未知文件再fresh bootstrap |

session与network资产位于同一native gate，不引入Session→Module/Image/Storage锁；其它域仍逐域确认。多文件资产方案并未改变public wire，但必须扩展private migration plan/Network references/loader，不能只在文档加ref而不实现前置恢复。

### 9.3 Root批准的迁移journal预算，尚未实现

新composite prepare不能直接复用2MiB WAL上限：804001byte原hash-array经AEAD后约804030bytes，最大1MiB Session cipher，两份各base64再封认证envelope可能约3.3MiB。Root已批准**单独且仅迁移使用的4MiB物理文件上限**，metadata另限64KiB，仍以真实原生最终编码preflight；既有普通Session/Image WAL的2MiB限制不变。wire已补双candidate `NetworkLegacyMigrationPrepare/Envelope` 与sessionTransactionId；不能把普通save重新加密当exact candidate入口。

Root同时批准事务磁盘16MiB预算，还不含Image/Storage业务数据。实现按before/after Session、sidecar、composite prepare、Session WAL、各自atomic tmp同时存在的最坏峰值预检，精确编码测量不能用本节估算替代；4MiB不是普通账本扩容。必须验证实际whole bytes、exact limit/limit+1、short write、文件/目录fsync失败及disk-full；超限preflight在任何floor与资产发布前失败且不产生authority写入。最终稳定存储只有一份legacy sidecar、一个Session head和原floor固定锚，不留无限candidate归档。

```text
Debug producer/physical cleanup/compaction:
  ModuleStore OS lock -> Boot gate -> Session OS lock -> WAL
Image select/read/private publication/cleanup/compaction:
  local Image monitor -> Image OS lock -> Boot gate -> Session OS lock
Storage lease/read/write/CAS/cleanup/compaction:
  native Storage OS lock -> Boot gate -> Session OS lock
Network dispatch/result/retirement:
  Boot gate -> Session OS lock -> short task-map monitor
```

禁止Session锁里等待Module/Image/Storage，禁止互嵌外域锁；cancel捕获对象后Session外执行。跨域迁移/confirmation先域头耐久再进入Session，失败可重试，不回滚已清数据。Image主线程屏障在释放锁后等待。新增native Storage不能套用旧TS外层同名fd锁。取得锁后必须fresh-plan，超时继续pending/blocked。

## 10. Wire对齐与最终验收清单

已读actual提案的核对结果：

- Session新增 `getLifecycleCapabilitiesV3 / ensureLifecycleV3 / prepareCandidateV3 / acknowledgeCleanupV3 / inspectLifecycleOperationV3`，v2 attach/execute/inspect公有返回保留；schema3旧JS-arrayACK明确 `E_LIFECYCLE_V3_REQUIRED` 且零写。capability必须四域完整才广告，A1单片阶段不填假的true。
- Current/Candidate/PendingCleanup采用第2节exact形状；candidateAuth单槽与恢复候选引用分离。receipt共用v2 operationId命名空间，跨kind复用拒绝；历史recorded结果不授予当前fence/账户能力。结果未知/裁剪不能改operationId重执行，以免制造第二次副作用。
- 四native域为单数 `debug/image/storage/network`，不能误用v2 `images`与`query`。ACK只消费native保存的四域确认；`QuerySettlementV3` 是真实cancel+clear/settled或准确新realm无旧heap的本地证据，不是原生第五域，也不能由超时推出settled。
- `inspectRetiredIdentityV3` 是generation-only `retired-covered`，无account/owner/namespace，不能用于SessionACK。当前native pending使用另一个准确类型可得到completed；已压缩oldclear返回 `E_HISTORY_PRUNED` 零资源I/O。
- Storage open/read/write/inspect严格native lease+fresh Current；write经expectedRevision CAS，recent operations为字节有界，missing/pruned不能报committed。与wire peer进一步确认：本稿backup仅用于native atomic plan内部故障恢复，不开放业务backup读取/restore产品API；若需兼容该显式产品能力，必须另补typed native lease入口，不能退回generic读取。TS现module/account长度边界与新`PathSegment<=256`须显式适配，不静默放宽旧scope规则。

wire后续已补第9.1–9.3节legacy Network资产ref、平台sourceFloors、exact双candidate prepare与Network references，Root批准迁移4MiB/metadata64KiB/磁盘16MiB。剩余待两端最终冻结：四域producer exact子合同及loader/多文件恢复调用图；Storage显式业务backup能力是否另立范围；其它最终分区/数据磁盘预算。上述缺口已抄Root、wire与iOS peer；本文没有擅自修改公共wire。任何冲突先统一合同，不在Android定义另一套public wire。

- [x] 实际Session、Debug、Image、Network注册/发布/退休挂点和Host preCommit/ACK均已定位。
- [x] Storage nativelease、generic双向路径封禁、原生确认与正确锁图已列入必需范围。
- [x] 有界水位/protected refs、字节预算、WAL迁移边界及legacy Network决策已说明。
- [ ] 公共wire/预算/legacy Network策略由Root冻结后才开始实现。
- [ ] 各片实际生产policy/FS/OS锁、故障cut与旧合法密文回放、同namespace/owner重用反例。
- [ ] 10000次真实Host混合生命周期；累计记录/总字节/磁盘/alias有界，真活跃满额仍诚实阻断。
- [ ] 新runtime/modules/完整二进制/保留数据升级、Android与iOS各自端上证据；Harmony另列，不由本计划代替。
