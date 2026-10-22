# iOS C05 S3c 私有 Journal：设计冻结前简报

状态：私有源码/host候选，源父级为冻结 S3b R2 source1080；未合 Root。新Journal TU未做iOS SDK/设备/OS Keychain验证。作者误执行旧Crypto/Files回归的6次SDK target操作单独记录在后文；不能称全任务SDK0。实现仍待Root独审，不把host通过当物理断电耐久或原生来源授权。

## 输入与边界

父 archive SHA256 `89b9154dd1222906965e8c273d6b396fed78eb63680ad277e198fabe52fafb99`；source-inputs array1080 SHA256 `b687d43882dc9a9c959bff492aa920af58a6f63fddfa3d15e42bf83ae96d8735`。解包只允许1080个清单相对普通文件、逐项核长度和SHA。Root/R2文件不改。

以 Android S3c 已冻结合同为语义基准，以 iOS S3a 已实现 FDIP/FDPT、S3b R2 真实 existing Keychain 读取及末次准确32B材料GC、FDIBF2协调锁和FDIF1真实Inbox lease为机制。旧 next-proposal 的 JSON/base64 格式只是历史草案，已由二进制 S3a 替代。本片不改canonical schema/URL/平台、S2 fresh/BOUND/seed、S3a格式、默认开关、桥接、Store/Ingress/Session及业务来源授权。

Journal API拟为native-private `ForCurrentApp()->commitSuccessor(NSDictionary*)` / 无参 `recoverExisting()`；调用者只交待验证的完整后继账本，不交scope/key/alias/路径/tx/密文/durable Boolean或回调。scope和existing AES在同lease从app-fixed真实namespace、binding、marker取得；tx由native UUID生成。返回私有构造 immutable JournalObservation：committed/stable/discardedUnprepared、完整canonical防变副本、version/frameHash。其语义仅为关闭前验证的事实，离锁不是永久current/received/grant/exactly-once。

## 格式复用，不增加协议字段

正式active `inbox.enc` / temp `.inbox-state.part`；正式WAL `inbox.prepare.enc` / temp `.inbox-prepare.part`。原固定 `inbox.lock` 和36B `installation.id`，外层协调目录/binding同原S2。

active沿用FDIB/S1。WAL逐字节沿用FDIP：magic4 + format1 + role1 + U32BE sealedLength4 + nonce12 + ciphertext + tag16。AAD固定prepared purpose、精确header、native expected app/install/ios。FDPT body固定168+A+B+C，app ASCII长度A 1..256、installation36、platform discriminant2、native tx lowerUUID36、before/after U64BE与SHA256、两原FDIB长度和准确字节。双方账本每次都完整认证解码并ValidateSuccessor；after=before+1且≤9007199254740991。恢复不生成新tx/nonce，不重封任何原frame。

canonical≤524288；active≤524326；FDIP≤1049114；physical active/temp≤786432、prepare/temp≤1572864、root≤4194304。最大prepare-temp peak1573476、candidate-temp peak2097802；首次精确incoming=prepared+candidate，最大1573440，实际可用空间≥incoming+65536即最大1638976。预检不预留空间，每个effect重新实际库存/空间检查。Keychain仍stable8/peak9、sentinel10；不宣称OS item剩余空间可预知。

## 私有实现边界与权限

1. 复用 `FDIH3::detail::Access` 封闭head/AES/lease，不新增公开key getter、account/delete或文件发布回调。Journal facade只能调用封闭完整操作。S3b ordinary `advancePrepared/collectPredecessor` 保持原严格分支，R2末次 expected32B material比较和same-lease/formalW observation不可弱化。
2. outer真实Bootstrap coordinator→inner原FDIF1 Inbox物理锁，同一次操作持同一组lease。不能重新取Inbox锁、打开第二lock inode FD或从prepare-only RO升写。
3. 新增仅friend可造的 Journal-existing 工厂到FDIF1和FDIBF2；私有context只使两个Inbox temp允许0..原cap。外层bootstrap inventory也必须理解这两个空temp，否则恢复根本不能进入。formalactive/WAL、bindingtemp、marker、目录、锁、未知leaf、mode/uid/nlink/dev/inode、原factory/loader/S2均保持严格。生产调用者不能传flag取得权限。工厂本身不授业务能力，真实lease入口和完整bounded inventory仍必经。
4. Root本轮明确采纳待独审合同：exact已认证WAL + after-head + actualactive为该W before/after准确tuple时，Journal恢复支路可exact观察并unlink任意bounded active-temp（包括0B、partial、完整不相关内容）再sync并rollforward。每次删除前同lease重观父/leaf身份及bytes；变化为Unknown。before-only+active-temp始终拒绝，普通S3b保持exactcandidate规则。不能仅凭temp名字或调用者WAL授权清理。
5. 无formalW，仅prepare-temp时，仅在真实single current/active准确、无active-temp下删除未正式准备temp；不解码/采用其内容。不据temp重建active或head。

## 提交状态机与崩溃前缀

| 状态 | 已验证真实材料 / 下一动作 | 异常后可见前缀 |
|---|---|---|
| C0 | provider真实Completed/head observation；协调+Inbox进入；binding/AES/marker/head稳定；无pending；active匹配唯一current | 无mutation时入口拒绝不证明旧事务未提交 |
| C1 | freeze caller ledger→旧codec canonical/完整successor；native tx；candidate仅seal一次、FDIP仅seal一次；精确双阶段capacity | 无effect，InvalidRequest/Capacity仅在已认证stable且关闭完整时可确定拒绝本次请求 |
| C2 | before每次effect设mutation-attempt；O_EXCL preparetemp→写→fsync→读验→parent sync | 无/0/partial/full preparetemp，active/head仍before |
| C3 | exact preparetemp与formalW absence Observation原子publish→sync/readback/parent | before-only + exactW；若rename结果未知保留材料 |
| C4 | S3b真实formalW durable/readback+same snapshot；append exactafterhead→精确namespace delta | pair+beforeactive+exactW；Keychain效果失败不猜未提交 |
| C5 | exactcandidate active-temp写/fsync/readback，或准确已有temp；publish替换beforeactive→sync/readback/parent | pair+before/afteractive+exactW，temp0/partial/full可能存在 |
| C6 | actualcandidateactive与formalW重新sync/read验；S3b R2末次exact32B材料GC最低前驱；fresh完整namespace delta | after-only+afteractive+exactW |
| C7 | candidate/headafter准确、无temp；exact删除formalW→syncparent；重新验证stable | after-only+afteractive，无W |
| C8 | inner最终checkpoint/inventory、unlock/close，再outer最终checkpoint/unlock/close均成功后才构造返回 | committed只表示本次操作完整闭合 |

任何尝试文件或Keychain mutation之后的失败是JournalUnknown，当前context poison；不自动retry、re-seal、清未知材料或fallback。fsync已调用和真实process-kill实验不等同物理断电耐久。

## 恢复矩阵

| 实际head | actual active | formalW | preparetemp | activetemp | 结果/动作 |
|---|---|---|---|---|---|
| single current | exactcurrent | 无 | 无 | 无 | stable；零mutation |
| single current | exactcurrent | 无 | 0/partial/full bounded | 无 | exact删除preparetemp+sync+重验，discardedUnprepared；不采用内容 |
| exactbefore | exactbefore | exact认证W | 无 | 无 | advance→exactcandidate publish→exact前驱GC→clearW |
| exactpair | exactbefore/after | exact认证W | 无 | 无/任意bounded | Journal-only验证后exact清理或复用准确temp→rollforward；最高head不删 |
| exactafter | exactbefore/after | exact认证W | 无 | 无/任意bounded | 同上，GC已幂等；不重建before |
| exactafter | exactafter | 无 | 无 | 无 | stable；不能归因前次caller成功 |
| before-only | 任意 | 任意 | 任意 | 存在 | 拒绝/保留；禁止在afterhead前采用或删active-temp |
| pair | 任意 | 无 | 任意 | 任意 | 拒绝/保留；不能猜赢家 |
| 任意 | 缺失/损坏/不匹配 | 任意 | 任意 | 任意 | 拒绝；prepare-only仍RO，不能重建active |
| 任意 | 任意 | 错scope/tag/role/version/successor/frames | 任意 | 任意 | 拒绝；正式W实际读到后Unknown |
| 任意 | 任意 | formalW存在 | 同时存在 | 任意 | 拒绝；两prepare名字共存不猜先后 |
| wrong/third/nonadjacent/head material漂移 | 任意 | 任意 | 任意 | 任意 | 拒绝；effect/observedW/observedpair后Unknown |
| 任意 | 任意 | 任意 | 任意 | 任何leaf权限/nlink/inode漂移、unknownleaf、容量超限 | 保留；按uncertainty门限Unknown或Blocked |

commit遇任一pending不自动recover后重复新请求：正常全关闭才RecoveryRequired，必须另调用recover后按真实版本重建后继。恢复已成功实际读formalW之后，即使未认证成功/未effect，后续任意失败仍Unknown。入口尚未读W时可能Blocked，该错误绝不证明旧事务未提交。

## 最外层异常与关闭合同

专用Journal owner在进入lease前调用已有真实 `observeHeadsExisting()`，保留实际ReadyPair fact；不得用caller Boolean或磁盘猜测代替。持锁后保留formalW成功读取、mutation-attempt、poison等单向uncertainty。

在inner callback内捕获C++/ObjC工作错误并保留，context失效但正常返回物理Files层，使其最终checkpoint/inventory/close真正运行并把自身失败暴露；outer callback同样延后inner错误，使外层最终checkpoint/close真正运行。最外层闭合后再统一分类：任何close/final-check失败优先JournalUnknown（Root本轮采纳）；不能吞工作错误成成功。pending错误在关闭完全成功时才RecoveryRequired；observedpair/W或mutation后任何入口/工作失败Unknown。poison不可被callback吞异常解除。新返回值在两层闭合后构造，不泄漏可复用WriterContext。

## 计划作者与证据

预计生产修改：Files.h/mm（私有工厂/Journal预检/0B两个temp）、BootstrapFiles.h/mm（私有工厂/0B两个temp）、Head.h/mm（封闭Journal执行复用真实私有Access，不改ordinary路径）；新增Journal.h/mm。预计新增native runner/wrapper/reference/golden和scope文档。最终精确allowlist按实际diff生成，任何多出作者先报告。旧Keychain/Namespace/Provider/codec/crypto原字节保持。PBX父树仍旧文件，Root另有冻结S3a/S3b PBX精确delta；S3c Journal TU接入须后继独立整合，不能覆盖那份补丁。

必要host反例：默认0temp拒绝vsJournal-only允许；0/17/full两temp真实POSIX前缀；W读前/后区别；pair入口与outerclose；工作失败加inner/outerclose失败；错误W/tuple/第三head/不相邻；不同inode同bytes；删除前同attrs异32B材料（保留R2固定反例）；temp identity/bytes变动；双prepare；before-only+activetemp；exactW+afterhead下错误temp清理；prepare-only RO；unknownleaf/0600/nlink/symlink/caps；max合法双账本/空间差1；完整S3b590+35+fixedP2和旧S1/S2/Files/S3a回归。实际唯一计数、失败及原始日志另记，不提前写通过。

## 未决或不作承诺

- Root已采纳的两处Journal-only扩展仍须独审实际源码和负例；不是已验收。
- 外/内各沿原3s bounded等待，不宣称共享绝对3s总预算。若要单一deadline，需后续明确同lease deadline接口，不暗改旧Files等待语义。
- OS Keychain真实属性/权限/跨进程cold实例、SDK链接与设备runtime、真实断电恢复本轮均无证据；host SecItem模型明确标注。
- Security无跨文件+Keychain原子事务或material CAS；同合作锁后的末次读取之后恶意同entitlement并发不在承诺内。
- 返回canonical/ledger不是native来源；后继Store/Ingress/Session再单独评审。

## 最终作者host结果与执行错误

- [x] 新Journal 604个唯一native case：576独立关系golden盘面 +14基础 +9错误/真实close失败 +4真实owned child SIGKILL +1真实最大双账本整链路；主机实际CryptoKit/POSIX与明确SecItem模型。相同源完整15ObjC++ +1原Swift默认闭合，无Synthetic/TestAccess符号；6个负编译。Node3/3、0skip。
- [x] 真实最大canonical各524288、active524326，prepared1049114；实际prepare-temp peak1573476/candidate-temp peak2097802，1638975无file/key effect拒绝而1638976同一后继可完整提交。
- [x] 四实际子进程在prepare/active temp分别O_EXCL后0字节与首轮17字节写后SIGSTOP，由其父仅SIGKILL该明确owned child，真实kernel锁释放后fresh owner恢复。Keychain为公开synthetic rows持久模型，不是OS Keychain/断电。
- [x] 四真实FD关闭反例：无pending/正常pending × inner Inbox/outer Bootstrap lock；只关闭当前测试自有准确path FD，末端实际unlock/close产生EBADF，均JournalUnknown，原tree/rows保留。它不是SDK/设备故障注入。
- [x] 最终相同生产源原S3b590/9负编译/default14TU 3/3；固定P2原Runner SHA ee8e81e3615b227c853b9f1a9fa91a2c58611ab944438068d5265f5094cc4910 原样实跑 changed1/exactDataRead1/syncs4/accepted0/rejected1/deleteDelta0/remainingRows9；另外原35材料/poison反例通过，未改旧expectation。
- [x] 经Root明确审核的host完整名锚定白名单15项：S2b207(39核心+168effects cuts)、S2a50、S3a1684、S1 392及54独立golden/12native随机打开、Files116/真实双进程flock。Crypto/Files SDK callback明确skipped，skip不算通过。
- [ ] Root独审、Main iOS SDK含JournalTU、实际OS Keychain/设备runtime、物理断电、S4 Store/Ingress/Session、跨端全部能力完成均无此片结论。

作者错误：一次旧回归启动漏host-only筛选，实际Crypto对3目标编译并链接dylib，Files对相同3目标编译对象，共6次target执行（3唯一目标×2suite）。旧批次UTC13:40:56.306~13:42:25.237与Root R6 xcodebuild整体确定重叠；Crypto13:41:11.472前结束，Files具体SDK时段由顺序/时长推断，原wrapper无逐命令wall timestamp，不能声称精确或无重叠。发现后仅TERM自有PG5524且实际ps读回0；Root/R2/PBX无写。Crypto argv/保留产物SHA、Files原TAP对象SHA/原wrapper已清tmp的证据限度、Root R6现有log时间副本与过程记录随包保存。该批不计授权SDK验收；没有xcodebuild/签名/设备/账户/OS Keychain操作。后继15host和fixedP2+35分别获Root准确计划SHA批准才执行，单列全绿。

原作者准备/失败日志全部保留：三次cwd错误入口、首轮Error.what inline替换漏override导致vtable未定义、runner错误ObjC auto类型；修复具体原因后新完整源重新验证。旧未过滤回归被停止的bootstrap不计通过。

最终精确作者13：六旧生产文件修改、Journal.h/mm、runner/wrapper/reference/golden、本文；其余父1074文件原字节不变。单独MainPBX作者基于Root已合d753...6066制作，after c788ff64d5ac6c70a144b1a5d4456d59724dfb6dc48106f519440aba833e30ff，精确6新增行/3对象，Journal.mm唯一Sources、旧配置/framework/testmacro无变化。旧父PBX仍878...65d3保留于完整source，仅允许13作者+单独PBX1按before pins原子整合，不允许把完整source旧PBX覆盖Root。
