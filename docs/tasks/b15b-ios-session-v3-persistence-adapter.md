# B15b iOS private Session schema3 持久化 adapter

状态：本受限私有切片已实现，等待 Root 独立验收。不是完整 v3、自动迁移、ensure/enrollment、producer、账号 reducer 或 Host ready。没有 import 到现有 FoundationSession.mm；旧 FSLoad/bridge/Network/Debug 仍为v2-only，真实schema3会在旧业务 mutation前拒绝。

## 新文件与 API

新增 `FoundationSessionPersistenceV3.h`，放在原生产FS helpers之后使用：

```cpp
FSP3Store store(nativeRoot, existingInstallationKey); // 不创建key
NSDictionary *payload = store.persistedPayload();    // schema2|3，外层优先
store.writeV3(metadataSnapshot);                     // 已有schema3，准确CAS
store.controlledMigration(nativeTargetWithoutRef);  // 保守可信v2→partial3

FSP3PartialMigrationTarget(trustedV2, nativeMigrationId); // 纯native partial builder
FSP3CommitPrepared(realSchemaAwareConfig, root, key, inner, fullSource, requiredOuterValidator);
```

全部在调用方现有 Boot→Session OS lock内运行，不再取得 Module/Image锁。root/secret/bootstrap marker及安装key一致性实际校验，所有crypto/floor/Keychain/文件I/O复用生产FS函数。`FSP3CommitPrepared`使用真实fullcodec config、原`FMCCommitPrepared`和完整`FSPValidatePreparedSourceFloors`，required validator重认证真实外层。**已冻结FMC/FSP算法、v2 Session、fullcodec与composite r3源未改。**

## 真实codec与crypto接线

解密沿已有Session安装key/AAD，raw plaintext用冻结的严格parser识别版本；2走原FSCheckState，3走完整FSC3Decode，未知版本拒绝，不给schema3补空旧字段。新config只有candidate/stable/finalize语义闭包分派schema，物理read/writeFloor/publish/Keychain/SwiftCrypto仍为原生产路径。v3 candidate核真实fullcodec、准确file-anchor revision/cipher digest和asset witness；stable核真实当前cipher/protected floor/committed anchor/marker/资产。新candidate直接加密 `FSC3Encode` 的同一份bytes，不能换成旧FSJSON。

已有schema3时，普通candidate只允许3；writeV3和旧v2 wrapper均不能降级成2。旧FSLoad/FSSave真实函数在新harness中执行并零写拒绝3，不能把新对象交回旧的pending、debugRegistry或networkRetirements reducer。

## 保守受控迁移

只接受真实stable anonymous/authenticated v2源，pending=null、refresh=null、debugRegistry非null。空或非空旧negative集合均走authenticated immutable asset，不按缺文件猜fresh；缺key、key-only、未知映射保留拒绝。现合法legacy源的protected commit floor可以null，但仍须准确committed file anchor；不是删除安全floor来恢复。

目标逐字段完整保留public fence（含revision）、phase/account/expiry、credentials、pending/refresh、原v2 receipts/order。native builder完整转换原Debug records为legacy payload.sessions，保留identity/status/owner/realm/stage/repair/handoff/escrow，不创建新live资源。

- lifecycle enrollment={}、closed=-1、candidates=[]、authorization/confirmation=null，lifecycleReceipts=[]。
- 两head revision0、environments={}、live=[]；Network legacy=[]，只有固定old-negative asset引用；Debug legacy恰为全部旧records。
- 显式migration phase preparing/publishing；completedDomains只能[]或[network]，不伪造Image/Storage完成。
- sourceDigests只有debug/network。I source debug准确使用旧 `FDHash(FDJSON(oldRegistry))`；Network使用原顺序JSON数组摘要，不sort。target digest用 `SHA256(FSC3JSON(completeHead))`（sorted/noSlash），native注入exact ref后重算，无自引用。测试以literal backslash+slash证明旧source摘要不同于新noSlash摘要；没有字符串替换伪canonical。

全部target保留/budget预检在外层prepare和任何floor推进前进行。两exact encrypted candidates、source完整floors、源cipher hash与预分配inner tx进入原composite，引擎按outer耐久/读回→asset耐久/读回→真实FSP3/floor/Session提交→全target校验后GC。

恢复时active仍source，可重新解密核全部原始保留关系；active已target时，依赖**当时已认证耐久outer**的准确候选与先前preflight，并从target legacy反向恢复原registry结构重算旧digest。不能声称迁移后凭摘要重新得到旧secret；旧secret/public/receipts关系是在耐久outer产生前实际验证。

## 受限metadata writer与CAS

这一步没有真Session/Domain reducer，`writeV3`不接受任意合法JSON业务变更：

- public完整fence、phase/account/expiry、credentials、pending/refresh、v2/v3 receipts全部exact保留。
- lifecycle.closed/enrollment/candidates/authorization/confirmation全部exact；两head environments/live/legacy/references全部exact，不追加resource/coverage、不清旧row/escrow、不前进退休证明。
- 仅允许各head private revision same或+1；migration id/phase/sourceDigests/completedDomains/assetref保持。对应targetDigests须由native重新计算验证。
- 每次写仍提交完整候选并推进protected commit floor；public revision不为持久化而增加。未来真Domain/Session reducer应新增受控方法，不能偷偷放宽本方法。

先 `FSC3Encode`+strict Decode形成准确防御快照并完成shape/容量预检，才route已有事务。seal同一plainbytes。over-budget新请求即使旁边有合法existing WAL也不触发其recover；显式loader随后可恢复它。

CAS绑定调用方上次load实际cipher hash。外部合法提交后旧Store连续重试都拒，失败不会偷偷把旧观察更新成新CAS；须显式fresh load。metadata-only改变不代表current/producer授权。

## 外层优先与历史asset

每次private load/mutation在真实原生gate中先恢复composite；NO_PENDING不授ready、不GC，也不抢先普通recover。随后普通WAL用真实schema-aware candidate分支恢复，再做最终稳定验证。foreign inner、第三cipher、坏ref/asset/outer、source不明继续保留拒绝。

不从stable闭包调用public FNCInspectReferenced，避免验证递归。直接复用r3已有无current/IO的底层 `FNCAsset`，另以真实安装key验证历史source anchor HMAC。预检可用已认证embedded witness；真正floor前仍由durableouter validator重查真实磁盘资产。没有新增r4 engine helper或修改r3。

历史asset不强求当前floor仍等于当时source/target；后续8次普通metadata写可正常推进真实protected floor，历史asset原字节与原source anchor仍被验证。这不削弱有outer那笔迁移的exact source/prefix/target规则。

## 实际验证

```sh
FOUNDATION_IOS_SESSION_V3_PERSISTENCE_TESTS=1 /Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node --test packages/foundation-native-metadata/ios-session-v3-persistence.test.mjs
```

15组实际新adapter+fullcodec+原FS/Keychain调用+Swift CryptoKit+FMC/FSP/composite引擎回归，含真实host文件/flock/fsync/子进程SIGKILL，**没有synthetic target codec或noop provider**。SecItem明确是host私有文件模型，不冒充真实Keychain/设备。

覆盖auth/anon/empty迁移、exact public/credentials/v2 receipts、原Debug stage/repair/handoff/escrow映射、12000 hashes及两个最大16384字符大量转义token；literal backslash+slash provenance；source pending/refresh/nullregistry拒；target删改旧facts/伪enrollment/其它域完成拒；新row/newcoverage/closed advance/escrow删改拒；真实旧wrapper/降级/ref替换零写拒；stale CAS连续拒。

6个outer/asset与6个inner/floor/publish/finalize耐久截点真正SIGKILL，另有两个合法floor prefix删除inner后从认证outer重建同tx，新进程private loader核准确原candidate hash/asset hash/inner tx；5个普通schema3写入截点恢复；foreign inner在asset发布前拒、stable缺asset拒。新overbudget请求保留已有合法WAL/active/floor，显式loader后续恢复该准确tx。真实SDK编译新adapter与helpers的arm64对象，原完整Session/Image SDK编译另由旧16回归覆盖。

新证据与命令、执行前后源码一致性见 [source manifest](../../artifacts/p1-batch15b-ios-session-v3-persistence-source.json)。旧r3/codec/policy证据保持历史，不用其pass覆盖新源。

## Checklist

- [x] 真实fullschema3 native-private load/write/controlledMigration/FSP3 provider接线。
- [x] 保守源目标保留、确切native摘要、外层优先与历史资产读写。
- [x] metadata writer限权、前置容量/CAS、故障恢复与真实SDK对象测试。
- [ ] Root独立复跑和源码冻结验收。
- [ ] 生产FoundationSession import、自动迁移/enroll、四域producer/Session reducer、真实设备/Hostready；本片不包含。
