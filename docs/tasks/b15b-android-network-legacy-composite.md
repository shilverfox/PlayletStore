# B15b Android Network legacy composite primitive

状态：Android 源码冻结待 Root 独立审核；新增真实引擎测试 61/61、旧 prepared/WAL/identity/network 回归 77/77、Java17 Android SDK Kotlin 编译通过。原生私有、可复用引擎；未接入生产 Session/完整 v3 codec，未开放能力、自动迁移、React 方法或 Host ready。此前 B14/B15a/r2 二进制证据不覆盖本源码。

## 实际文件及接口

- `FoundationNetworkLegacyComposite.kt`：严格 core schema、资产验证、组合事务路由、预算及恢复。
- `FoundationNetworkLegacyFiles.kt`：API21 `Os`/no-follow/exclusive write/真实 fsync 适配器。
- `FoundationNetworkCompositeSession`：全部方法必填，没有默认 ACK/成功 callback。
- `FoundationNetworkCompositeCrypto`：由原生提供当前安装域独立 purpose AEAD；没有 JS 密钥/凭据。

调用者必须持有原有 Session OS gate，沿用 Boot → Session 顺序。引擎不自行获取 Module 锁、不进行网络请求；四域 producer/compaction/Storage 不属于本片。

私有固定 Session 子目录 `network-legacy-v3`：

| 文件                                                  | 含义                                                                                        |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `outer.prepare`                                       | 严格 `NetworkLegacyMigrationEnvelope`，认证明文为整个 exact `NetworkLegacyMigrationPrepare` |
| `negative.enc`                                        | 严格 immutable `LegacyNetworkAssetPlaintext` 的原始 AEAD 密文                               |
| `.foundation-network-composite-<canonical UUID>.part` | 本 purpose 专用临时文件，不匹配原 ordinary WAL GC                                           |

`prepareAndCommit(exactPrepare)` 返回 `COMMITTED` 或已有相同外层的 `RECOVERED`；`recover()` 返回 `NO_PENDING` 或 `RECOVERED`。**NO_PENDING 不提供 ready/cleanup ACK，也不清理任何临时文件。** `inspectReferenced(ref)` 强制读取当前 authenticated Session ref、要求 exact 相同、无 inner/outer pending、验证稳定态及资产，不能仅相信入参名。`pruneStableTemps()` 是单独原生维修入口，要求无 inner/outer、当前 Session 稳定、ref/asset 完整；只清理本 purpose 的严格受控临时文件，不是 Session ACK。

AAD 为精确 UTF8：`purpose + "\n" + appId + "\n" + installation + "\n" + domain + "\n" + transactionOrAssetId`。outer purpose=`session-v3-network-legacy-migration`，domain=`session`，绑定 outer transaction；asset purpose=`network-legacy-negative-v3`，domain=`network`，绑定 assetId。ID 严格 ASCII，无换行或控制字符。JSON 原始文本严格验证语法、重复键、UTF8 和最大 32 层嵌套；数字在原 JSON lexical 进入 JSONObject 前、以及 native JSONObject clone 前进行精确整数验证，拒绝 BigDecimal 被 double 舍入后误接纳。

## 耐久发布与恢复

1. 严格校验全部 core 字段、原顺序/去重最多 12000 个 hash、真实旧 `retirementDigest` 与原 Network floor；验证原生 source/floors 与完整目标 codec。
2. 精确预分配 sessionTransactionId；outer 包含两个准确 cipher、完整 source floors 和固定 `[network,debug,commit]` before/after。Network 旧负向 hash 集不增删，所以本片 Network floor 保持不变；debug 同值或 +1；commit 必须 +1 并绑定准确 Session cipher hash。
3. 原子写 outer：exclusive temp → 全量写/fsync → temp readback → rename → directory fsync → durable readback/AEAD/strict parse。任何 floor 前完成。
4. 在发布资产前先读取 inner WAL（只认证和解析，不 recover），逐字段匹配 exact inner plan。验证当前 floor 只能是合法 after-prefix/before-suffix；active 只能 exact source 或 exact target，target 必须 all-after。第三 cipher/foreign inner 拒绝，零资产写。
5. **仅 active 仍为 source 时**可首次发布 exact asset，fsync/readback/hash/AEAD；已经 referenced 的缺失或损坏资产保持阻断，即使 outer 仍在也不能重建。
6. 调用实际 `FoundationRecoverableCommit.commitPrepared`，mandatory authority validator 每次重新读取/AEAD 认证固定 durable outer，核整个 prepare/inner、fresh source/floor position 与准确物理资产。不得用缓存 boolean 或 JS ACK。
7. 检查 exact target cipher、当前 ref、all-after floors、资产、原生完整 stable validator 与无 inner WAL，才删除 outer 并 fsync，再清理受控旧 temp。

无 outer 时不能先 ordinary recover。raw authenticated ref 分类与 stable 验证分开：有合法 ordinary WAL 时，只核现有 ref/asset 完整性，返回 NO_PENDING，让原 ordinary 流程按原规则恢复，不抢先 stable 检查错误阻断 floor-prefix。无 outer/ref 却存在 asset 是 orphan，保留并拒绝；有 ref 却缺坏 asset 同样拒绝。无 outer、无 inner 时可验证 stable，但仍不自动 GC。

空的受信 v2 集仍产生 authenticated empty asset（keys=[]/sourceCount=0/原 empty digest），保留真实 source floors。不存在的旧盘面不能推断为空集或新安装。asset/ref 未按 mtime 采用，未知文件、软链接、非 regular 文件保留并阻断。

## 字节预算与临时文件

- whole outer envelope ≤ 4MiB；去掉且仅去掉两个 candidate Base64 字段后的实际 UTF8 metadata ≤ 64KiB。
- raw Session candidate ≤ 1MiB、raw asset ≤ 1MiB（12000 hash 原数组约 804001B，加严格固定 metadata 后实测仍在界内）。原普通 WAL 上限/行为不变。
- framework 事务保守峰值 ≤ 16MiB。遍历整个 Session root 的 regular files，既有普通 WAL temp、安装信息、标记、锁等实际 bytes 均计入；已被 reserve 覆盖的固定 active/outer/asset/inner 不重复计入。预留 active 替换、outer+temp、asset+temp、普通 WAL+temp，全部本 purpose 旧 temp 实际 bytes 额外计入，另预留 4KiB 原生锚/标记暂存。无足够 available bytes 或超峰值在 outer/floor 前拒绝。
- 最多 2 个本 purpose 受控 stale temp，创建新 temp 前必须有槽位；达到上限明确 capacity blocked。若无 pending，可通过独立 native stable prune 恢复；若有 pending 且无法证明可安全清理，保持阻断，不承诺任意次数断电后自动可用。
- 不把 4MiB temp 放进普通 `metadata-tmp`/commit temp 命名，不放大原 2MiB WAL GC/解码边界。

## 验证与边界

运行 `FOUNDATION_NATIVE_NETWORK_COMPOSITE_TESTS=1 node --test packages/foundation-native-debug/android-network-legacy-composite.test.mjs`。测试编译并调用实际新 Kotlin engine、原生产 WAL/commitPrepared/retirementDigest；真实 host FS、AES-GCM、fsync、OS lock、独立子进程 halt(137)。protected floor 为明确的 private FS 模型，完整 v3 codec 为严格 synthetic codec，不是 Android Keystore、正式 Session、设备或硬件掉电证据。

覆盖真实 0/12000 原 set、实际 AES 1MiB source/target cipher 与 12000 keys 同时上界、16MiB framework 峰值准确边界/多一字节、exact cipher 恢复、outer/asset/inner/floor 发布中断、foreign WAL、候选先于 floor、第三 cipher、later Session 后 outer 重放、坏资产/缺引用/orphan、两进程互斥、2 stale temp、单独 stable prune、精确 BigDecimal、whole physical outer 边界与超限、actual disk available 精确值/少一字节、short write readback、>2MiB 专用 temp 不受旧 WAL GC 误删。SDK compile 验证 API 接口；minSdk24 未作新设备运行测试。

## 下一片完整 v3 codec 的最小接入接口（尚未实现）

1. **raw authenticated classifier**：在普通恢复之前认证 current source v2/v3 cipher、返回其完整 legacyNegative ref，不先要求 floor 已稳定，不自行恢复。
2. **full source validator**：完整受信 v2 schema/凭据/public/原 Network 负向集及所有 source floors；不能只比 hash。
3. **full target validator**：真正 v3 private codec、各分区及全文实际 bytes、candidate/pins/operation receipts 保留、准确 immutable ref、embedded asset witness 和 fixed target floor 的一致性；本片的 synthetic provider 不能直接用于生产。
4. **strict stable validator**：原生当前 protected anchor/cipher、public/credentials/receipts、v3 head 与资产 ref 一致；普通提交的 candidate validator 也必须核该资产，不能只在 migration 末尾验证。
5. **ordinary WAL authenticate-only decoder**：原安装 key 认证现 WAL1 并精确 decode，不做 advance/recover/GC；交给引擎在资产写前排除 foreign plan。
6. **composite-first routing**：Session read/任何 mutation 在同 OS gate 内先 composite routing，再 ordinary recover；outer 不存在的 NO_PENDING 不是 ready；存在则先完成/阻断 composite。key 已建但旧 source/floor/asset 缺失不能猜 fresh。
7. **native AEAD/FS/prepared provider**：沿现独立 key purpose/Keystore floor 与已冻 commitPrepared 接线；不能 default no-op。暴露 capability/自动 ensure/enrollment 前必须完整 codec+真实 providers 一起验收。

未实现：生产 codec/Session loader 接线、四域 producer、protected refs compaction/negative close reserve、credential commitment mint/compare、operation cache/Storage lease、设备迁移。不得称整个 v3 或平台生产可用。
