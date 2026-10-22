# B15b iOS retained codec peer 与 FSP schema3 最小接线计划

状态：只读审计/接线提案。未修改生产 Session、codec、冻结 policy/prepared helper 或设备/服务。审计实际编译当前生产 codec header，并独立构造变异；不是只跑共享 fixture，也不是端到端迁移验收。

## 独立复现与修复复核

运行：

```sh
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node artifacts/p1-batch15b-ios-codec-peer/audit.mjs
```

`audit.mjs`、原生 `audit.mm`、完整公开 synthetic `cases.json` 和前后源码 SHA 均保存在同目录。最初结果 `results-before-fixes.json` 的 codec SHA 为 `ab7e877239974890bf732463e7db794020b12be8a534a517cba7a5038a259068`；修复后 `results.json` SHA 绑定 `8a582979915317bf3245cff11befd0f90f9e1b147d22fd09d437d69c6bab43b2`。二次编译/执行期间各自源码前后SHA一致，不能把修改后的结果归到旧源。

| 检查 | 初始观察 | 作者修复后独立复核 |
| --- | --- | --- |
| escrow准确sourceIdentity及源session SID/module/namespace | Root指出；作者修复已在初次独立运行生效 | 缺源row、改SID+namespace均拒；准确原映射成功 |
| handoff link附U+0085并重算准确digest | 新codec接受，真实旧`FDHandoff`因controlCharacterSet拒 | 新codec已拒，与原producer一致 |
| handoff expiresAt=0 | 新codec接受，真实旧`FDHandoff`要求>0拒 | 已拒；这不同于无时钟的stored Session credentials保留语义 |
| 当前安装gen3/closed2，但staging coverage E999/R998 | 错误接受 | 已拒 |
| staging retiredThrough3超过全局closed2 | 错误接受 | 已拒 |
| staging live或legacy row generation999 | 错误接受 | 两者均拒 |
| 合法历史staging E1/R1+row generation2 | 接受 | 仍接受，未以禁历史槽掩盖未来水位问题 |
| pending准确ticket，embedded debugHead revision0，但confirmation headRevision999 | 接受 | 已拒；revision0合法对照仍接受 |

以下两个错配也可复现接受，但经Root决定先记录为**后续接线关联项**，本peer不据此扩大pure retained codec的阻断范围：ready账号B但escrow eligible仍为源账号A的当前代；Debug/Network不同head在同一代记了不同账号。codec接受不是producer授权；实际current/candidate/consume/cleanup adapter仍须核准确native Session身份、ticket与真实资源映射，不能因为“结构可保留”就授准入。

## 当前实际卡点

`FoundationSession.mm:40` 的 `FSCheckState` 在检查版本前会补 `debugRegistry/networkRetirements`，最后exact字段固定formatVersion2；不能直接对schema3调用或补空旧字段来“兼容”。

`FSDecodeCipher:58` 固定 `FSParse→FSCheckState`。`FSCommitConfig:59` 中 candidate/stable/finalize都闭包调用这个v2 decoder；`FSSave:72` 和 `FSLoad:73` 也固定v2。因此仅import新header或替换一处`FSCheckState`，不足以使真实FSP接受schema3。

已冻结 `FoundationSessionPreparedCommitV3.h:65` 仍创建这份真实`FSCommitConfig`。它可恢复预分配tx/exactcipher，但当前candidate payload仍只能v2。此前composite证据中，合法v2候选确实进入真实FSP outer-validator；缺schema3引用最终门禁拒绝，因此没有宣称v3迁移完成。

## 最小实施切片

建议新增独立 `FoundationSessionPersistenceV3.h` 或等价原生私有adapter，放在现有FS helpers之后；先由独立真实持久化harness调用，不自动接React/Boot ensure，不改旧v2 API默认路径。与Android保持：旧FSLoad/bridge/Network/Debug consumer的v2-only wrapper在业务mutation前明确拒绝3；新增native-private `persistedPayload` loader、`writeV3`、`controlledMigration` helper，而非把3塞回旧consumer。

1. **显式schema分派、不可默认补字段。** 先从严格JSON原文解析出版本；v2继续既有可信结构验证，v3走`FSC3Decode/FSC3Validate`，未知版本拒。v3分支必须在旧defaults前分派；不能先Foundation parse丢失重复键/精确数值再把对象交给v3 codec。可由codec owner冻结一个无应用权威的strict raw JSON parse入口；不得靠另一个宽松sniff把重复formatVersion降级为v2。
2. **共享物理原语，单独schema-aware config。** 保留FS key/Keychain读写、原安装域AAD、完整protected tx/fileanchor HMAC、真实atomic write与OS锁；新config替换三个v2语义闭包：candidate验证、stable验证、finalize。可信source版本2依旧按原规则验证；版本3严格decode、按真实budget编码、核installation/app/fence，candidate行绑定同一exact rawcipher及fileanchor revision。`writeV3`直接seal `FSC3Encode`的准确bytes，不能改用旧FSJSON重新编码；旧consumer不获3，schema3→2禁止。不得为迁移人为增加public revision；fileanchor可沿原same/+1规则，protected commit floor+1。
3. **FSP新增受控config入口，不重写冻结算法。** 可新增`FSP3CommitPrepared`，内部调用原`FMCCommitPrepared`，required durable outer-validator后复用`FSPValidatePreparedSourceFloors`。config只能由具体原生provider创建，不能从JS选择或提供“true”验证器；原`FSPCommitPrepared`继续作为v2 wrapper，原ordinary behavior/limits不变。
4. **目标预检witness与稳定态资产分开。** composite发布asset之前的目标预检，只能使用native已经AEAD验证的embedded asset witness与exact ref；此时不能要求磁盘资产已存在，也不能把不存在当允许。实际floor推进前仍必须重认证durable outer+真实磁盘exactasset。普通schema3恢复和stable读取则从固定native路径认证实际资产。禁止用JS flag、任意locator或缓存的“已验证”布尔值代替。
5. **避免验证递归。** `FNCInspectReferenced`本来就调用`session.validateStable`；schema3的stable闭包不得反过来调用该高层inspect，否则递归。应调用固定native读取+`FNCAsset`等底层只读验证，核exact current ref/hash/AAD/keys与历史source anchor HMAC；不能在stable闭包里重新recover或取得另一把锁。
6. **历史asset不是当前floor。** immutable legacy asset中的source anchor在未来普通Session写入后仍为历史记录；可用原安装key验证其准确HMAC与source绑定，但不能再强求actual current floor等于当年source或迁移target。`FSPValidatePreparedSourceFloors`只用于仍存在outer的那笔迁移；外层GC后不可把它误作永久asset读取规则。
7. **外层恢复优先。** 新受控loader在取得Boot→Session gate、读取真实key/marker之后，先调用composite engine。NO_PENDING不代表ready，不GC、不普通recover；随后才能原ordinary recover，再最终strict decode+stable asset/ref验证。foreign inner、坏outer、第三cipher、asset orphan或缺坏必须保留并blocked，不能先FSLoad把WAL清掉。
8. **未升级producer继续封口。** 现Network仍读取/追加`networkRetirements`，Debug仍使用`debugRegistry`。schema3不能让这些旧方法写回或隐式创建旧字段；在各自v3 gate/head/provider尚未完成前拒绝旧managed producer，不公布capability-ready。Image/Storage inventory/enrollment及native lease不因codec或持久化adapter完成而被算作完成。

## 接线验收范围

下一片须等fullcodec最终freeze，assetwitness纯验证所需最小helper如需变更在下一scope单列，不改本轮已冻composite r3历史。然后应真的执行上述production adapter+原FS物理函数+新codec+composite engine，不能再用synthetic target codec替代全schema3。最低回归：

- 可信原v2 FSSave产生的大写protected tx、非空/空旧集合到实际full schema3候选；原始asset/session exact bytes和预分配tx保持。
- 每个outer/asset/inner/floor/publish/finalize/GC真正SIGKILL，新进程经外层优先loader恢复；outer移除后多次普通schema3元数据写，immutable asset仍可认证读取。
- before/prefix/after真实provider完整source核；foreign WAL/第三cipher/坏ref/错安装/坏HMAC/重复JSON键/丢candidate及orphan拒，普通v2/no-composite WAL仍可恢复。
- 真实FSC3 budget→raw1MiB→ordinary2MiB→composite4MiB/64KiB/16MiB预检；最大转义tokens、各边界/+1、metadata-only同public revision提交、磁盘满/短写/fsync/读回损坏。
- expiry只在producer/current准入检查；旧已过期但结构合法credentials仍可load后完成真实expire/cleanup，不将过期当损坏重置。
- 先以明确SecItem模型/真实host FS与SDK对象证据验收；真实Keychain/正式app/device/Host恢复必须在另外授权和新源码指纹下执行，不能借用B15a旧实验。

## Checklist

- [x] 独立actual native14项变异和旧FDHandoff对照；原/修复后证据分开。
- [x] 已确认escrow映射、未来历史槽、handoff控制字符/expiry和future embedded confirmation修复。
- [x] 给出保持冻结原语边界的最小schema3 FSP/native provider/loader计划。
- [ ] Root批准下一片具体文件/API；本提案未修改生产接线。
- [ ] Fullschema3真实持久化/故障切点/生产四域producer与Host验收。
