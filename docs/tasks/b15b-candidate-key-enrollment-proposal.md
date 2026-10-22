# B15b candidate HMAC key enrollment 最小可恢复提案

状态：**只读设计，待 Root 冻结 exact 私有 schema/API 后实施。** Root 已接受本文的条件恢复方向与 app-fixed OS latch 原则；字段、路径、预算和具体状态载体仍是提案。没有新增 key、enrollment 入口、自动迁移、runtime 字段或能力开关，没有操作设备/服务。既有 core、codec、candidate helper、prepared/WAL 冻结源码不改。

## 1. 推荐方案与保证边界

推荐一个固定安装、固定 purpose、**终生不自动轮换**的 candidate HMAC key；通过“认证 intent → 原生 key → durable possession binding → OS-protected BOUND latch → 准确 composite/Session 发布 → FINAL latch”一次性加入现有安装。candidateAuthorization 不加 keyId：冻结 payload 仍只保存已有 credentialCommitment，native 按固定 app/install/purpose 定位唯一 key。密钥绑定与恢复信息在独立 native-private sidecar/OS latch，不能偷塞 core exact 字段。

已有 BOUND 后，每次 key 使用都必须 load-only、验证原 binding 与当前 key 的 possession；任何缺失或不匹配一律保留盘面、blocked，不能重新入主。首次 unfinished intent、尚无 BOUND 时则有一个受控恢复分支：在第7节全部原生证据仍成立时，允许**把现在的 key 作为尚未完成的首次绑定**。这不证明它是最初生成的那把 key，也不延续任何既有 credential authorization。

本地防回滚模型与现有 protected floor 一致：攻击/故障可回放或删除普通 app 文件，OS KeyStore/Keychain 保护状态保持可信、不可由这些文件回滚删除。**KeyStore 非导出、ThisDeviceOnly 本身不等于系统级单调计数器**。若攻击者可一起回滚/清除全部 OS 保护状态，或已能以本 app 权限任意调用其 native 私钥 API，本离线方案不能证明旧安装从未存在；不宣称抵御完整 OS 快照/特权进程任意改写。该边界不引入新服务器或远程信任系统。

## 2. 已核实的真实代码与 API

### 当前宿主代码

| 代码                                | 当前行为                                                                                                                 | 本提案不能借用的假设                                                                                                 |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| Android `FoundationSessionStore`    | package 固定 AES alias；installation.id 在 Session root；read/write 验证 state 与 network/debug/commit floors            | `key(true)` 不是 candidate enrollment；新 wrapper 不得在旧安装丢 key 后走 create                                     |
| Android `FoundationBootLedger.read` | Boot state 缺失而固定 Boot KeyStore alias 尚在会拒绝 fresh                                                               | Boot 并不记录 candidate intent/key/BOUND；Session 安装 ID 换成新 UUID不能绕 app-fixed candidate latch                |
| iOS `FoundationSession.mm`          | 私有 installation.secret 32B、installation=SHA256(secret)，加密 ledger 入按安装命名的 Keychain，另有 anchor/commit floor | installation.secret 原字节不是独立 purpose candidate key；丢整个 Session root 后不能只因找不到当前 service就新建身份 |
| iOS `BootService/BootKey`           | 保留 marker/ledger时可定位并验证旧 Boot key；marker与Boot ledger都缺失时可生成新随机service                              | **不是安装终生 tombstone**；不能说 Boot 已替新 candidate root 删除检测担保                                           |
| 冻结 native candidate helper        | K `SecretKey→Mac`；I 原生 NSData32→CommonCrypto；固定32B比较                                                             | 不负责 enrollment/current/floor，不给它一个新 key 就证明旧 commitment仍有效                                          |

### 官方 API 与本地 SDK 实查

Android 官方 HMAC 示例使用 `KeyGenerator(HmacSHA256, AndroidKeyStore)`、`KeyGenParameterSpec`、`KeyStore.getKey` 与 `Mac`。本方案加载 native SecretKey 后直接传 Mac，禁止读 encoded、重新构造 SecretKeySpec或 JS import。硬件保护取决于设备能力，不能一概声称 StrongBox。[Android HMAC 示例](https://developer.android.com/reference/android/security/keystore/KeyGenParameterSpec)、[KeyStore 安全边界](https://developer.android.com/privacy-and-security/keystore)。

官方 `KeyInfo` 能查询 alias、keySize、origin、purposes 与 digest；可核原生生成的256位 HMAC-SHA256 key配置，不能把 metadata/alias 当 key 内容指纹。[KeyInfo](https://developer.android.com/reference/android/security/keystore/KeyInfo)。本地 `android-36/android.jar` 实际 javap 确认上述 getter、Builder.setKeySize/setDigests/setUserAuthenticationRequired、SecretKeyFactory.getKeySpec 可用。这里只读 SDK，未创建任何 key。

Apple `SecRandomCopyBytes` 产生安全随机 bytes，必须检查成功状态；candidate key 建议独立随机32B原生材料。`kSecAttrAccessibleWhenUnlockedThisDeviceOnly` 仅解锁时可读、不迁往另一设备，不能据此推断任意时刻可访问。[随机 API](<https://developer.apple.com/documentation/security/secrandomcopybytes(_:_:_:)>)、[保护属性](https://developer.apple.com/documentation/security/ksecattraccessiblewhenunlockedthisdeviceonly)。

GenericPassword 的 service/account 是唯一性的一部分；SecItemAdd duplicate 不能被处理为“删旧再建”。SecItemUpdate 会修改所有匹配项，必须使用精确 class/service/account/access group/synchronizable 查询，不以 label/模糊前缀更新。[duplicate 规则](https://developer.apple.com/documentation/security/errsecduplicateitem)、[精确 update 查询](https://developer.apple.com/documentation/security/updating-and-deleting-keychain-items)。本地 iPhoneSimulator27.0 Security headers 实查 SecItemCopyMatching/Add/Update、SecRandomCopyBytes、ThisDeviceOnly 与相关属性签名存在。Keychain 没有供本方案 fsync 多个 SecItem 与 app 文件的跨存储事务；不能把一次 Add/Update 当多个文件/floor已原子完成。

## 3. 固定定位与新私有持久对象

以下命名只在 Root 冻结后采用。所有哈希均64lowerhex，ID不扩 Unicode/账户/环境合同。

```text
appHash   = SHA256(TEXT(actualBinaryAppId))
scopeHash = SHA256(TEXT(actualBinaryAppId) || TEXT(verifiedInstallation))
TEXT      = U32BE(strict UTF-8 byte length) || bytes
```

- Android key alias：`foundation.session.candidate.hmac.v1.<scopeHash>`。固定 prefix/purpose，不接受 JS alias；keyId 是 intent 内 native随机UUID，**不作为换 alias/换 key 的自由参数**。
- Android latch prefix：`foundation.session.candidate.enrollment.v1.<appHash>.`；最多一个 `intent.<planCipherHash>`、一个 `bound.<bindingCipherHash>`、一个 `final.<finalBindingHash>`。沿已有 floor 做 OS-protected add-only marker alias；marker key不是 candidate HMAC key。不删除以重试，重复/多分叉/畸形 marker blocked。
- iOS key item：GenericPassword，service=`foundation.session.candidate.hmac.v1.<scopeHash>`，account=`key`，synchronizable=false、WhenUnlockedThisDeviceOnly；值仅 native NSData32。不公开 access group，不把跨 app keychain group默认为可信。
- iOS app-fixed latch：service=`foundation.session.candidate.enrollment.v1.<appHash>`、account=`state`，相同保护属性；单一准确 record，intent→bound→final，只向前更新，不回 null。所有新进程遵循同一 OS lock；SecItemUpdate 不是 CAS，必须锁内重读准确前态并 readback 准确后态。
- native sidecar：现 Session 私有 root 中固定 `candidate-key-intent.enc` 与 `candidate-key-binding.enc`；不放 FoundationFiles/generic SecureStore 根，不经 JS。目录0700、文件0600、拒 symlink/特殊文件/宽权限，完整写/fsync/rename/目录fsync/原样读回；整个 root 丢失仍由 **OS app-fixed latch**检测。

未来加载路径首先查询固定 app latch/prefix及已知固定 key namespace，然后才判断本地 intent 是否存在。不能以 `if (!localP) return fresh` 作门禁；install ID/secret找不到但任意该 app 的 intent/bound/final 残留时 blocked，而不是 mint另一安装key。

### P：认证首次 intent（exact 提案）

```ts
type CandidateKeyIntentV1 = {
  formatVersion: 1;
  purpose: "session-candidate-key-enrollment-v1";
  algorithm: "HMAC-SHA256";
  candidateCanonicalVersion: 1;
  appId: Id;
  installation: Id;
  keyId: NativeUUID;
  enrollmentTransactionId: NativeUUID;
  challenge: Hex32;
  source: {
    sessionSchema: 2;
    sessionCipherHash: Hex32;
    fullFloors: AndroidSourceFloors | IOSSourceFloors;
  };
  compositePrepareCipherHash: Hex32;
  sessionTransactionId: NativeUUID;
  sessionCandidateCipherHash: Hex32;
};
```

本片推荐先只支持可信 **schema2→schema3 的首次 composite enrollment**，统一 fresh 安装也先经真实 durable v2 anonymous source；不是向既有 schema3/已存在 authorization 任意补 key。后者若需要，另冻结明确授权来源，不能把没有 latch 解释成从未签发。

P 绑定完整 source，不仅 public generation：Android 固定 network/debug/commit floor；iOS 完整 protected version/digest/transactionId 与已验证 committed anchor payload/tag，保留原UUID大小写与确切字符串。source 包含凭据的实际 ciphertext 已受原 key/floor保护，不把原始 credentials放 P。P 自身用**已有安装加密材料、load-only**和独立 purpose/AAD认证；外层严格绑定 app/install/enrollmentTransactionId，未知字段/重复键/数值精度/预算全部严格检查。

`planCipherHash` 是 P 最终完整 sealed bytes 的 SHA256，由 OS intent latch固定；不是重序列化 JSON 摘要，读回必须 exact。C 是已批准 composite 的完整 sealed prepare 原bytes；P存其准确hash，不改冻结 C/schema 字段，无循环依赖。

### R：possession binding（exact 提案）

```ts
type CandidateKeyBindingV1 = {
  formatVersion: 1;
  purpose: "session-candidate-key-binding-v1";
  algorithm: "HMAC-SHA256";
  candidateCanonicalVersion: 1;
  appId: Id;
  installation: Id;
  keyId: NativeUUID;
  enrollmentTransactionId: NativeUUID;
  planCipherHash: Hex32;
  sourceSessionCipherHash: Hex32;
  compositePrepareCipherHash: Hex32;
  sessionTransactionId: NativeUUID;
  sessionCandidateCipherHash: Hex32;
  challenge: Hex32;
  possessionTag: Hex32;
};
```

R 同样用既有安装材料、不同 purpose/AAD加密并原样durable/readback；BOUND绑定**完整 R sealed bytes hash**。不是用 candidate key单独签自己的可替换record：P/source可信性与 OS bound latch同时不可缺。keyId相同只证明标签相同，不能证明 key没变。

### iOS OS latch 的 exact phase record 提案

```ts
type ProtectedCandidateLatchV1 = {
  formatVersion: 1;
  purpose: "session-candidate-key-latch-v1";
  appId: Id;
  installation: Id;
  enrollmentTransactionId: NativeUUID;
  planCipherHash: Hex32;
  bound: null | { bindingCipherHash: Hex32 };
  final: null | {
    bindingCipherHash: Hex32;
    sessionTransactionId: NativeUUID;
    sessionCandidateCipherHash: Hex32;
    targetCommitFloor: CommitFloor;
  };
};
```

final非null要求bound非null且相同binding hash，所有已有字段不得更新为另一值。Android final alias 的 hash 对应同一 final对象的固定二进制编码；Android intent/bound alias hash不是可写磁盘 metadata 的替代。格式/常量/编码仍待 Root 冻结，不能现就写入 OS store。

## 4. possession HMAC canonical 提案

与已冻结 credential target canonical **分离新 prefix/purpose**，不改旧19 goldens。只用元数据，无 token/账号。

```text
MSG = ASCII("foundation-session-candidate-key-possession-v1") || 0x00
   || U32BE(1) || U32BE(1)
   || TEXT("session-candidate-key-binding-v1")
   || TEXT("HMAC-SHA256")
   || TEXT(appId) || TEXT(installation)
   || TEXT(keyId) || TEXT(enrollmentTransactionId)
   || HEX32(planCipherHash) || HEX32(sourceSessionCipherHash)
   || HEX32(compositePrepareCipherHash) || TEXT(sessionTransactionId)
   || HEX32(sessionCandidateCipherHash) || HEX32(challenge)
TAG = HMAC-SHA256(K_candidate, MSG)
```

HEX32 是严格64lowerhex解码出的32B；TEXT不归一化、不trim，不改UUID大小写；拒未知字段/非法UTF-8/孤立surrogate。两个U32依次为binding格式与candidate canonical版本；其它固定字面值严格校验。R除possessionTag外各字段均进入消息或固定字面值，不能靠 JSON key顺序拼接。TAG私下以lowerhex64保存，验证时严格32B decode、重算、固定32B constant-time比较；不打印tag/digest/link/key/record。

Android 用加载的 SecretKey直接 Mac；KeyInfo建议精确 HmacSHA256/256bit/native-generated origin、批准的 sign配置。origin/generated metadata只能限制来源类别，不证明同一key未换。现 Root ART synthetic import探针是helper/provider证据，不能把 imported probe key当生产enrollment key。iOS 使用独立随机32B key的 native NSData，经 CommonCrypto执行；不导出RN，不直接用installation.secret原字节。native NSData短期copy无法宣称全进程内存可完全擦除，至少不落日志/JS/普通文件。

## 5. durable 顺序与准确 composite 关联

所有步骤 native持现锁顺序；涉及 Module inventory则 Module→Boot→Session，纯key/Session部分 Boot→Session。不能 Session锁内反向等Module/Image/Storage或网络。首次用户触发必须是未来受控 native ensure，不是公共 JS arbitrary plan；**恢复已durable计划应在同次attach更新Session fence/revision之前完成**，不第二attach。

1. **发现状态**：查询app-fixed OS latch、固定key及本地P/R/C/ordinary WAL/activeSession/floors。任何旧绑定/未知orphan都先进入对应恢复/blocked，不能直接生成新tx或key。iOS Keychain锁定/查询错误不等于缺失。
2. **可信源准备**：无既有intent时，原生完成既有ordinary WAL恢复并读回完整stable schema2 source/floors；无 opaque/missing mapping。完成真实四域 inventory/目标预算预检，构造唯一C的exact asset与Session3 candidate、inner tx/floor plan。目标 candidateAuthorization必须null；本步骤不是认证业务成功。
3. **C/P 耐久**：先将exact C作为未发布prepare耐久并认证读回；再将准确P耐久、认证读回。此时C自动发布入口必须被新enrollment gate拦住；旧C纯helper不会自动知道P，不得未接门禁就开放。没有 OS intent前崩溃，C/P可作为未生效孤儿保留，不能直接发布/创建key。
4. **OS INTENT**：在准确source/floors仍stable、key/latch无冲突时，add-only提交P hash与固定context意图，读回确认。只能该步骤后生成一把key。iOS精确SecItemAdd遇duplicate先读回已有record核同一intent，不delete/update换scope。
5. **创建/首次恢复key**：固定定位read现key；不存在且仍处首次INTENT、符合第7节全部条件才create。Android不调用generator覆盖既有alias；iOS只精确Add，不用Update替换key。unknown reply不立即generate第二次，先读OS状态。key存在时走第7节条件初次绑定；这不是历史key证明。
6. **R 耐久**：计算该key的MSG/TAG，写独立AEAD R，读回解密、核全部P/C/source/tx字段并验证TAG；R已存在时只load/verify，不覆盖。所有预检在任何 protected BOUND写前完成。
7. **OS BOUND**：基于exact R raw cipher hash创建BOUND并readback。BOUND存在后终生只load/verify，不替换key/R/P/初始C绑定。**任何 credential commitment mint、candidateAuthorization写、Session3 candidate发布都必须先强制验证BOUND**；raw crypto helper的key handle不交给可绕该门禁的业务调用者。
8. **发布同一C**：重新认证P/R/BOUND/key及exactC/asset；仅调用已批准exact composite/commitPrepared计划，sidecar durable/readback→exact innerSession WAL→floors→exact candidate。不得重新生成“等价”cipher、另mintinner tx或让caller提供任意plan。P/C hash不一致blocked，不改变冻结C schema。
9. **FINAL**：native稳定读回目标Session3与准确after floor/anchor/tx、asset关系，写一次FINAL+readback。before/after合法前缀中断由同一C恢复；缺FINAL不授正常key使用。此后首次计划可保留作安装级不可替换证据，不按LRU或logout删除。
10. **正常load/use**：验证OS三阶段对应、P/R原bytes与TAG、真实当前Session3/受保护floor。当前可为初始目标的合法后继，不要求cipher永远等于初始candidate：equal commitversion时须exact初始hash；更高版本需由真实native稳定loader/完整v3/单调准确提交链确认，不能仅凭generation大或JS receipt认定后继。mint仍另验fresh pending/fence/expiry/四admission。

关键先后是 `INTENT < key < R < BOUND < Session3 publish < FINAL < ordinary credential authorization`，而不是“先授权、以后补proof”。新 orchestrator 需要专用发布门禁，不能单靠P命名/文件存在推断状态。历史v2 binary不懂新sidecar，可能在尚未发布v3的source上正常写；新恢复必须发现source/floor改变并blocked，不能假称旧binary已服从新门禁。schema3/full protected floor已发布后，回放旧v2 source不得通过稳定验证。

## 6. 每个 cut 的恢复/阻断

| 原生可观测状态                                     | 允许处理                                                                   | 禁止处理                                                     |
| -------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------ |
| C/P存在，无OS INTENT，无key                        | 不授enrollment；首次新受控请求重新验证完整源，是否继续同计划需原生明确决定 | 把孤儿C自动发布；仅凭文件就create                            |
| 无OS INTENT却已有key/R/BOUND/FINAL                 | blocked、保留所有证据                                                      | 采用orphan key/自签R、清孤儿重新建                           |
| INTENT存在，P/C缺失/坏hash/source不匹配            | blocked                                                                    | 根据剩余key补造P、重置source或换tx                           |
| INTENT，source精确仍v2、无key/R/BOUND/after事实    | 同一P原生恢复create一次，unknown后先reload                                 | 产生新P/新installation规避旧intent                           |
| INTENT，key存在，R未durable、BOUND不存在           | 仅第7节全部条件成立时将当前key作首次绑定；否则blocked                      | 声称证明key未变；把此规则用于任何已BOUND安装                 |
| R已durable、BOUND未落                              | 验证exactR+possession后补同一BOUND；R/TAG不匹配blocked                     | 覆盖R来迎合当前key                                           |
| BOUND已落，key缺失/变更或R/P缺失                   | blocked，保留latch                                                         | 再create/recomputeR/改binding hash；借原始intent重新初次绑定 |
| BOUND，C处合法after前缀/inner WAL exact            | 同一P/R/C/key复核后完成exact原candidate/tx，之后FINAL                      | 用旧source重加密新candidate、先ordinary恢复不同WAL           |
| BOUND，active第三cipher/未知WAL/非法floors/asset坏 | blocked                                                                    | 猜当前账号/回退v2/跳过asset完整性                            |
| 目标已稳定、FINAL缺失                              | 核准确目标与after tuple后补同一FINAL                                       | 再发布新目标或把handoff/ready当完成证据                      |
| FINAL全齐、caller reply丢失                        | load同一binding事实，正常返回后续控制流；不生成key或回放业务操作           | 以JS超时作key未创建/authorization未提交证明                  |
| 任意阶段whole Session root删除/换旧root/install    | app-fixed latch仍可发现，P/R/source不符则blocked                           | 没本地P就fresh、挑新install规避旧key                         |

锁只保护相应native进程协议参与者；不承诺阻止另一恶意同UID进程直接调用Keystore。错误与native diagnostics只含公共阶段/稳定错误码，不能输出key、TAG、原始P/R、token、私有link或cipher bytes。

## 7. 首次 key-exists/R-missing 窗口为何可条件恢复

**必须一起验证的前提**：

1. native从固定app OS namespace读到唯一、准确且已保护的INTENT；P/C原bytes仍认证、hash相同，P原始source完整floor/anchor经过真实loader再验证。
2. app-fixed所有BOUND/FINAL位置均确定不存在，查询错误/解析错误/多条不当absence；不能只看当前installation局部prefix而漏旧安装BOUND。
3. 当前active为P中的exact schema2 source cipher，完整floors与P完全相同；本次enrollment没有schema3 active、inner ordinary WAL、目标after floor或其它发布事实。prepared C本身允许存在，但未发生内层发布。
4. 首次协议从一开始就强制：任何candidate credential HMAC mint/authorization/Session3发布前都durable验证BOUND，BOUND永不删除。既有legacy schema3/key授权记录不能归入此分支。
5. 只使用P固定key定位下可通过原生配置核验的key；不存在则可创建，存在则不替换、不认为它“必定最早那把”。R若存在必须验证，不允许把坏R当缺失。
6. 冷恢复在Session.attach bump前完成；若fence/cipher/floor已被attach/旧writer改变，证据不足就blocked，不能回退这些变更。

推理：若曾有任何已允许的candidate authorization或Session3发布，按前提4必已有受保护BOUND。前提2的可信absence与此前存在授权矛盾，因此此窗口没有旧candidate authorization可复活。即便当前key是在尚未完成首次intent期间被换成另一把合格native key，首次绑定只为这次仍有效授权建立起点，没有把旧commitment改签或恢复旧授权。

以下反例使放行不成立：BOUND被普通文件模拟/可回滚删除；只按当前install查而漏app旧BOUND；曾允许helper在BOUND前mint可持久authorization；source仅比较public generation而非完整cipher/floors；有afterfloor或inner WAL却只因当前active回放成v2而忽略；把R坏tag当无R重写。任何一项出现都必须撤回条件恢复，退回blocked基线。

这项恢复方向已获Root接受，**没有声称本仓库现已实现这些前提**。在真实loader/wrapper/latch及负例验收完成之前，keyexists/proofmissing仍应unsupported/blocked。

## 8. 根删除、旧快照与有界性

OS latch不在Sessionroot，也不由genericSecure/Files暴露；无本地install时仍用实际appHash先查。发现历史scope不能静默迁入新scope。iOS旧Keychain遗留/全root删除必须诚实blocked；新合法重装如何显式退出旧安装是独立产品/恢复政策，本片不实现reset/delete。若Root要求在Boot本身创建新service之前也阻断，需要Boot owner增加native前置发现；仅Session loader门禁可以阻止Session重新入主，不能事后声称Boot没有新建历史。

旧v2文件回放后protected Session floor、BOUND/FINAL仍在，不能重新跑first intent。samekeyId换key后R的固定TAG失败；试图用新key重签R会改变sealedR hash，与protectedBOUND冲突。P/R同时回放旧字节也不能降低OS latch阶段或当前Session floor。若所有OS证据也被特权删除，超出本地模型，不用“找不到”假造安全证明。

有界建议：每app一个未决intent、一个安装key、一个binding、三个阶段latch；没有按账号/refresh增长的表。P与R保留固定初始证据，不保存每次candidate凭据。预算**建议待批**为P完整sealed≤64KiB、R完整sealed≤8KiB、iOS latch≤4KiB，实际UTF-8/AEAD/封装再preflight；C既有4MiB/64KiB/16MiB与普通Session/WAL上限不变。不能靠新key协议偷加Session字段或放宽现预算。

## 9. Root 尚需冻结的最小决策与验收

- [ ] exact P/R/possession canonical与OS locator/marker record、字段边界、new-purpose/AAD、上述独立小预算；先共享synthetic goldens再双端实现。
- [ ] 本片是否先仅允许schema2首次composite enrollment；已有schema3/no latch保持blocked，不能默认为未用过授权。
- [ ] iOS独立随机32B key与ThisDeviceOnly定位、Android精确origin/purpose配置，以及native key wrapper在每次mint前强制BOUND/FINAL。
- [ ] app-fixed残留对合法重装/根丢失的blocked策略；是否还要求Boot新service创建前预检。没有批准不实施reset或自动归并旧安装。
- [ ] native orchestrator与现composite loader的门禁顺序、单次attach前已有P恢复、发布前后真实exact证据，不改冻结core字段。

实施验收必须调用实际新native provider，不靠fake Binding：首次创建/正常cold load、每步kill/reply丢失、keyexists/Rmissing条件恢复、已有BOUND换key/missing拒绝、P/R/C任一坏/缺、wrongsource/fullfloor/tx、after前缀、内层未知WAL、旧v2/wholeSessionroot回放、app固定latch发现、iOS锁屏与OS查询错误、短写/fsync/ENOSPC/预算+1、多进程锁竞争、签发前BOUND硬门禁与source未变。Android真实生成非导出key和真实Mac；iOS实际Keychain readback/CommonCrypto；所有失败不删旧资源、不重新入主、不输出私有材料。
