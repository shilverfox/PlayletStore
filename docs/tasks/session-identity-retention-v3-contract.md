# Session 身份资源长期生命周期 v3（设计合同）

状态：**设计已获 Root 接受，完整 v3 未实现**。历史请求裁剪语义及 Storage native lease 为必需的取舍已确定；前置 [B15a 可恢复提交](recoverable-metadata-commit.md) 已进入独立验收，保留公共 v2 协议。公共 exact schema 见 [B15b 核心 wire](session-lifecycle-v3-wire.md) 与其 [types-only 定义](../contracts/session-lifecycle-v3-wire.ts)：核心取舍已获 Root 接受且 A/I peer 收敛，本轮文档快照冻结；各域 producer/Storage exact wire与预算仍待后续冻结。以下结构是设计说明，字段冲突以评审后的 exact 类型为准。当前不使 C10/C23 达到完整生产可用；实施必须产生新的 runtime/native 兼容身份及二进制，不得把 B14/B15a 端上证据重标为本方案已验证。

## 1. 问题、范围与取舍

当前 Debug/Image 按完整身份永久保留最多 256 条；Storage 同一账户 `identityTargets` 和 `cleanupReceipts` 也分别永久累计最多 256 条；Network 退役集最多 12000 条。它们是累计生命周期配额，不能作为长期可用的活跃资源配额。实际 Debug policy + Host 反例为第 256 次匿名冷恢复失败；实际 Storage 文件事务反例为完成 256 代后第 257 代 prepare 失败。证据见 `artifacts/p1-batch14-session-identity-retention-audit.md`。

推荐首批采用：**NativeSession 单调世代权威 + 原生受保护覆盖区间 + 有界未完成资源索引 + 可恢复的原生提交事务**。Debug/Image/Storage 不在每次 Host preCommit 创建永久空记录；真正 producer 在任何资源创建前登记。Network 用相同覆盖区间代替无限退役集合。账户数量不产生无限 watermark 表。

旧 Network negative set 是保留例外：Root 已接受最多12000个既有摘要迁移为固定只读、永不追加的 native immutable asset，不因新水位/任务静默而删除。新 v3 retirement 不加入该历史集；asset/ref/composite migration 的完整绑定与已批准预算见 [B15b exact 稿](session-lifecycle-v3-wire.md)。这不是将旧摘要反解成账号历史或退休世代证明。

本方案不承诺永久保存所有历史账号、QR link、owner、epoch 或 repair 明细。旧原始请求如果已被压缩且没有当前 NativeSession 的准确 pending 证明，不得伪造“这个账号/owner 曾存在”的回执。需要永久审计时另做明确配额的脱敏外部审计；它不参与资源清理正确性。

以下兼容取舍需要明确接受：v3 的真实 cold cleanup 可以永久幂等；任意旧 v2 `identity`/`transactionId`/`owner` 请求不能同时满足“无限历史准确校验”和“本地元数据有界”。压缩后普通历史 cleanup 返回明确 `retired-covered`，不能作为 Session ACK；旧 clear 返回 `E_HISTORY_PRUNED`、零修改。不能把它静默包装为 v2 `completed/cleared`。可移植的原生签名历史 receipt 是可选后续扩展，不是本批前置依赖。

## 2. 不可变安全约束

1. `Identity={installation,appId,environment,accountId:null|string,generation}`；所有对象 exact 字段集，数字拒绝 bool、NaN、负数和非安全整数。原有 Full SessionFence 全字段比较继续保留；认证凭据只由原生注入。
2. NativeSession 同一安装域 generation 单调、永不重用；本合同不新增环境切换。B14 两端目前要求 begin 的 nextEnvironment 等于现环境，iOS attach 也要求环境不变。按枚举三环境保留至多三个覆盖槽是未来兼容容量，不是现在已支持跨环境账号迁移。
3. generation 只表示生命周期顺序，不证明某个 accountId 曾在该代生效。实际 cleanup 的旧身份必须来自原生持久 `pending.cleanupPrevious`；JS 不能构造一个同代账号来获得正式完成 ACK。
4. 只有 v3 原生准入且所有 producer 都受登记/发布 gate 约束的范围，才能用“缺资源记录”证明无资源。未知 v2/legacy 缺记录不能据此成功。
5. 退役水位只前进；current、pending、preCommit candidate、未结束 producer、execution realm、repair/stage/quarantine、handoff/escrow 引用都受保护。年龄、LRU、仅看到目录不存在均不构成退役证明。
6. 压缩旧目标只处理元数据。压缩后旧 complete/clear 不得按 namespace、owner、requestId 重新找资源或取消资源；已重新分配给新身份的同名资源必须完全不受影响。
7. native 能力缺失、未知盘面、floor/journal 不一致、超时、未确认写入都保持 blocked/pending；不清数据、不 reset、不补假的 receipt、不回退 v1。

## 3. 受保护持久结构

字段名是本提议的规范名。最终开发前两端/shared 一起冻结 exact schema。现有 v2 PublicSession/credentials/operation receipts 不通过本文件原地变更；顶层以显式 schema 分支加载 v2 或 v3。

```ts
type Domain = "debug" | "image" | "storage" | "network";
type Environment = "development" | "staging" | "production";
type Coverage = {
  coverageId: string; // native UUID，安装域 + domain + environment
  startGeneration: number; // 完成可信 enrollment 时的当前 generation
  retiredThrough: number; // 初值 startGeneration-1；范围水位允许-1，不能再小
};
type DomainHeadV3 = {
  formatVersion: 3;
  domain: Domain;
  installation: string;
  appId: string;
  revision: number; // 内部持久事务版本，不是 SessionFence.revision
  environments: Partial<Record<Environment, Coverage>>; // 固定枚举，最多3槽
  live: ResourceRecord[]; // 每域全安装最多256，非累计身份数
  legacy: LegacyResourceRecord[]; // 仅可信迁移的尚未结案 v2 条目，最多256
  references: DomainReferences; // 下面各域定义，必须有界
};
type SessionLifecycleV3 = {
  formatVersion: 3;
  producerClosedThrough: number; // 本安装所有 <= 此代永远不能新增 producer；初始-1
  enrollment: Partial<
    Record<
      Domain,
      {
        coverageId: string;
        environment: Environment;
        startGeneration: number;
      }
    >
  >;
  candidates: Candidate[]; // 最多4，必须绑定准确 native pending ticket
  cleanupConfirmation: null | {
    ticket: string;
    previous: Identity;
    domains: Partial<
      Record<
        Domain,
        {
          coverageId: string;
          headRevision: number;
          basis: "physical" | "covered-empty" | "retired-range";
        }
      >
    >;
  };
  migration: null | MigrationTransaction;
};
```

`Candidate` 的 exact 字段为 `{ticket,identity}`，身份由当前清理已ACK的native pending授权；多个域对同一候选不重复分配条目。native commit仅保留实际提交身份的资源引用，fail/begin将旧候选标为封闭并进入正常reconcile；不能在fail时忘掉可能已经建立的资源。

B15b 补充已获 Root 接受的凭据目标约束：另设 native-private、最多当前 pending 一槽 `candidateAuthorization`，绑定 ticket/identity 与私有 keyed credential commitment；回执不含凭据或可公开验证摘要。域 admit 只记录有界 coverage 准入，commit 必须匹配原 exact 账号/token/expiry/refreshToken存在性。完整字段见 exact 类型；commit/fail/begin 清旧授权但不丢仍受资源引用保护的 candidate。

域 payload 以 domain 判别，不接受任意 JSON：

```ts
type ResourceRecord = {
  identity: Identity;
  status: "prepared" | "retiring" | "completed";
  payload: DebugPayload | ImagePayload | StoragePayload | NetworkPayload;
};
type DebugPayload = { sessions: DebugOwnedSessionV2[] }; // 复用冻结11方法精确字段
type ImagePayload = {
  namespace: string; // native派生的准确身份目录
  temporaryFiles: string[]; // native派生、最多256
};
type StoragePayload = {
  accountEpoch: string;
  scopes: { moduleId: string; path: string }[]; // 最多4096，另受总字节预算约束
  writes: {
    id: string;
    moduleId: string;
    temp: string;
    target: string;
    backup: string | null;
  }[]; // 最多64
};
type NetworkPayload = {}; // 活动Task引用只在本进程，退休门禁仍由持久head决定
type LegacyResourceRecord = {
  identity: Identity;
  status: "prepared" | "retiring" | "completed";
  sourceVersion: 2;
  sourceDigest: string;
  payload: DebugPayload | ImagePayload | StoragePayload | NetworkPayload;
};
// 每个head只接受自己domain对应payload/reference：
type DebugReferences = { handoffEscrow: HandoffEscrowV2 | null };
type ImageReferences = { selection: Identity | null };
type StorageReferences = {}; // 所有epoch/write引用在对应live/legacy row内
type NetworkReferences = {
  legacyNegative: LegacyNetworkAssetReference | null;
}; // 固定只读既有v2 negative set；完整绑定见B15b exact类型
type DomainReferences =
  | DebugReferences
  | ImageReferences
  | StorageReferences
  | NetworkReferences;
type MigrationTransaction = {
  id: string;
  phase: "preparing" | "publishing";
  sourceDigests: Partial<Record<Domain, string>>;
  targetDigests: Partial<Record<Domain, string>>;
  completedDomains: Domain[]; // 唯一项、最多4
};
```

各 path 必须按现有 native safe-path/namespace 构造器推导并校验关联关系；不是可由 JS 随意传入的删除路径。Storage保留原 `pendingCleanup`/oldEpoch→nextEpoch 未完状态时，以同一个lease row的retiring状态和准确原子写计划表达，不另建无限transaction历史。

`producerClosedThrough` 仅在原生 begin/fail 等真正推进 generation、关闭旧代 producer 时同事务推进；不能由 Debug 自报，也不能单靠读取 public generation 后在 JS 计算并持久化。refresh 只推进 revision，不打开旧代，不创建新的资源身份。候选 prepare 不是 active，不能下载/执行/写业务存储。失败候选随 native fail 成为已封闭 orphan，必须以原生 outcome 解除 candidate 引用。

`ResourceRecord` 保留现有确切身份、状态及所有尚需清理的 owner/path。completed 无引用条目可删除；prepared 但无资源的条目不得永久存在。活跃配额256、现有 Debug 每身份64 session、stage/repair256、总序列化上限等仍是**同时存在的资源上限**。不允许多个上限乘积先超过1MiB才报错；每次注册必须按实际序列化字节 preflight，不先推进 floor。

每域维持单一安装域/环境水位，不能按 accountId 永久累计 map。头和短期完成缓存均有明确上限；普通成功恢复后候选/完成缓存必须回收。磁盘上 completed epoch tombstone、历史 scope index、旧 floor alias、临时 journal 也必须被有界回收，不能只把内存数组变短。

### 各域 live/references

| 域      | 必须持久保留直到真正完成的内容                                                                                                                                                                                                                              |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Debug   | 现有 session/owner/creatorRealm/executionRealm、stages、repair 的 journal/stage/target/quarantine、handoff，以及 escrow source/eligible/restoreTicket。pending clear 未确认不得视为空；当前 realm 执行仍返回 restart-required。                             |
| Image   | 完整 identity、selected 身份、private namespace/临时文件索引、pending cleanup；本地 task/grant/view 引用需要精准退休和主线程完成屏障。下载发布必须在相同原生 gate 再验证身份；cache TTL 不代替身份清理。public cache 不归账户退役，但自身磁盘配额继续有效。 |
| Storage | 完整 identity→随机 accountEpoch、module scope/path 索引、原子写/迁移/backup 的未结束事务、pending oldEpoch→nextEpoch 清理。新代同账户必须新 epoch；旧实例所有读写均过原生当前身份 gate。已退休账户不保留无限 receipt/identityTargets/scopes 表。            |
| Network | current identity 的原生 task 引用及必要 durable retirement；派发/result publication 继续 FullFence gate。退役区间拒绝旧代派发；不把“取消本进程 task”说成远端服务器已未收到请求。                                                                            |

## 4.准入、生产者登记和清理 API

下列 bridge 均为**新增 v3**；不改变已冻结 v2 返回对象的语义。capability 返回明确 protocolVersion=3、coverageRetirement=1、recoverableCommit=1、nativeProducerGate=true。缺其中一项正式 v3 Host 不 ready。

旧精简接口草图已被 [exact 类型](../contracts/session-lifecycle-v3-wire.ts) 替换，避免错误要求旧身份与当前清理代 generation 相等：`CurrentV3` 仅 ready 活跃身份；`CandidateContextV3` 绑定准确 transitionTicket；`PendingCleanupV3` 独立包含 previousIdentity/currentFence/cleanupTicket，**不能继承 CurrentV3**。普通 history inspect 仅 scope+generation，不回传可冒充历史账户权威的 identity。pending/restart-required 的 basis=null，只有真正 completed 才有清理依据。

- `admit` 读取并验证可信 enrollment、当前 active 或准确 native preCommit candidate。正常路径不添加空 resource row；重复 admit 可无持久写，但这是**原生确认已启用登记 gate 的真实能力**，不是 JS noop。缺 coverage 先按第8节迁移。
- producer register 延用 Debug 11 方法的精确 owner/path/fence 约束，协议升为3并验证 coverageId。下载/写 stage/repair/handoff/execute 之前原子登记 live。Image private select 首次登记资源 lease，下载/temp/grant 发布前再检 gate。Storage 见第6节。注册写入结果不明不能启动资源操作。
- 每次 pending cleanup 在 Boot→Session gate 校验 input 完整当前 fence、cleanupTicket、identity **等于原生 pending.cleanupPrevious 派生的准确身份**。identity.generation 是旧代，incoming fence.generation 是当前清理代，不能要求它们相等。
- native 从 current pending 为旧身份恢复清理资格，不依赖 JS 手中上次 receipt。domain 已 retired-range 时返回 completed、零资源 I/O；admitted 范围且不存在 live 的旧代返回 covered-empty，经原生 native writer barrier 验证后持久确认。legacy 范围的 missing mapping 继续 migration-required。
- `inspectRetiredIdentityV3` 仅验证覆盖区间及安装/app/environment，证明此代无资源；**不证明该 accountId 真实出现过**，不能用于 native Session ACK。超出 coverage、未知 legacy、未来代/当前代一律拒绝。
- 收据 body 不带 token/link/私钥。headRevision 是审计标识，不等于 JS 持有的 JSON 能自行授权 ACK。

### 原生确认与 Session ACK

每个 durable domain complete 在持有本域正确资源锁时，进入 Boot→Session gate，再次核验 current pending，给 `lifecycle.cleanupConfirmation.domains[domain]` 写入当前 ticket/previous 的有界确认。Session、Debug、Network 同一 ledger 可同事务保存；Image/Storage 独立头先耐久完成，再写 Session 确认。确认写失败只导致重试；不能反向恢复已删除资源。下次用精确 pending + domain head 重建确认。

新增 `acknowledgeCleanupV3` 必须验证原生保存的四域确认与准确 pending ticket/previous；不接受 JS 自报四个 true。Query 仍由真实旧 QueryClient cancel+clear、等待 settled 处理；其本进程结果由 coordinator 确认，不能代替持久域证明。旧 native pending 在新 boot 重试时使用新 full fence，必要时对同一准确 previous 重写当前 ticket 的 domain 确认。

四域确认记录随 pending commit/fail/begin 进行有界转移/清理，不保留无限 per-generation receipt。正常 bootstrap 的错误应区分 `identity-metadata-capacity`、`migration-required`、`recovery-required`，不能继续误标为 authentication-failed。

## 5. 退役区间计算与压缩

设域覆盖起点 E、现有退役水位 R、原生 producerClosedThrough=S。

1. 在本域资源/文件 OS 锁内读取最新 head、inventory/reconcile 状态；再以 Boot→Session gate 读最新生命周期状态。不可使用等锁前捕获的 plan。
2. 先排除 current、candidate、pending.cleanupPrevious（即使物理已完成，仍待 ACK）、escrow source/eligible、旧操作真实恢复引用。仅历史 operation receipt 中的 public 快照不授予资源访问，不形成无限 pin；此类旧操作只可返回历史结果/明确过期。
3. 新 R' 不超过 S，且小于所有受保护 generation。E..R' 每个仍有 live 条目的代必须物理 completed 且无未结束发布/任务/realm/path 引用；该区间没有 row 的代只有在 native coverage/gate 已成立时才能作为空代。
4. 有较早 retiring/repair/escrow 阻挡，则水位停止，不能跨洞将后面的所有 completed 一把删。可以保留有界 completed cache 等候；若真实资源长期无法完成而达活跃配额，诚实 capacity/cleanup blocked，不能假 ACK。
5. 同一可恢复提交事务写更大的 R'、删除 covered completed 元数据、保留所有受保护 row。物理删除发生在 cleanup，而不是通过压缩再对旧 namespace 扫删。
6. 在调用方用掉准确旧身份的 native confirmation 后触发一次压缩；在即将占用活跃配额前也可尝试。只做压缩不推进 public generation/revision、不改变账户/credentials/operation receipts。

跨 accountId 使用同一 generation 水位。A.gen10完成、B.gen11仍活跃时，只能 retiredThrough=10；A 老 complete 没有新文件 I/O。A.gen12的新资源不能被任何 gen10 请求影响。generation 断档由 NativeSession producerClosedThrough 证明已封闭；不靠猜测每个整数都曾登录过某账号。

handoff escrow 是保护引用。可以在旧资源物理清理后保留独立、精简且加密的 escrow；在 native outcome 确认它不再依赖旧 session/path 时，source row 才能解除 pin，不能仅因为 link 有 expiry 就删掉仍待消费的 mapping。失败/过期处理必须 native 持久清掉 escrow 后再压缩。

### 旧 clear 的特例

未压缩的旧 completed 记录继续按11方法合同验证完整 owner/module/session/namespace/digest，再无副作用成功。已压缩记录：`clearIdentityHandoffV3` 返回 `E_HISTORY_PRUNED`，不读取/取消/清除新 handoff。当前 prepared 的明确退出仍需完整当前 fence/owner/creatorRealm+exactdigest；未确认 clear 的 UI 保持 pending、禁止新 open。不能把“已退休代无资源”转换为“此旧 owner/digest 已匹配”的假证明。

## 6. Storage 的必要 native 能力，不能只删 shared map

现有 `NativeStorageBinding` 只暴露 generic file/lock；账户 ledger 和 identityTargets/receipts 由 TS 读写，是非敏感 KV 的文件一致性格式，**不是受 Keystore/Keychain anti-rollback 保护的 Session 身份权威**。不能直接把这个 JSON 的 completed 当可信原生压缩证书。Node FS/flock 模型也不提供设备安全存储证明。

首批必须新增 native storage lease/retirement head，与 shared 类型/迁移算法一起落地：

完整 Storage 输入/输出见 exact 类型的 `StorageMethodsV3`、`StorageScopeEnvelopeV3`；不再保留省略字段的 bridge 草图。每次操作传 native-issued leaseId + fresh完整 Current，由 native 恢复准确 scope/path 并完成 CAS/backup/recovery；adapter 不持旧 generic ScopedStorage flock 再调用自持锁 native transaction。

`accountEpoch` 必须 native 随机生成并绑定准确 identity/module manifest；只在同一 active identity 的模块间共享本账户 epoch。Host preCommit 改为 native admit，不为“anchor 空 schema”创建永久 epoch/mapping。第一次真正 Storage producer/open 持久登记 lease+scope 后才产生文件；还没 commit 的候选不允许业务写。

native gate 必须拦截对 managed storage roots 的 generic `FoundationFiles.write/remove/commit` 旁路；保留其他模块文件能力不等于允许直接覆盖 v3 manifest。相同账户新代得到新 epoch。旧 JS 实例、回滚旧 account JSON、重放旧 CAS revision 都不能读写/覆盖当前新代。TS schema 迁移仍可复用，但最终 publication 及 backup/restore 必须原生核验 lease/fence/expected revision；不能让 arbitrary native path 参数绕开。

clear 先持久 retiring/oldEpoch，精确停止旧 lease/writer，完成该旧 epoch 的 module/backup/temp 数据清理并 fsync，再 native completed。新账户/新 epoch 资源在另一 lease，不可先清全局再重建。物理清理时可删该退休账号不再引用的 data-free tombstones 和空 manifest；全域水位确保旧 epoch 不会重新启用，不需要永久保留256+随机旧 epoch。

v2 `lookupSessionIdentity` 缺历史 target 仍按原合同失败。v3 cold cleanup 根据 native pending + lease head/覆盖区间工作，不通过“capture 当前 epoch”补旧 mapping。v2 arbitrary old transaction replay 若记录已迁走返回 migration/history-pruned，不向它捏造 oldEpoch/nextEpoch。

## 7. Android floor-first 可恢复提交；iOS 保持 anchor 事务

实际 B14 Android `writeDebug` 先 advance registry floor 后 `write(state.enc)`，Network 同类；Image `save` 先生成新版 Keystore key、再写 index。此间崩溃会 blocked；没有预先耐久 candidate，不能凭后来的新代码推导丢失 plaintext。这是安全关闭，**不是可恢复长期生命周期**。

v3 不通过删 floor/回退旧 cipher 修复。统一实现原生 authenticated write-ahead 事务；Session/Debug/Network 共用 Session 文件事务，Image/Storage 各域用同一提交原语的独立头，不能把 debug floor 覆盖成 network floor。

```ts
type DurablePrepare = {
  formatVersion: 3;
  transactionId: string;
  domain: "session" | "image" | "storage";
  installation: string;
  appId: string;
  before: { cipherHash: string; anchorVersion: number; anchorDigest: string };
  after: { cipherHash: string; anchorVersion: number; anchorDigest: string };
  candidateCipher: string; // base64，完整 AES-GCM 认证候选；不得存 credentials 明文
  floorBindings: { name: string; version: number; digest: string }[]; // 固定有界域名
};
```

prepare 自身 AES-GCM 认证，AAD 绑定固定 purpose/app/install/domain/transactionId；解码前后均有大小上限。before hash、candidate hash、准确新floor binding 全部在认证体内。路径固定域目录+native UUID，禁止 JS 指定恢复路径/候选字节。

提交顺序：

1. 持既有对应原生 OS gate，恢复未完事务；验证现有完整 schema、原floor、revision、容量及 candidate。先生成精确 candidate cipher。
2. 写认证 prepare journal，fsync 文件与父目录；读取校验，确认为当前 before 的准确后继。写失败不 advance 任何 floor。
3. advance 安全 anchor/floor，绑定 exact after version + digest + transactionId（以及已有需更新的 Debug/Network floor）。多 floor 中途失败由同一 prepare 的有界 floorBindings 指示只能**向前补齐**；禁止新普通写越过未结束事务。
4. 原子发布准确 candidate cipher，fsync目录；保留 journal 到重新读 active cipher/全部 anchors 一致。
5. 清本次 journal/旧 backup/旧 floor aliases，fsync。每域最多一个有效未完成 prepare；可保留前后两个合法锚槽用于提交，稳定后只留当前。未知多个 competing journal 不按时间择一。

恢复表：

| 观察                                                                    | 允许动作                                                                                                      |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| floor仍是 before，active仍是 before，journal有效                        | journal从未生效；可丢弃候选或完成**同一**已认证后继，不执行其未经证明的资源删除。选择策略两端一致。           |
| 部分/全部 floor已匹配 after，active仍是 before                          | 验证精确 journal+candidate；只向前补齐列明floor并发布这个candidate，不能重加密一个“等价”新candidate替换hash。 |
| floor和active都是 after                                                 | 提交已完成，只做有界 journal/旧alias GC。                                                                     |
| floor领先、journal缺失/损坏；hash/事务/安装域不符；active是第三份cipher | blocked/recovery-required；保留证据，不降floor、不reset、不猜数据。                                           |

所有普通 Session 写也走该恢复入口，并将 generation/生命周期头纳入当前安全 anchor；只对退休数组做floor不能阻止普通 Session 密文回放导致代重用。新增 Session v3 protected anchor 与现有 Network/Debug floors共存并验证；迁移完成前不删除旧floors，迁移后只有确认 v3 anchor完全接管同等约束才能有记录地退旧alias。

原生新 boot 在 attach 对外发布新realm/fence之前恢复已生效 prepare，producer/migration 同样先恢复。恢复不触发业务登录、remote import、namespace全删或 Session generation重置。journal 恢复的公开诊断仅phase/hash/counter，不输出 candidate/token/link/secret。

iOS 复用当前 `FSSave/FSLoad` Keychain cipher +文件anchor pending/committed的真实事务及 ThisDeviceOnly，保留1MiB密文上限；对照上表补足精确candidate/中断测试，不能仅说“有Keychain所以原子”。Image/Storage 独立账本采用同样原语。旧v2 floor已领先且无candidate的现场仍诚实blocked；本设计不宣称能无损恢复先前从未保存的候选。

## 8. 可信 v2→v3 迁移和锁顺序

迁移在正式 Host admit/producer 之前执行，安装范围迁移状态由 Session 认证账本持久保存 `{id,phase,sourceDigests,targetDigests,completedDomains}`；最多一个进行中事务。每域目标先耐久提交，再确认当前 migration；崩溃按准确 digest继续，不重复生成新的coverageId/起点。

1. 在现有真实锁内完整验证 v2 cipher/schema、Android各域floor、iOSanchor；对旧 index/scopes/repair/namespace 做当前既有真实盘点。缺历史映射、unknown secure opaque blob、unindexed stage/journal/quarantine、symlink、损坏metadata继续 migration-required。不能把目录空当作安全密文不存在。
2. v2 prepared/retiring/pending/selected/escrow/repair 等尚需引用的条目全部进入有界 legacy 区，保留准确完整 mapping；已completed条目只有证明无实际任务/路径/realm/escrow引用才可变为已结案。不能仅把最大completed generation写为水位跳过缺失代。
3. 新覆盖起点 E 为可信 native enrollment 的当前代；水位初始 E-1，**只承诺 E 及以后范围**。更早 v2 代不自动享有范围证明：保留其真实 live legacy mapping到清理完成；当前原生 pending 对它的清理确认被持久保存后可回收。随意旧v2历史请求压缩后明确拒绝/历史已裁剪。
4. Storage旧JSON没有安全签名。只可在已验证旧NativeSession准确pending/当前身份、映射完全匹配、全量scope盘点无未知文件的受控迁移中建立新native信任根；它不具备任意历史密文防回滚证明。若产品要求对安装前已遭篡改JSON给出可信归属证明，当前v2资料不足，必须阻断并走独立人工迁移，不能在v3补签洗白。旧v2 reader缺字段的兼容补默认值不能用作新安全证明。
5. 覆盖启用前必须禁止全部未登记 v1/v2 managed producer。旧binary降级/旧remote SDK在v3域遇到新schema/capability必须failclosed，不得新写旧index。不支持原地降级回旧binary接管v3数据。

锁只保持短事务，不跨完整网络等待。既有顺序不可反转：

- Debug physical complete/compaction：**ModuleStore OS lock → Boot gate → Session OS lock**，得到锁后 fresh-plan；删除和finalize保持Module锁。begin先 Session持久retiring并capture准确Task引用，释放Session后cancel，不为了cancel等待Module。
- Image v3：**Image本地monitor → Image OS lock → Boot gate → Session OS lock**；登记、磁盘发布、private selection都遵循它。任何Session路径不得持Session锁等待Image/Module。主线程view清理屏障不可在主线程持上述锁同步等自己。
- Storage v3：**Storage/ModuleStore既有OS lock → Boot gate → Session OS lock**；lease publication、清理和compaction同序；不得共享TS lock长期占用期间从Session反向获取。
- 各域相互之间不嵌套资源锁。跨域迁移先在Session gate记录计划后释放，逐域持自身资源锁→Session确认，再短Session事务完成；Session ACK只读Session内原生确认，不等待外域锁。
- boot恢复先分别完成域journal恢复，再在Boot→Session执行attach；需要同时依赖文件索引的步骤在外层先取得对应资源锁，不能把既有Boot newBoot入口变成Boot→Module的死锁。实施前明确调用图并做双进程反例。

## 9. 必须通过的反例和验收

| 场景                                                                           | 必须观察的结果                                                                                                                                                 |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 实际 Host 10000 次 anonymous/auth restore、switch/logout/expire/revoke，跨账户 | ready/正确业务结果；无Debug/Image producer时live rows不累计；Storage inactive账户表/receipt/空文件、Network set及floor aliases均有界。不是只检查一个数组长度。 |
| >256次真实Debug注册/下载/execute/reload，Image load/grant，Storage读写/清理    | 不因历史次数耗尽；真实活跃满配额仍准确阻断；执行过的同realm仍restart-required不能ACK。                                                                         |
| A旧代completed→压缩→B重用namespace/owner/requestId                             | A历史complete零cancel/delete/publication；B字节、task对象、view、handoff全不变。oldclear缺记录为E_HISTORY_PRUNED；B新digest不被清。                            |
| 任意构造同generation但错误accountId的旧cleanup                                 | 不能得到用于SessionACK的确认；native pending exact mismatch拒绝；普通history只可retired-covered零IO。                                                          |
| 同账号新epoch+旧store实例/CAS/old transaction重放                              | 旧实例不可读写新代；旧lookup不capture-current；旧receipt不能删新epoch/backup/temp。                                                                            |
| pending、preCommit失败orphan、repair、stage、quarantine、escrow、未确认clear   | 所有引用阻止提前压缩；准确native outcome/物理清理后才能释放；同generation不同candidate不被当成已登录历史。                                                     |
| 较早retiring阻水位、后代完成、有代号断档                                       | 不越过未完成资源；native sealed generation可安全覆盖空洞；没有时间/LRU强删。                                                                                   |
| prepare写/目录fsync/floor第k项/candidate rename/anchor确认/GC每个点kill        | 只恢复同一认证candidate；部分floor只向前补齐；无journal或第三份cipher诚实blocked；公有generation不倒退、token不复活。                                          |
| 回放旧合法cipher、旧prepare、旧floor别名/错误安装域                            | 不能回滚watermark/账号/凭据；不能把另一次合法candidate借壳发布。                                                                                               |
| 两进程旧plan等Module锁，另一进程complete→compact→B重绑                         | 等锁者fresh-read后零旧资源I/O；task取消只使用捕获对象，旧finish不删B映射；无反向锁超时后假ACK。                                                                |
| v2有完整mapping/缺mapping/opaque secure/已领先floor无journal                   | 仅受信且可证明的迁移成功；其余明确blocked；不reset、不修剪未知历史。                                                                                           |
| 升级后旧SDK/binary调用v2 managed producer                                      | 明确不兼容失败；不能旁路注册gate、复活旧record或覆盖v3root。                                                                                                   |

证据分层必须分别报告：shared策略模型、实际生产原生policy/FS/进程锁测试、Android Keystore与iOS Keychain中断/旧cipher实测、新runtime完整build、保留数据覆盖安装、真实A/I完整Host长循环。Harmony原生实现/设备能力单独列门禁，不由A/I或Node结果替代。

## 10. 建议实施顺序和拆分

1. 先冻结本合同的两个兼容决定：历史请求新状态/拒绝语义；Storage native lease为必需。Root评审schema与锁调用图后再写runtime。
2. Android/shared 与 iOS 各实现可恢复持久提交原语，先保留现有安全floor，验证每个中断点及旧合法cipher回放；没有这个前置，不做可删除历史证明的压缩。
3. 实现原生 enrollment + producerClosedThrough + four-domain native confirmations；Debug/Image资源登记gate；Storage native lease/path旁路封禁；Network保留原v2 dispatch/result语义并接有界retirement。
4. 各域受信迁移/有界compaction及跨进程反例；Host preCommit改admit，coordinator消费v3准确pending收据与ACK。当前B14 defect test改为修复后的长生命周期正向回归，不能删除容量反例而不补验证。
5. 重新生成runtime/module/fixtures、构建新A/I二进制并保留输入快照；独立新批次实测，不复用B14 ID/证据。完成前C10/C23仍有生产发布阻断项。
