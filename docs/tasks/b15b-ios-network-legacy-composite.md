# B15b iOS Network legacy composite 私有引擎

状态：可复用引擎及独立回归已实现，等待 Root 独立验收。**尚未 import 到生产 Session，不自动迁移/enroll，不提供 React 或 capability-ready，不代表完整 v3/Host 已交付。** I1 policy、canonical commitment 与已验收 prepared 原语保持冻结。

## 文件与入口

新增 `apps/mobile/ios/Boilerplate/FoundationNetworkLegacyCompositeV3.h`，依赖现有普通 WAL 原语，仅供原生 Boot→Session OS lock 内调用。不得在回调中进入 FSLoad/普通 recover、等待网络或反向取得 Module/Image lock。

```cpp
struct FNCConfig; // 原 Session FMCConfig + 下列全部 required native adapters
FNCResult FNCPrepareAndCommit(FNCConfig &, NSDictionary *exactCorePrepare);
FNCResult FNCRecover(FNCConfig &);
NSDictionary *FNCInspectReferenced(FNCConfig &, NSDictionary *reference); // exact active ref，无outer/inner
void FNCPruneStableTemps(FNCConfig &); // 显式、单独的可信稳定态清理
// COMMITTED / RECOVERED / NO_PENDING；不是 cleanup ACK 或 Session ready receipt。
```

与 Android 对齐 core `NetworkLegacyMigrationPrepare/Envelope/AssetPlaintext/Ref`，固定目录 `SessionRoot/network-legacy-v3`，文件 `outer.prepare`、`negative.enc`，临时文件 `.foundation-network-composite-<lowercase UUID>.part`。新 purpose 与临时前缀独立于 ordinary metadata；不会把大于2MiB的外层临时文件交给旧 loader。

新 purpose AAD 为精确 UTF-8 `purpose\nappId\ninstallation\ndomain\ntransactionId或assetId`；外层 purpose/domain 为 `session-v3-network-legacy-migration/session`，资产为 `network-legacy-negative-v3/network`。新编码 sorted JSON 且不额外转义 `/`，避免随机密文 Base64 中 `/` 的转义数量造成容量采样漂移；旧 Session/WAL 编码不改。

即使旧集合为空，也保留同一路径：受认证 `keys:[]`、sourceCount 0、原顺序空数组摘要、完整旧 floors，生成不可追加的 immutable asset。缺文件不能推定 fresh，未来无v2源的直接v3 bootstrap 另行实现。

## 权威与顺序

Engine 自己执行 exact schema、canonical Base64、安装/app/domain/purpose/tx、cipher hash、原顺序唯一 hash 数组≤12000及摘要、固定 iOS floors before/after 绑定与合法 transition、所有文件 I/O/读回/预算/外层重认证。新purpose在clone前精确核native NSNumber安全UInt，raw JSON由本purpose独立strict parser核UTF-8往返、32层深度/65536节点、完整标准JSON语法、解码后重复键与canonical安全UInt，拒绝小数/指数/超安全整数、trailing或扩展语法、非法surrogate，避免Foundation折叠重复键或浮点舍入；旧普通WAL解析器不改。新 ID 为 ASCII wire ID，新自生成事务/asset/temp UUID 为小写；**旧 protected source tx 沿现存 FS 的合法36字符 NSUUID 接受集合逐字保留**，不将旧大写值改写。完整源 committed anchor payload/tag 和 protected tx 仍由真正安装域 provider 验证。

必须提供的 native adapters 没有 noop/default：

- `referenceFromCipher` 只从认证且严格解码的 raw Session cipher 读取真实引用，不先 ordinary recover 或要求当前 floors stable。
- `validateSource` 验证实际旧 v2 cipher/原集合与 source/asset keys 一致；`validateTarget` 验证目标真实 codec 内含 exact asset ref。目标预检使用外层已经认证的 asset witness，不要求提前发布资产。
- `validateFullSourceFloors` 验证完整 source/target protected tx、真实安装 key 的 anchor HMAC/phase/tag，不能只核投影摘要。
- `commitPrepared(inner, fullSource, reauthenticateOuter)` 调用已验收真实 prepared 原语。required validator 每次重新读取固定外层文件、AEAD认证并比较完整计划/source/预分配inner tx/精确两份cipher、确认资产仍为exact bytes，再核fresh active/floor position。不能传布尔proof。
- `session.validateStable`、candidate语义和普通floor/publication/finalize callbacks 必须是真正 provider 边界。

提交先完成全部预检，再耐久 outer+读回认证；随后发布 immutable asset+读回认证；最后才进入 prepared Session commit。foreign ordinary WAL 在任何资产写入前完成 AEAD/完整计划比较并拒绝；合法prefix/active-before、准确after及tx也在资产 I/O 前检查。第三cipher、非前缀、提前active target拒绝，不先普通recover来清场。

仅当 target rawcipher/ref/asset/真实稳定floors全部一致、inner WAL已完成时，才删除outer并有界清理本purpose受控temp。外层缺失时：无ref+asset为孤儿，拒绝保留；有ref而资产缺坏同样拒绝。无outer的 `NO_PENDING` 只说明无composite待恢复，**不授ready、不GC、不抢先ordinary recover**，保留普通WAL后续恢复路由。显式 `FNCPruneStableTemps` 必须另行证明无outer/inner、真实stable和exact ref/asset才可清理；绝不采纳或删除未知orphan asset。

## 容量和文件保护

- 外层完整 UTF-8/AES/两层Base64实际产物≤4MiB；移除两份candidate字段后的完整metadata≤64KiB；asset raw≤1MiB，Session raw≤1MiB，ordinary WAL原≤2MiB不改。
- 事务framework-owned文件逻辑字节峰值≤16MiB。当前所有Sessionroot文件和受控stale temps都计费；已耐久outer/asset/inner目标先扣回，再预留outer/asset的真实target+temp双份，ordinary WAL按原2MiB硬上限各预留target+temp，额外保留4096字节用于原生anchor/marker增长。该预留比随机重新加密一个ordinary WAL样本可靠。
- 不是文件系统block配额或SecItem系统数据库物理上限；本片不声称可控制Keychain/WAL内部页或OS额外空间。系统ENOSPC/fsync仍可失败，失败保留可证明状态，不推进未耐久候选的floor。
- 临时文件最多8个，创建前预留空槽。每个必须匹配独立前缀/UUID/后缀、private regular、当前UID、单硬链、受限大小，未知文件拒绝。达到容量可能blocked，不以未证明的清理保证无限故障后自动可用。
- root/parents拒绝symlink；原子文件0600、子目录0700、O_NOFOLLOW，read加O_NONBLOCK并fstat regular，FIFO快速拒绝。写全量重试短写，fsync→rename→目录fsync；readback认证后才推进下一阶段。

## 验证与能力边界

```sh
FOUNDATION_IOS_NETWORK_COMPOSITE_TESTS=1 /Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node --test packages/foundation-native-metadata/ios-network-legacy-composite.test.mjs
```

20组直接编译实际新engine+原普通WAL/private FS helpers+Swift CryptoKit。主harness使用严格 native synthetic target codec，真实host FS/flock/fsync与明确SecItem私有文件模型；真实普通FMC prepared、fullsource FSP校验和两个实际进程被执行，不是另写恢复算法。

覆盖0/3/12000旧集合、实际大写source tx；actual1MiB候选+max keys；完整UTF-8 byte guard精确64KiB/4MiB与+1（这是字节护栏测试，不冒称最大合法语义plan能填满每个上限）、16MiB精确迁移成功/+1零写拒绝；7个外层/asset/GC截点、4个普通WAL截点、两个缺inner合法prefix以及outer temp-fsync真正SIGKILL后新进程恢复；foreign inner、第三cipher、非prefix、orphan/missing/badasset/badouter、错scope/ref/base64/源摘要/缺nativeadapter；实际短写、部分写后ENOSPC、fsync失败、耐久读回损坏；FIFO/symlink和并发两个真实进程争用同Session锁；public inspect对pendingouter/错ref拒绝；native精确小数与真正AEAD认证的raw小数/坏UTF-8拒绝，不先parse舍入。

**现 FSPCommitPrepared 内部 codec 仍为真实v2。** 本片不改它或伪造ref来让v3成功：主engine测试使用严格native target provider和真实FMC；另一个独立用例以合法v2候选进入真实FSP wrapper，证明它重新认证实际新outer且原v2 FSLoad可读。该用例没有目标v3引用，明确不能完成engine最终ref门禁，outer被保留、engine拒绝，不能计为v3迁移通过。真正fullv3 codec完成后才可验收生产FSP/Session接线。

另以真实 arm64 iOS SDK 编译整个engine及helpers对象；不操作设备、服务、生产fixture或现有app，不声称真实Keychain/端上/完整Host迁移。

## Checklist

- [x] 可复用strict composite引擎、固定purpose/文件布局、真实outer→asset→inner顺序。
- [x] 必需native adapters、全source/fixedfloor/ref/asset绑定、无outer恢复边界。
- [x] 实际engine/FS/SwiftAES/故障cut/容量/并发及iOS SDK对象编译。
- [ ] Root独立review、最终source manifest验收。
- [ ] Fullv3 codec、生产FSP/FSLoad外层优先路由、自动迁移与端上验收。

最终同源测试、依赖SHA及边界见 [source manifest](../../artifacts/p1-batch15b-ios-network-legacy-composite-source-r3.json)；r1早期15组与r2的17组证据另存；r2经只读审查重开重复键缺口，不能代替r3。

r3另以真正AEAD认证的outer/asset同值重复键、literal与escaped等价键作零资产/零outer写反例，并执行独立生产parser语法矩阵；ordinary冻结helper仍未修改。
