# Android Session v3 private persistence slice

本片实现原生私有持久化接线，未开放 Session3 Bridge、自动迁移、enrollment/producer authority 或 Host ready。此前 B14/B15a/r2、A1、prepared 和 composite r1 证据保留，不代表验证了本源码。计划见 `b15b-android-session-v3-persistence-adapter-plan.md`。

## 实际代码

- `FoundationSessionPackage.kt`：仅 Store private plumbing 和 v2 wrapper；原真实 AES、Keystore floor、OS Session lock、WAL/commitPrepared 复用。
- `FoundationSessionPersistenceV3.kt`：真实 source/target 保留验证、native digest、metadata-only 写入约束；无 I/O 或默认成功 callback。
- composite r2 `FoundationNetworkLegacyComposite.kt`：新增纯 `strictPrivateJSON(bytes,nativeFixedLimit)` / `verifyAssetWitness(ref,exactCipher)`，不授 current/ready，不做 I/O；增强范围优先精确数字和严格 UTF16。
- `FoundationSessionPayloadCodecV3.kt` / A1 / canonical commitment / 普通 WAL 算法保持已冻结字节。

## 接口与授权范围

`persistedPayload()` 只能读取已存在安装材料/密钥/受信持久状态，支持 schema2/3，记住准确 cipher CAS。`controlledMigrationV3(targetWithoutLegacyRef)` 和 `writeV3(value)` 都要求 caller 已显式观察同一 Store 的 exact cipher。旧 `read/write` 对 schema3 明确拒绝，不把 schema3 交给旧 attach/execute/Network/Debug reducer；没有 schema3→2 降级。

所有调用者仍须持有原有 Boot → Session gate；不在 Session 内等待 Module 锁。本片不提供通用 arbitrary JSON writer。

受控迁移 source 必须稳定 anonymous/authenticated、pending/refresh=null、cleanupPending=false、debugRegistry 非 null。缺/未知 mapping、错误旧 floor 或缺 key/cipher 保留并拒绝；不能当 fresh、空 registry 或重新登录处理。source state **含 public generation/revision**、credentials、pending、v2 receipts 完整保留。source 原 record 的 identity/status/sessions（stages/repair/owner/realm/handoff）准确进入 v3 legacy payload，旧 escrow 保留，数量/顺序/每一字段均核验；不偷偷删历史 metadata。

目标不创建 producer facts：enrollment={}、closed=-1、无 candidate/auth/confirmation、新 lifecycle receipt，heads environments/live 为空、Network legacy 为空，head 初始 revision=0。migration 必须显式 preparing/publishing，completedDomains 至多 network。只允许 Debug/Network digest 声明，Image/Storage 不可凭空声明。native defensive copy 生成 assetRef，并**原生重算** source/target D/N digests；调用者 D/N hash 值不是证明，未知域声明拒绝。

CAS 在新请求 full codec/容量预检之后抓取原 observed hash，route 前后都核同一个 exact cipher。内部不调用刷新观测的 loader 绕过旧 CAS。同 public/secret/registry 的另一次 v2 重封装/提交也会拒绝旧观察；只能显式 fresh load 后重试。source→target facts 亦在可能恢复任何旧事务前预检，坏新业务 facts 不借机推进旧事务。

`writeV3` 仅用于已存在 schema3 的**元数据**写入。public/identity/secret/pending/receipts/lifecycle、closed、candidates/native auth、enrollment、head live/legacy/environments/references（含 coverage/escrow）及 migration 其它字段完全不变。只允许 Debug/Network head revision 同值或 +1，并由 native 重算 targetDigests。不能丢 slot、资源、回执、ref，不能推进 R/closed 或制造 cleanup/domain facts。完整 Session3/domain reducers 不属于本片。

## 密文、schema 与 floor

原文分类先通过严格 UTF8/JSON 原始预检（decoded duplicate keys、精确数值、UTF16 配对、语法、尾部、32 层），再按 schema 分支：v2 仍用原 full validator，v3 用真正新完整 codec。不会先用平台 JSONObject/默认 UTF8 replacement 丢失 schema/数字信息。

```text
exactPlain = FoundationSessionPayloadCodecV3.encode(exactNativeTarget, app, installation)
candidate = sealExisting(exactPlain) // 同一份 bytes，load-only 原 AES key
```

candidate 和 private inner WAL seal 都使用 `key(false)`，outer/asset 亦同；入口 containsAlias 不是后续 key load 的替代，密钥中途丢失不会重建。旧 v2 明确 fresh bootstrap 仍沿原 key(true) 授权行为。现 state/metadata-prepare-v1 AAD/cipher frame 不变；outer/asset 使用引擎固定独立 purpose/AAD 和真实随机 IV，不另开新安装 key。

| 项目                               | 原生绑定                                                                                                 |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------- |
| source Network                     | 原始 `FoundationNetworkFenceGuard.retirementDigest`，原顺序、不排序；原 negative floor 保留              |
| source Debug / legacy.sourceDigest | 实际旧 `FoundationDebugIdentityRegistry.digest(oldRegistry)`，与原 Debug floor 一致                      |
| target Debug                       | 相同 generic canonical digest 对**完整新 Debug head**求值；先新 codec 验证，不误用旧 registry validator  |
| target Network                     | 同一固定 generic canonical helper 对完整新 Network head 求值，注入 exact ref 后计算                      |
| migration Debug floor              | 原 Debug floor +1，绑定新 head；后续 metadata head 不变可同 floor，改变 +1                               |
| Network floor                      | 恒定等于 immutable source negative floor（空 set 原 floor 可 null），新 head 由 whole commit anchor 保护 |
| whole commit                       | 原 WAL 精确 encrypted candidate hash，版本 +1                                                            |

不强求 iOS/Android 旧摘要同值，不用字符串 replace 去假造 noSlash 规范。测试包含 literal backslash + slash 的 handoff link，实际反复重算 source/target digest。

## 真实适配及恢复

- `rawReference`：真实 AES key 解密、严格 schema 分类，不先 recover，不先要求 floor 稳定。
- source provider：完整旧 schema/credentials/pending/receipt、安装/编译环境、三真实 Keystore floor、旧 set 与 registry 全验证。
- target provider：新完整 codec、exact ref、AEAD 验证的 embedded asset witness、新 head/floor/digest 绑定。
- stable provider：真实 current cipher、whole commit anchor、新 head/debug floor、原 Network floor、exact physical asset 全核验；pure witness helper 避免 public inspect → stable 递归。
- ordinary candidate：按实际 schema 分支验证，schema3 必须核实物资产；禁止3→2。
- entry：存在 composite 材料先 composite routing，再普通 WAL recovery；合法 ordinary prefix 通过 raw classifier 而不抢先 stable；NO_PENDING 不是 ready/ACK/GC。初次正常 v2 fresh 不被要求已有 source 的 composite loader 误阻。
- prepared：原 commitPrepared + composite 每次重新认证 durable outer/准确资产/fresh floor/active 验证器，没有 synthetic validator/default ACK。

资产缺失/坏引用/foreign WAL/第三 cipher/旧 cipher 回放/无法证明的旧 floor 场景仍阻断，绝不 reset。已引用而丢失的资产即使 outer 仍在也不重建。

## 验证方法与事实边界

`android-session-v3-persistence.test.mjs` 直接提取生产 Store class **未改算法的原文字节**，编译真正新 codec、A1、policy、composite、WAL、Debug/Network 校验和 API21 adapter。Android Context/Os/Keystore 为明确 host facade：真实 FS、AES-GCM、fsync/rename/flock、JCA 调用，但 protected keys 是 private FS 的测试模型，不是新设备/硬件 Keystore 证据。fault 注入在模型 provider 层，生产源码无 killhook。真实子进程 halt(137) 覆盖 composite/ordinary 各 cut 后再启动恢复。

覆盖：auth/anon/空 set、真实 legacy stage/repair/handoff/escrow、source公共/secret/receipt保留、旧 v2 消费者拒3、metadata facts/coverage/closed/escrow/slot不可改变、同/+1 head及 native digest、CAS stale（含同 facts v2 重封装）、source pending/refresh/missing mapping、shape/capacity 坏新请求 + 已有合法待恢复 WAL 零推进后独立 loader 恢复、密钥在真实 seal 栈失效零 AES 重建/零 floor 推进、原文重复 schema/escaped schema/坏 UTF8/极端指数/高精度小数/孤立 surrogate 拒绝且旧合法 emoji 保留、旧 cipher 回放/资产丢失阻断。

Composite r2 另外保留 r1 全部 61 actual engine/WAL/FS/AES 用例，并加入 raw/native Number 极端指数 2s 内拒绝、surrogate/escaped duplicate key/合法 emoji。ordinary WAL/真实旧 v2/Image/Debug/Network regression 仍重跑；新 codec 冻结文件实际两端 harness/SDK 回归另跑。最终数量、命令、日志、SHA 以新冻结 manifest 为准。

未实现：Session3 Bridge/业务状态 reducer、自动迁移/激活、四域 producer/enrollment/ACK、Image/Storage 生命周期和 lease、完整 compaction、credential commitment authority、operation receipt policy接线、Host/device验收。不称完整 v2 迁移覆盖或生产全面可用。
