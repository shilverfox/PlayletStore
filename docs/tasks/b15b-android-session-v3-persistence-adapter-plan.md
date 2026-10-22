# Android Session v3 persistence adapter：实施前计划

状态：只读规划，待 Root 评审；未修改 frozen runtime。目标仅把新完整 codec、真实 `FoundationSessionStore`、原 WAL/Keystore floor 和 Network composite 接起来，替换该层 synthetic provider；不宣称完整 v3 authority、自动迁移或 Host ready。

## 当前实际挂点

`FoundationSessionPackage.kt` 的 `FoundationSessionStore` 当前：`decode` 仅接受 schema2；`wal` 的 candidate callback 调用旧 `FoundationMetadataCommitPolicy.session`；`read/write` 在普通 WAL recover 后按 v2 读写；`write` 旧 registry/networkRetirements 计算独立 floor。全部网络、Debug、Session v2 Bridge 也调用 `read/write`，其 reducer 假定旧字段和授权规则。

因此不能简单把 `decode` 改成支持 schema3，再让旧消费者继续运行。旧 attach/execute 会在没有 v3 producerClosedThrough/候选/四域证明时修改 public/pending。下一片拟把持久化 schema-aware helper 与 v2 wrapper 分开，旧 Bridge/Network/Debug 看到 schema3 明确拒绝后续业务 mutation，不增加任何 capability。

## 最小文件范围

- 修改 `FoundationSessionPackage.kt` 内 Store 私有读写/crypto/ordinary candidate dispatch；不改 React 方法、旧 reducer 或业务 Host。
- 新增 `FoundationSessionPersistenceV3.kt`：真实 adapter/floor 绑定/迁移保留约束，全部 native-private；不重复实现 full codec。
- 给 `FoundationNetworkLegacyComposite.kt` 增加最小**纯校验复用**接口，需 Root 单独批准：严格 metadata JSON parser、asset witness verifier。原公开内部流程和 GC/预算规则不变。
- 新增独立 `android-session-v3-persistence.test.mjs` 及新批证据；复用但不重写已冻结旧 tests。
- 不修改新 codec、A1、canonical commitment、Host/sharedSDK、fixtures、服务、设备或既有二进制快照。

## 提议的私有 API

Store 新增或内部分解（名称可在实现时微调，不变为 React API）：

```text
// Store: caller is the existing Boot→Session locked native helper.
persistedPayload(): JSONObject // existing durable schema2|3 only; sets same Store CAS
writeV3(value: JSONObject): Unit // existing schema3 only, uses remembered CAS
controlledMigrationV3(targetWithoutLegacyRef: JSONObject): FoundationNetworkCompositeResult

// Store-private plumbing, not extra callers/bridge.
rawPayloadWithoutRecovery(rawCipher: ByteArray): JSONObject
routePersistenceBeforeMutation(): Unit

// Engine native pure helpers; no current/IO/ready implied.
verifyAssetWitness(ref: JSONObject, exactCipher: ByteArray): JSONObject
strictPrivateJSON(bytes: ByteArray, maxBytes: Int): JSONObject
```

现有 `read(boot,realm,environment)` 和 `write(value)` 保持 **v2-only wrapper**。它们共享底层恢复，但 schema3 在旧 reducer 得到该对象之前拒绝；v3→v2 降级写入拒绝，不能把 source 重置为匿名或空 registry。私有 `writePayloadV3` 仅允许 existing schema3 exact CAS；v2→v3 必须经过 still-durable composite source/asset/target 事务。没有 state/已有 key/无 WAL 的旧场景仍 blocked，沿旧 fresh 规则，不新增 key enrollment。

`controlledMigrationV3` 不接受 JS target，不自行填充四域 enrollment/ACK/cleanup；调用前后仍在原 Boot → Session gate 内。`targetWithoutLegacyRef` 的 ref 必须 null，原生验证后 defensive copy，生成 assetId/outer tx/inner tx 和 exact ref；不能采用调用者传入的其它旧 asset。它认证真实 source、构造 exact asset/ref，并只加上正确 ref 后调用 codec：

```text
plain = FoundationSessionPayloadCodecV3.encode(exactTarget, appId, installation)
candidate = cryptExistingStateKey(plain) // 直接加密 encode 的同一份 bytes
```

不允许 validate 一份对象后用旧 `toString` writer 换另一份 bytes。旧 v2 encode/写入行为和 cipher version2/AAD 不变；raw cipher version 与 payload.schema 分开。

outer/asset 使用**已有** Session AES key、原生随机 IV、引擎规定的独立 purpose/AAD；不自动生成迁移 key，不改变原 state/metadata-prepare-v1 AAD，不把 4MiB outer 传进旧 1MiB state helper。source key 必须先通过真实 source 解密证明存在，不能先 key(true) 修复缺 key。

## 七接口真实适配

| 接口                   | 真实实现及约束                                                                                                                                                                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| raw-ref authentication | 用实际 Session AES 解密；schema2 沿旧 full validator 的 no-floor 分支，不先 recover；schema3 调实际严格 codec.decode，再取 networkHead.references.legacyNegative。只分类不授 stable/ready。                                           |
| source validation      | 验证完整 schema2、公有状态/凭据/pending/receipts、真实 installation/compiled environment、原 v2 registry floor、原 Network set/floor、commit hash；读取真实 Keystore 三 floor 完整匹配 sourceFloors，验证 old keys 原顺序/数量/摘要。 |
| target validation      | 实际 codec.decode/encode、原生 source→target 保留约束、exact ref/witness/source metadata、固定三 floor；不得仅测试 synthetic schema。候选物理资产尚未发布时允许已 AEAD 验证的 embedded witness。                                      |
| stable validation      | 实际 codec、current raw ref、physical asset hash/AEAD/keys、head 与原生 debug/network floor、whole commit floor/hash；不能通过 public inspect 回调自己形成递归。                                                                      |
| prepared commit        | 原 `wal.commitPrepared`；mandatory authority callback 由真实 composite 每次重读/AEAD 验证 outer+资产+fresh floors/active 后调用，不缓存 ACK、不调用普通 recover 先采用 foreign WAL。                                                  |
| ordinary candidate     | schema2 沿旧 metadata policy；schema3 使用 codec + exact ref/实物资产 + head/floor 校验。拒绝 v3→2。普通 schema3 mutation 不得改变 immutable legacy ref 或原 Network negative floor。                                                 |
| entry routing          | 每次 read/新 mutation 在同原生 gate 内先处理 composite，然后 ordinary recover；无 outer 的 NO_PENDING 不是 ready/GC。合法 ordinary WAL 的 floor prefix 不被 raw classifier 提前 stable 拒绝。                                         |

### Floor 明确绑定

- schema2 完全沿原 `networkRetirements` 与 `debugRegistry` validator/digest/floor 行为。
- schema3 Network 原 negative floor 恒等于 immutable asset ref 中的原 Network floor（空 set 可以原 floor 为 null），新 networkHead 仅由 whole Session commit floor 保护，不向旧 retirement set 追加。
- schema3 Debug 完整 head 必须先通过新 codec，随后复用现有 **generic canonical hash** helper 对整个 head 求 digest。这里不调用旧 registry validator，也不声称 head 与旧 registry 是同一个 private format。迁移必须原 debug floor +1，绑定准确新 head；普通 v3 写 debug head 不变可同 floor，变更只能 +1。
- whole commit floor 始终绑定准确最终 encrypted Session bytes；普通 WAL 既有版本、限额、prefix规则和 floor-first/WAL恢复保持。

### Source→target 迁移保留门槛

仅靠 full codec 的“合法 schema”不足以证明迁移正确。适配器还必须逐字段确认 state/credentials/pending/v2 receipts 与 source 完整保留；没有认证适配器业务登录、没有偷偷刷新 generation/revision、没有丢旧 operation receipt。

Debug source 每条原 record 的 identity/status/sessions 必须准确转换为 v3 legacy row payload.sessions，保留 stages/repairs/owner/realm/handoff，sourceVersion=2/sourceDigest 绑定原受信 registry；handoffEscrow 保留。不能把未知 source registry 当 empty head。最小片建议 source.debugRegistry=null 或无法证明 legacy mapping 时明确 migration-required，不自动扫描/登记为空，不在 Session 锁里等待 Module 锁。若 Root 希望支持该现场，须另有真实 Module→Session bootstrap/迁移证明，不能在本片用 callback ACK。

不新增 producer admission：新 candidate/live 资源/cleanupConfirmation 不得凭空产生；partial enrollment 和 non-null preparing/publishing migration 仅作为 retained private 候选，不能形成四域 ready。本片不实现完整四域 target generator；私有调用者给出完整 retained target，adapter 必须实际验证上述迁移保留关系。受控入口最小进一步限定：source.pending=null、phase 为 anonymous/authenticated 且 cleanupPending=false；source.debugRegistry 非 null；target lifecycle.enrollment={}、producerClosedThrough=-1、candidates=[]、candidateAuthorization/cleanupConfirmation=null；Debug/Network environments/live 为空，Network legacy 为空，旧 Debug records 全量转入 legacy；migration 必须为 preparing/publishing 的显式标记且不得伪报其它域完成。具体 source/target digests 用 native canonical helper 校验，completedDomains 最多 network，绝不形成四域 ready。该保守 slice 对不满足的现场拒绝并保留原 state，不偷补 native mapping。

## 避免递归的最小复用修改

现 composite 的 public `inspectReferenced` 会调用 stable callback；不能从 stable callback 或 ordinary candidate validator 再调用 public inspect。建议只新增 native-private pure `verifyAssetWitness(ref, exactCipher)`：复用现引擎 asset schema/hash/AEAD/set/floor 算法，不做 current/admission/GC；调用者自己认证当前/candidate ref 与真实 floors。它本身不能给 ready/Session ACK。

同理 ordinary authenticate-only decoder 应先用原 `crypt(..., purpose=metadata-prepare-v1)`，再调用统一严格 JSON parser，返回 exact WAL1 body，零 recover/prune/GC。复用引擎 `strictPrivateJSON(bytes,maxBytes)` 的单一实现，maxBytes 为 native 固定 2MiB/4MiB 范围的必要上限且先检查 bytes.size；不接受 JS 动态限额，拒绝无界配置，避免复制一套 lexer；最终 exact inner validation 仍由引擎和原 commitPrepared 做。

## 恢复入口边界

- composite 私有目录/outer 存在时先 engine.recover；坏 outer/missing asset/unknown file 仍保留拒绝。
- 无 composite 材料且无 state 的旧 fresh/first ordinary-WAL commit，保持旧逻辑；不能先调用要求已有 active 的 composite.recover 误阻首次写入。
- 有合法 ordinary WAL 的 raw source/ref 分类不先 stable，不提前 require 当前 floor==source floor；原 WAL candidate callback 再检查真实 schema/ref资产并前向恢复。
- 已有 schema3 带 ref，任意 ordinary recovery 的 target candidate 都必须验证物理 asset；不能借普通 WAL 丢 sidecar或换新 ref。
- exact outer 全部完成后更新本 Store expectedCipherHash，再继续 read；不能保留旧 source CAS。

## 验收切片与证据

1. 真实 Store 的 schema-aware decode/codec.encode→crypt/ordinary candidate 分支；有效 schema3 双向持久化与 v3→2 拒绝。
2. 真实已有 source key + Keystore-floor adapter + composite mandatory provider；无 synthetic payload validator/plan authority callback。
3. 原生私有 exact source→candidate composite 成功与 cold recovery，保留 public/credentials/receipts/legacy Debug sessions，Network old floor 不变、debug +1、commit +1。
4. 真负例：wrong source/pending/receipt/head/ref/asset/digest/floor/candidate CAS、少 legacy row/repair/handoff、source registry missing、foreign WAL、outer replay、missing key/source/asset、候选先于 floor、已 schema3 的旧 v2 API 全部拒绝 mutation。
5. 实际 Store/新 codec/原 WAL/引擎一起编译运行：真实 host FS/AES/flock/子进程 cut；Keystore 通过既有明确 provider 模型读取真实 Store 调用，不冒充设备。SDK Java17 编译、旧 v2 77 回归、codec regressions、composite61 重跑。无设备/服务/fixtures操作。

不在本片：自动 ensure/migration、新 key enrollment、四域 producer、候选 commitment mint/authority、Storage lease、全面 compaction、v3 Bridge/Host接线或 ready。Root 审批本计划后才开始修改以上 runtime 文件并建立新批次 source snapshot。
