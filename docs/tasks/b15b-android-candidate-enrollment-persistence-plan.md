# B15b Android candidate enrollment 持久化接线计划

状态：基于真实冻结源码的实施计划；Root 已接受此页标注的取舍。此页不是 P/R/orchestrator 已完成证据。A provider r2 已另行冻结；当前不改 Store/engine/WAL/旧 core/fixture。下一片先实现 native-private strict P/R codec、固定 sidecar 与显式 retained 接口，旧默认关闭，不启生产 Boot/Session/Host 或业务授权。

## 1. 实际源码与最小改造点

| 实际文件/方法                                                                     | 已有能力                                                                                                              | 下一片准确改动                                                                                                                                                                    |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FoundationSessionPackage.kt` / `FoundationSessionStore.controlledMigrationV3`    | native source CAS、preserve facts、asset/candidate seal、preallocated两个UUID、完整 plan；最后直接 `prepareAndCommit` | 将原构建步骤 factor 为 existing-key、no-durable-write 的 `buildMigrationPlanExisting`；旧方法继续旧默认路径。新入口只把准确 plan 编码成 inactive C，不调用旧自动发布              |
| 同文件 / `sealExisting`、`compositeCrypt`                                         | 安装 AES load-only、AAD、实际 cipher bytes                                                                            | 新 native-private P/R crypto adapter 仅转发 load-only seal/open；不向外返回 AES key，不用 `crypt(...,true)` 的 `key(true)` 分支                                                   |
| 同文件 / `persistedPayload`、`expectedCipherHash`、`routePersistence`             | 当前 whole cipher CAS；outer-before-inner；真实 floor/asset验证                                                       | 新 first-intent 构建保持 observed CAS 两次核验，不暗中更新 expected；存在 candidate latch/artifact 时先受控恢复或 failclosed，禁止旧 route/ordinary autoGC 在 FINAL 前绕过 retain |
| `FoundationNetworkLegacyComposite.kt` / private `plan/envelope/parseOuter/budget` | exact C schema/AEAD/base64/source/target/full floors、4MiB/64KiB/16MiB                                                | 提取仅 internal 的 seal/inspect/preflight staged API，以及 exact rename promotion、retained outer entry；原 schema、purpose、旧默认不变                                           |
| 同文件 / `finish`                                                                 | ensureAsset→exact `commitPrepared`→target验证→删 outer                                                                | 新显式 retained 分支完成并验证准确 target，**保留 outer**；只有 FINAL durable/readback 后 exact GC                                                                                |
| `FoundationRecoverableCommit.kt` / `commitPrepared/finish`                        | mandatory durable outer verifier、准确 inner body/tx/candidate/full floors、合法 prefix恢复；旧 ALREADY 零写          | 新显式 retain-inner API，不改旧方法。完成时保留真实 inner WAL；activeAfter 而 inner 缺失在新 mode 保守 blocked，不能套旧 ALREADY                                                  |
| `FoundationNetworkLegacyFiles.kt`                                                 | no-follow read、exclusive temp/write/fsync/rename/directory sync                                                      | P/R 新 strict sidecar adapter 补0700/0600、uid/nlink/devino与固定文件范围；不将私有文件接入 generic Files                                                                         |
| `FoundationSessionCandidateKeyProviderV1.kt` r2                                   | OS namespace/key/latch、mandatory proof、实际 possession、FINAL-only credential                                       | 下一 r3 增窄 `withBoundCompositePublication` 与 FINAL cleanup guard，使 action 在 provider OS lock 内执行。不能把发布塞进 proof 回调；不能在 action 中重入旧 `ensureFinal` 锁     |

已有 Store/engine/policy 精确源基线见 `artifacts/p1-batch15b-android-session-v3-persistence-source.json`。A provider r2 见 `test-cases/android-candidate-key-provider-source-r2.json`。既有私有 adapter 只支持可信 stable v2→带固定 Network asset 的 partial v3；没有扩大为业务 Session3 reducer/四域 enrollment。

## 2. 新 P/R exact codec 与文件

Root 已冻结 outer **只有** `{formatVersion:1,enrollmentTransactionId:lowerUUID,cipher:canonicalBase64}`。不是增加 app/install/purpose 明文字段。AAD 为：

```text
purpose + '\n' + actualAppId + '\n' + verifiedInstallation + '\n'
+ 'session' + '\n' + enrollmentTransactionId
```

P purpose=`session-candidate-key-enrollment-v1`；R purpose=`session-candidate-key-binding-v1`。body/outer 的 enrollment tx 必须相同；body scope 对照真实 binary/native installation。加密只用现有安装 AES load-only。

- P body 原提案13字段：`formatVersion,purpose,algorithm,candidateCanonicalVersion,appId,installation,keyId,enrollmentTransactionId,challenge,source,compositePrepareCipherHash,sessionTransactionId,sessionCandidateCipherHash`。
- `source` exact `{sessionSchema:2,sessionCipherHash,fullFloors}`；Android fullFloors exact `{platform:'android',network,debug,commit}`，每 floor 为 null 或准确 `{version,digest}`。不删 null、不改历史字节对应值、不用 generation 摘要替代。
- R body 为冻结 possession exact14字段加 `possessionTag:hex32`。先验证原 native 数值/ASCII/lowerUUID/hex，再复制，不重复 r1 先 stringify 的精度错误。R/P 关系逐字段核验，R 的 planCipherHash 必须为 P 完整原文件 hash。
- P 文件 `candidate-key-intent.enc`，完整 outer sealed file≤65536B；R 文件 `candidate-key-binding.enc`，完整 file≤8192B。OS INTENT/BOUND 分别固定这两个 **whole file raw hash**，不是 body JSON digest 或仅内层 AES bytes。
- 新 `FoundationSessionCandidateEnrollmentCodecV1.kt`：strict UTF8/duplicate decoded key/trailing/surrogate/精确数值 lexer，exact body/outer、canonical base64、P↔R关系、原生 decode/encode。无 I/O/key/clock/授权。
- 新 `FoundationSessionCandidateEnrollmentSidecarsV1.kt`：固定三文件 P/R/Cstage，strict private root/files，exact add-only atomic temp→fsync→rename→dir sync→原 bytes readback；必填 existing crypto/files/budget adapter，不给默认成功 proof。
- 不存在 R 与 R 坏不是同一状态。既有 P/R 只能读回核同一 bytes，不重 seal 来迎合当前 key/latch；孤儿坏文件、未知同类 temp、缺 material 全部保留 blocked，不能清零重入主。

合法 P/R 最大形状可能达不到硬 cap；测试报告真实最大编码，不能添未知 padding 字段假造合法 exact64KiB/8KiB。预算 primitive 可分别测物理 envelope cap/+1，但不把任意填充 ciphertext 说成已认证合法 P/R。

## 3. C 先 inactive staging，再同 FS 原样 promote

固定 inactive `SessionRoot/candidate-key-composite.enc` 位于 `network-legacy-v3` active engine目录之外。文件本身是现 engine 的准确 outer envelope raw bytes，**不加新 wrapper/schema**；P.compositePrepareCipherHash 固定整份 raw C。没有 OS INTENT 的 staged C 不被旧 engine 看见；仍是不授权孤儿，不能自动 adopt。

推荐 internal 接口（名字可按现代码风格收敛，语义不变）：

```kotlin
// Store；已持 Boot->Session；no route/attach bump/default key creation
buildMigrationPlanExisting(targetWithoutRef, expectedCipherHash): NativeBuiltPlan

// engine；scope/asset/candidate/full floors真实验证，编码一次
sealPreparedEnvelope(plan): ByteArray
inspectPreparedEnvelope(exactRaw): NativePreparedFacts
preflightStaged(exactRaw, nativeDiskReservation): NativeStagedFacts
promoteExactStaged(exactRawHash, nativeBoundAuthority): Unit
recoverRetained(nativeBoundAuthority, retainedSession): RetainedCompletion
inspectRetainedCompletion(exactC, retainedSession): RetainedCompletion
releaseRetainedAfterFinal(nativeFinalAuthority, retainedSession): Unit

// ordinary WAL，新显式方法，旧 commitPrepared 行为不变
commitPreparedRetainingInner(exactBody, durableOuterVerifier): RetainedInner
inspectRetainedInner(exactBody, durableOuterVerifier): RetainedInner
releaseRetainedInnerAfterFinal(exactBody, durableFinalVerifier): Unit
```

`NativeBuiltPlan/PreparedFacts` 必须防御性复制，至少精确带 original source hash/fullfloors、outer tx、inner tx、target cipher hash/bytes、asset ref/cipher、before/after vector。不是 public JSON authority 或随意 File path。seal 不能调用 recover、写 file/floor 或改变 CAS。

promotion 重新认证 P/R/OS BOUND/实际 key possession、C raw hash/完整 facts；要求 target active路径不存在（或已经是同一准确 raw）、无 foreign WAL/asset/unknown temp。Cstage→active outer 使用同 FS rename，原 bytes/nonce/两个 tx 不变，不调用 `envelope()` 重 seal。rename 前后各核固定路径/inode/bytes；sync两个父目录，随后 exact readback。只复制再 delete 会多一份 C 峰值，本片不选它。

对普通 rename cut，重启只可能 stage 或 active 准确一处；两处都在、两处都不在（且需要发布）、hash不同均 blocked。未知写回复先重读，不重 seal、不 mint新tx、不生成另一计划。

## 4. retain 真实 inner/outer lineage，再 FINAL

Root 已批准新 private retain-inner + retain-outer mode：

1. 在 provider `withBoundCompositePublication` OS lock 内，重新核 mandatory P/R/source/C proof 与实际 possession，再执行 native Store/engine action。proof 回调只验证，不能借机发布。action获 scoped同步 revalidator，无 key handle；不能逃逸到异步线程或锁外使用。
2. engine 在 asset durable/readback 后调用实际普通 WAL 的 retained 方法；outer/inner准确 body、tx、Session candidate cipher、完整 floor vector 必须一致。
3. 当前 active仍source且合法 after-prefix/before-suffix，可在准确 outer/fullsource authority 下恢复缺 inner，body/tx/Session candidate bytes 必须同一。现 C 没存丢失 inner WAL 的旧 AES raw nonce，不能声称重建后 inner sealed raw 必定相同；原 inner 存在则不能重 seal/替换。
4. 当前 active已target但 inner 缺失，新 retained mode **blocked**。不修改旧 `ALREADY_COMMITTED` 零写语义，也不能用 A protected alias 的 version/digest 假称 OS 记录了实际 tx。
5. 完成后保持真实 outer与inner均在场；读回同 inner tx/body/candidate +全 after floors +native稳定 target +asset +outer准确关联，才准许记录 FINAL。
6. 维持 Boot/Session锁，退出 publication provider scope后可调用已有 `ensureFinal` 重新取得provider锁并fresh proof，不重入同一 FileLock。FINAL需要的真实 inner/outer仍在场，期间禁止旧 Session route自动GC。
7. FINAL durable/readback 后，在显式 FINAL cleanup provider scope重新验证 protected final hash/P/R/possession/current stable，再 exact GC inner/outer。不增加 completion receipt或sidecar。GC切点由 FINAL cleanup模式收尾，不能再走“未FINAL且inner缺”的 retained恢复分支。

普通 inner 文件只是恢复日志；Root批准的新 mode 中，它在 FINAL前另承担真实提交 lineage证据，因此不能沿旧 finish自动删除、prune或garbage。原 ordinary API/已有迁移 API 默认保持旧行为；新 private enrollment路径必须显式选择retain，并在首个 sidecar/latch出现时挡住旧自动路径。

## 5. FINAL binding，不新增文件或 core 字段

Root 固定 Android final hash：

```text
SHA256(ASCII('foundation-session-candidate-key-final-v1') || 0x00
       || canonicalSortedJSON(record))
```

record exact `{formatVersion:1,purpose:'session-candidate-key-final-v1',appId,installation,enrollmentTransactionId,planCipherHash,bindingCipherHash,sessionTransactionId,sessionCandidateCipherHash,targetCommitFloor:{version,digest}}`。

先严格 exact/UInt/ASCII/lowerUUID/hex，再递归 ASCII key 排序、无空白JSON、十进制整数编码。targetCommitFloor.version 是 P.source.fullFloors.commit.version+1（null按0），digest 是 R.sessionCandidateCipherHash。数据可由永久 P/R+OS INTENT/BOUND重建；只有在 retain inner/outer 的真实完成证据通过后才准许创建 OS FINAL。sessionTx 的实际 lineage通过仍durable C+inner 和 approved prepared执行路径核验，**不是 floor alias 自带 tx**。

C/WAL GC后，FINAL hash仍能由永久P/R重建。正常当前 state允许合法 successor：等初始 commit version 必须 exact 初始hash，更高版本必须真实稳定native loader/fullschema3/monotonic protected commit验证；不能仅用 public generation。没有 FINAL 不进入普通 credential mint。

## 6. Android 16MiB 文件账本与阶段预算

先记录真实变量，全部为最终文件字节，不是明文/字符估计：

- `A`：当前 `state.enc` 原 active bytes。
- `T`：新 Session candidate cipher bytes；**独立 state 替换 temp 占用 T，不能塞进 WAL额度**。
- `C`：准确 outer envelope raw size，≤4MiB；stage与active是同一份rename，无第二份C copy。
- `S`：immutable asset cipher size，≤1MiB；asset发布先完成再普通WAL/target写。
- `W=2MiB`：既有 ordinary WAL保守单槽上限，原Android实际更小 journalLimit不放宽；保留 **2\*W** 的 WAL/其atomic temp关闭预留，不能把它当 stateCandidate temp。
- `PR=147456B=2*65536+2*8192`：Root批准P/R正式文件与各一temp的固定保守预留，不另加final文件。
- `O`：实际SessionRoot全部其它owned文件/既存temp/安装marker/locks等真实字节。每一物理文件只计一次。计算O时只扣除已完整认证并映射到本事务 A/C/S/inner/P/R角色的现存准确文件；坏/未知/orphan先blocked，不能随意称已覆盖并忽略。
- `Q=4096B`：沿现engine的固定framework余量；不声称覆盖KeyStore系统DB、filesystem全部物理块。

原 engine budget 明确为 `other + A + T + 2*S + 2*C + 2*W + existingCompositeTemps + Q`。新rename模式减去C复制预留，但不能漏 A/T。新planner按阶段 max，不把互斥阶段的全部临时文件相加：

| 阶段                          | 必计文件/保守槽，不含共同 O+PR+Q                                                         |
| ----------------------------- | ---------------------------------------------------------------------------------------- |
| 写 inactive C/P/R、未INTENT   | `A + C`（C写temp与rename后正式路径为同一bytes角色）；既有非覆盖temp计O                   |
| active C promote/asset阶段    | `A + C + 2*S`；保留旧asset+atomic槽的保守关闭额度，不声称正常首次写必物理同时有两份asset |
| retained inner与state替换阶段 | `A + T + C + S + 2*W`；A原文件与T真实替换temp同在，S已稳定，W双槽独立                    |
| target稳定、FINAL前           | `T + C + S + W`；真实inner与outer仍在                                                    |
| FINAL后GC                     | 不高于前阶段；按每个切点实际仍在文件计费                                                 |

推荐整体前置上限：`Peak = O + PR + Q + max(A+C, A+C+2*S, A+T+C+S+2*W, T+C+S+W)`，要求 `Peak<=16MiB`。同一现存P/R/准确temp如果已被PR角色覆盖，不能再算入O；其它owned temp一律实际计费。若某retained实现确实需要重写已在场inner WAL或生成第二C而超出此表，必须先改planner并重新验边界，不能偷偷使用预留的其它槽。

每一步用实际UTF8、AES、两层base64完整产物重新计量；初次在C/P/OS INTENT/key/floor任何写之前完整预测后续峰值。现有 native `files.available` 的保守门禁不擅自放宽；测试分别覆盖16MiB文件上限与available返回不足。P/R reserve属于framework峰值，不把OS key database字节硬算为可计量文件。

## 7. 崩溃/未知结果处理

| 观察                                                       | 下一步                                                                                       |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| stage C/P/temp存在、无INTENT                               | 不自动采用、不create。明确首次native请求重新认证同源同plan才可继续；坏/未知孤儿保留blocked   |
| INTENT已落，stage C准确，未key/R                           | fullfirst-window proof成立才建key；先恢复，不能先attach bump                                 |
| key在、R不存在，未BOUND                                    | 仅Root条件窗口绑定当前key；不宣称历史key相同                                                 |
| R在未BOUND                                                 | 实际R/P/C/source/tag核验，只补同BOUND，坏R不能当absent                                       |
| BOUND，stage C在                                           | provider锁内原bytes rename并readback，再retained recover                                     |
| BOUND，active C/inner合法prefix                            | exact C/fullsource proof继续同body/tx/target；未知journal/thirdcipher/nonprefix不恢复        |
| active target、inner缺、FINAL未落                          | 新mode blocked，保留全部证据，不伪造历史tx                                                   |
| inner+outer retained、target/allafter/asset已验，FINAL未落 | freshnative final proof后写同一FINAL                                                         |
| FINAL已durable，GC尚未完成                                 | 仅FINAL cleanup模式核原plan/hash再删除剩余准确journal；可处理inner先删/outer后删的合法suffix |
| FINAL后current是合法successor                              | 原P/R和FINAL不变，当前stable loader/monotoniccommit另验；不回放旧C                           |
| whole SessionRoot丢失/旧snapshot/安装替换                  | appfixedprovider发现旧key/latch即blocked，不生成新身份或源来规避                             |

## 8. 开发/测试拆片与具体断言

1. **独立P/R codec+sidecars**：上述两个新K文件与 `android-candidate-enrollment-records.test.mjs`。原始精度、UTF8/duplicate/trailing/unknown/UUID/hex/base64、P/R/outer tx/scope/AAD互换、bitflip/短写/fsync/目录sync/readback失败、symlink/hardlink/宽权限/既有不同bytes全部拒绝；真实JCA/AES与FS，SDK编译；无系统key/device/业务auth。
2. **factor真实Store builder+engine staging**：同一个source CAS与load-only existingAES；坏shape/容量在route前零恢复；key缺不create；stage不可见、不同hash/tx拒绝、sameFS rename两处目录sync切点、原bytes/hash/nonce不变。
3. **新retained inner/outer与provider R3锁内action**：旧所有回归不降语义；每floor/prepare/target/fsync/FINAL/GC kill/replyloss切点，native实际inner tx/body完整核。新mode activeAfter缺inner必须blocked；旧ALREADY zero IO仍通过。回调不得死锁重取Session/provider锁，不回传key，不支持JS proof。
4. **预算精确与+1**：用可识别的既存owned padding/temp调O，分别使每个支配阶段Peak恰16MiB和+1，实际A/T/C/S大小计算；证明2W之外仍计A+T；C rename前后只一份；PR现存不doublecount；不足在stage/P/INTENT/key/floor前零写。最大合法P/R真实编码与物理预算primitive分别报，不用未知padding冒充合法record。
5. **最终private组合**：真实nativeP/R/OSprovider/evidence/retainedengine的代码路径全部消费；host OSkey模型与真正端上Keystore分开；source/private组合完成也不自动开启React/Host/producer。

下一片不改冻结core payload字段、不增加completion receipt/schema、不自动v3迁移，不把旧generic SecureStore、JS key或当前publicgeneration当authority。实际AndroidKeyStore/普通AppUID/API24/双端生产接线需要后续Root明确设备门禁。
