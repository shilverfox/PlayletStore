# B15b iOS 首次 candidate key 入主持久化实施切片

状态：具体实施计划。Root 已批准 staged exact C、provider 锁内显式发布 action、retaining-inner prepared commit 与 retaining-outer，且已明确批准第2节 exact P/R envelope/AAD、canonical rawJSON 和完整字节上限；第5节分阶段峰值算法已在首个窄片按真实文件清单实现，仍由 Root 独立验收。首片状态见 [P/R 窄片实现](b15b-ios-candidate-enrollment-pr-sidecars.md)；retention/provider publication/FINAL 尚未实现。未操作设备、OS key 或服务。旧 provider r2、FSP3、FNC/FMC、codec/core 的历史源码与证据保留；下一轮实现另建 source manifest，不覆盖旧 pass。

目标仅为已有可信安装、stable schema2→partial schema3 的首次入主。正常业务 credential、四域 producer/Session reducer、自动 Boot/Session 迁移、生产启用均不在这个切片内。现 FSP3Store 的 exact public/credentials/receipts/legacy 保留与 Image/Storage 未完成边界继续成立。

## 1. 最小文件/API 改动

| 文件 | 最小 delta |
| --- | --- |
| 新 `FoundationSessionCandidateKeyEnrollmentV1.h` | exact P/R codec、既有安装 key load-only AEAD、私有文件、staging/promote、真实 source/C/P/R adapter 与分阶段 orchestrator；不 export React |
| `FoundationSessionPersistenceV3.h` | factor 现 controlledMigration 内构建逻辑为不提交的 private builder；新增准确 sealed prepare 与原生 source/target 验证入口；不放宽 metadata writer |
| `FoundationRecoverableMetadataCommit.h` | 新 private retaining-inner mode；旧 FMCCommit/Recover/CommitPrepared 默认算法、wire、限额与 ALREADY 行为不变 |
| `FoundationNetworkLegacyCompositeV3.h` | 准确 sealed bytes publication/recovery、保留 verified outer/inner 的独立入口和 FINAL 后 exact GC；旧 API 默认仍按原合同 GC |
| `FoundationSessionCandidateKeyProviderV1.h` | 在已冻结 r2 上新增 `withBoundCompositePublication`，显式 action 与 proof 分离；不公开 key/任意 MAC |
| 新 `ios-candidate-key-enrollment.test.mjs` | 实际上述生产 helper、原 FS/Keychain 调用、Swift CryptoKit、CommonCrypto、真实 FS/OS锁/SIGKILL；SecItem/KeyInfo 仍显式主机模型 |

建议 private 数据/API：

```text
FSP3Store.prepareControlledMigrationExact(template) -> NSData exactSealedOuterBytes
  // existing installation key; no route/recover/publish/floor/metadata write
FSP3Store.configForExactPreparedOuter(Craw) -> concrete schema3 FNCConfig
  // strict existing codec/source/target/ref/asset/fullfloor callbacks

FMCCommitPreparedRetainingInner(config, exactInner, mandatoryOuterValidator)
FNCFinishExactRetaining(config, Craw)
FNCVerifyRetainedCompletion(config, Craw) -> native exact observation
FNCCollectExactAfterFinal(config, Craw, nativeFinalAuthority)

CandidateEnrollment.prepareOrResume() / bindOrResume() / publishOrResume()
  // native-private phase operations; no auto ensure on read/current
```

先 factor `buildControlledPlan`，再由新 no-write 方法只调用**一次** `FNCEncode` 得到完整 Craw。旧 controlledMigration 可继续调用 builder+旧默认发布 API，不偷偷改变其历史行为；新 enrollment 路径绝不再调用会重新 seal 的 `FNCPrepareAndCommit(plan)`。CryptoKit 产生的真实 raw candidate bytes 原样进入 C；不以 JSON 相等或重新加密替代。

## 2. P/R envelope 与 AAD（Root 已批准）

P/R plaintext 完全沿 [Root 决策](b15b-candidate-key-enrollment-root-decisions.md)采用的初始提案 exact 字段；不新增 core、payload、candidateAuthorization 或 C 字段。新 envelope 两者共同使用：

```text
{ formatVersion: 1,
  enrollmentTransactionId: lowercaseNativeUUID,
  cipher: canonicalBase64(CryptoKit raw nonce+ciphertext+tag) }

AAD = ASCII(purpose) || LF || ASCII(appId) || LF
   || ASCII(installation) || LF || ASCII("session") || LF
   || ASCII(enrollmentTransactionId)
P purpose = session-candidate-key-enrollment-v1
R purpose = session-candidate-key-binding-v1
```

app/install 都是冻结 ASCII Id，无 LF/归一化歧义；envelope/body tx 必须准确相同。只用已有 installation.secret 对应 key，读缺 key/坏 bootstrap/坏 anchor 即 blocked，不能 enroll key 或调用 create fallback。格式完整 raw P≤65536B、R≤8192B，严格 UTF8/重复键/原 native number/未知字段/base64/外层字段与 purpose/AAD 检查，实际 sealed bytes 读回解密验证。采用现新-purpose strict parser，不修改旧普通 WAL parser。

P 绑定真实 schema2 source cipher hash+完整 IOSSourceFloors（旧 protected tx 大小写/tag 原样）、Craw hash、C 预分配 inner tx/candidate hash、原生新 keyId/enrollment tx/challenge。R 绑定 P 完整 raw hash及既有 exact possession target/TAG，BOUND 绑定 R 完整 raw hash。没有 P↔C 循环：C 先构建；P 不把自身 hash 放入自己；R 再固定 P hash。

新文件在 Session 私有 root：`candidate-key-composite.enc`（staged C）、`candidate-key-intent.enc`（P）、`candidate-key-binding.enc`（R）。新 atomic temp prefix 与 `metadata-tmp`、现 FNC prefix 明确分离，例如 `.foundation-candidate-enrollment-p|r|c-<lowerUUID>.part`。完整 root/parent/regular/owner/0600/nlink1、0700 与 NOFOLLOW/NONBLOCK 检查、partial write/fsync/rename/父目录 fsync/readback 全走真实 FS。

## 3. 阶段与真实 native proof

调用始终处于 Module（仅 inventory 需要时）→Boot→Session→provider OS 锁顺序。首次恢复必须在同一次 Session.attach bump 前。provider callback 不取上游锁，不把实际发布藏进 proof。

1. **发现/准备**：app-fixed OS provider discovery 必须先于任何 fresh install/service/key；只读真实 stable v2 source/完整 floor，拒 pending/refresh/null registry/opaque mapping/foreign WAL/旧 enrollment 冲突。新 no-write builder 不调用 `route()`，因此不能顺带恢复写入别的事务。准备前置预算，seal C 一次，私存 staged C，不创建 engine `outer.prepare`。
2. **P→INTENT**：将 P 耐久、读回、重验 exact C/source 后记录准确 INTENT。任何 P/C/temp 残留不是“从未入主”；没有受信完整证据不创建另一 key/安装。
3. **key→R**：r2 typed `NoBindingRecord/ExistingBindingRecord` callback 改由真实 P/R adapter 提供。NoBinding 只在完整 first-window+真实 R absence 成立时返回。已有 R（含已耐久的唯一合法 R temp）只 load 原 key、核原 TAG，不 create/re-sign。R plaintext 从准确 P/C 构造，TAG 用冻结 helper，R 一旦存在只 load/verify，不重 seal 迎合现在的 key。
4. **BOUND**：读回原 R/P/C、旧 source/floors、key possession 和预算后由 provider 记录准确 BOUND；至此仍没有正常 credential 权限。
5. **显式发布 action**：新增 `withBoundCompositePublication` 在同次 provider 锁内重读准确 BOUND、P/R/target/TAG，调用单独 `publishExactRetaining` action。action 只能将 P 指向的 staged C **原 bytes** promote 到 engine `outer.prepare`，然后真实 retaining commit；不得调用 FNCEncode 或改 tx/candidate。
6. **FINAL**：proof 独立重读准确 retained inner body/tx、Craw、active candidate、完整 after floors/committed anchor、真实 asset/ref，才写同一 FINAL 并 readback。不是 proof 执行发布，也不是拿一个 intent/回执证明 actual tx。
7. **GC**：FINAL 确认后才执行 `collectExactAfterFinal` action，准确删除 retained inner/outer并 sync；失败/未知状态保留，下一调用读取 FINAL 后重验再收尾，不再发布或生成 key。P/R 始终保留原 bytes。正常后继使用 key 另走 FINAL+完整 current/pending/fence/expiry/admission 门禁。

provider action API 可用不可变 `BoundPublicationActions{publishExactRetaining,verifyRetainedCompletion,collectExactAfterFinal}`，三个字段均 mandatory；`withBoundCompositePublication` 内部 factor locked FINAL 更新，不能在 action 中重入 public recordFinal 的第二把 flock。已 FINAL 重试只验证+收尾，**绝不再执行 publish action**。FINAL write unknown 不触发 GC，也不假成功。

## 4. retained inner/outer 与准确 GC

Root 已批准新 private mode：common recovery 到 verified 后保留准确 inner WAL；原默认 Recover 仍 GC。新 retaining prepared API 有 existing-inner 时须先 exact full-plan/tx 比较、durable outer/fullsource 验证，再恢复同一计划。

- missing inner、active-before 且合法 floor prefix：只能经仍耐久认证 C/fullsource authority重建**同 body/tx/candidate**，随后真 recovery→verified→retain。
- missing inner、active-after：新 retaining mode blocked，不借旧 `ALREADY_COMMITTED` 制造实际 tx 观察；旧 default ALREADY 的零写/GC合同不变。
- foreign inner/第三 cipher/非法 prefix/缺 asset/坏 ref/错 protected tx 均保留拒绝。
- FNC 现 `FNCValidateReferencedForFinish` 要求无 ordinary WAL；新 retaining validator 仅允许**同一准确 retained inner**，仍跑真实 stable/ref/asset/fullfloor 检查，旧 validator 不放宽。

Android commit alias 没有 tx；单独 afterfloor 与 C intent 不证明 actual inner tx。双端共同要求 retained inner 与 active/floors/asset 由 native 同次验证，FINAL 才允许 GC。iOS 额外核真实 protected transactionId 与完整 anchor/tag，不能为跨端简化而丢字段。

同 FS promotion 要求 source/target parent 均可信、st_dev 相同，原 C hash/regular/nlink1 先核；rename 后核 target 原 hash/同 inode、source 已无并 fsync **两个父目录**。已有 exact outer 只恢复，不重写；foreign outer 或不明 dual staged/outer 现场 blocked、不覆盖。C 不再复制成第二份长期正式文件。

**入口门禁不可遗漏**：OS 未 FINAL 时旧 FSP3.route/FNCRecover/FMCRecover 会吃掉 retained journal，不能从正常 loader进入。新 private orchestrator 必须最先识别 pending enrollment 并独占该恢复；现有 private FSP3 普通 route 在发现 candidate sidecar/retained 事务且没有真实 enrollment barrier 时应拒绝，不能 autoGC。未来 Boot/Session 正式接线还必须 app-fixed discovery（包括 whole root 被删）先于已有普通 recovery/attach；未接完整前一律不启用生产。

## 5. 16MiB 真实阶段峰值

初次写 C/P 或推进 INTENT/key/floor 之前计费。P/R 正式+各一个 atomic temp 保留固定 **147456B**，不能在 key 已建后才检查未来 R 空间。C≤4MiB、metadata≤64KiB、asset≤1MiB、candidate≤1MiB、普通 WAL≤2MiB 均不变。

不能直接让旧 FNCPeak 把 staged C 当其它文件后再 reserve 两份 C。建议新 enrollment 专用只读 planner，列出全 Sessionroot 实际文件；仅对已准确认证的固定 P/R/C/asset/inner/anchor 项去重，其它 stale temp/不明 owned bytes 全计费。令 B 为其余实际 bytes，C/A 为**本次实际编码产物长度**，W=2MiB 原 cap：

```text
stage peak   = B + 2*C + 147456 + bounded anchor/marker reserve
publish peak = B + C + 2*A + 2*W + 147456 + bounded anchor/marker reserve
required     = max(stage peak, publish peak) <= 16MiB
```

发布后 C 只同 FS rename，故 publish 只需一份 C；不能把两个不同阶段最大值简单相加。iOS active/candidate 密文存于 Keychain 系统 DB，不计入 Sessionroot 文件总量；其系统 DB 物理占用不受本 planner 控制。planner 对每个已存在 formal/temp 先校验本次 exact role/Craw/Praw/Rraw/asset/inner，才减去其实际 bytes，不能按文件名扣除。anchor 必须为本次 source 或准确 after pending/committed 的真实 HMAC 对象，marker 必须准确固定正文；两次 anchor formal+temp 配对与 marker formal+temp 的实际编码和在扣除前证明≤4096B。anchor/marker reserve 对已认证的固定项去重；P/R/temp 槽已有 stale 占用时不能为新 write 再暗添第三份，须先依据准确阶段证据恢复/显式有界清理，否则 capacity blocked。最终以实际 create/write/shortwrite/fsync/rename/retained file inventory 证明，不宣称控制 SecItem 系统 DB 物理占用。

## 6. 具体回归与故障矩阵

- auth/anonymous、空/12000 hashes、两个16384字符转义 token；旧 Debug stage/repair/handoff/escrow、公私字段与旧 receipt 保留；P/R/C 解密真实 codec，不用 synthetic target。
- no-write prepare：existing key load-only，读前后全部 ledger/floor/file inventory 不变；坏模板/超预算/合法待恢复 WAL 下坏请求也零推进；C 精确 bytes 单次 seal、第二次发布不 re-encrypt。
- P/R exact schema、envelope/AAD cross-purpose/app/install/tx、decoded duplicate key/native BigDecimal/invalid UTF8/base64/cap+1；原 source tx 大小写准确保留。
- 每次 C/P/R temp-fsync/rename/目录sync、INTENT/key/R/BOUND、C promotion/两个父目录sync、asset/inner/floor/publish/finalize/verified/FINAL/两个 GC 前后 SIGKILL；新进程观测 exact原 C/P/R/candidate/hash/inner tx。
- 未 pinned 的 orphan temp 不自动当 authority。唯一已认证、能核准确 source/C/context 的 temp才允许受控恢复；坏/多 temp 或缺相应证据 blocked并保留。尤其 R durable temp 不能当 NoBindingRecord，key loss 必拒。
- BOUND 前 engine outer/asset/inner/Session/floor 必无发布；BOUND 后 action 不进 proof；FINAL 前 inner/outer必须仍在；正常 loader pending 门禁拒绝且不 GC。
- retaining mode foreign inner、missing inner legal active-before prefix可同计划前进；active-after missing inner拒；Android 无 actual tx alias不能仅凭 intent 成功；FINAL后 exact GC 丢回复可重验收尾。
- existing R 缺 key/改 key/TAG错/target错，FINAL未知写回复、不重放发布；两进程旧计划等待、新 scope不被重绑；staleCAS连续拒绝。
- staged C单份 rename、不明 dual path、symlink/FIFO/hardlink/parent替换、短写/ENOSPC/fsync失败/16MiB exact与+1/147456B预留+1；失败均不删安全 OS latch/floor或越过阶段。

验收只记真实 helper/FS/Swift CryptoKit 与显式 SecItem 主机模型+SDK编译；真实 Keychain、本期正式 App/设备/Host、完整四域能力仍另验，不能复用 B15a 设备证据。
