# C05 Inbox Store：crypto / key / bootstrap / WAL 缺口与下一最小片

状态：2026-10-16，只读审查与实施提案，待Root评审。本文只写新独立candidate，不改Root作者源、任何旧冻结合同、Session/Host/入口/设备/keys。Android N/G/L 已按准确三包核identity→卸载、5558关闭；其App UID结果只证明synthetic物理材料上的Files，不等于这里尚不存在的Store授权。

## 建议定论与下一片范围

推荐下一片 **S1：独立Inbox active认证frame + 双端真实AES-GCM原语 + 现有完整ledger codec的认证解码**。先不写mutable Store、不自动load/create任何key、不做初始化/受保护floor/WAL恢复、不接provider或Host。原生函数只接native既有key handle/material，测试使用显式synthetic key；不是JS可调用的seal/MAC服务。这个切片能实证scope/role绑定、精确bytes与保密性，同时不拿未实现的key/floor authority当条件恒真的callback。

S1通过后按S2独立key/discovery/bootstrap、S3专用prepared codec/单域WAL、S4 existing-only Store glue依次评审；也可Root要求将S2/S3分更窄，但不能让S1 authenticated decode返回Stable/Received/ready。当前没有合法初始化材料，因此不存在“补一个默认工厂就能上线”的existing Store。

下面frame/API是**新提案而非已冻结格式**；六leaf和物理budget仍沿已批准值不改。Root确认前不编码、生成新key或改旧domain。

## 只读源码事实及不可直接复用点

| 实际依赖                                                            | 当前能力                                                                                | 确定缺口 / 本片取舍                                                                                                                                                                                                             |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A FoundationDeepLinkInboxCodecV1 / I FoundationDeepLinkInboxCodecV1 | exact ingress-only ledger、scope/platform、version/seq/time/TTL、successor和canonical   | 没有cipher/envelope/floor、OS授权、claim/执行事实；可直接调用，不改parser/数字/URL规则                                                                                                                                          |
| A FoundationDeepLinkInboxFilesV1 / I同名.h+.mm                      | existing-only固定六leaf、物理lease/bytes/inode/fsync/预算                               | marker36B不是认证locator，RW不是授权；只读prepare-only不能recover写入。不得偷偷升级RO lease或在callback内再取锁                                                                                                                 |
| A FoundationRecoverableCommit                                       | 原子prepared successor、floor前缀、retained mode                                        | constructor只允许domain session/image；journal固定commit.prepare、random .foundation-commit-UUID.part、直接File IO及旧parser，不符合新六leaf/strict purpose。**不传domain=session冒用，不解冻扩大集合，不直接new它当Inbox WAL** |
| I FoundationRecoverableMetadataCommit                               | configurable protected floors/active、精确prepared/恢复                                 | ConfigCheck同样只允许session/image，metadata-prepare/temp/配置与Session loader/Keychain组合绑定，不能直接写本Files目录，不能把Keychain Session active当独立Inbox active；同样先另批purpose adapter                              |
| A FoundationSessionPackage Store crypt/compositeCrypt               | AES/GCM/NoPadding；compositeCrypt用key(false)；旧state可key(true)、installation()可创建 | alias foundation.session.v2.aes.<app>、旧installation/AAD/Root/floors均Session用途，不能调用或导出给Inbox；不是通用无副作用既有Inbox key provider                                                                               |
| I FoundationSessionCrypto.swift                                     | CryptoKit AES.GCM，接NSData key/aad，combined nonce+cipher+tag                          | 加密算法写法可参考；不复用FSSessionCrypto名称/Session key/installation.secret。NSData32在原生不等于ThisDeviceOnly provenance                                                                                                    |
| A/I candidate HMAC provider / OS latches                            | 已审独立candidate possession/BOUND/FINAL，受native proof限制                            | purpose/schema/credential authority属于Session candidate，**不能用candidate签名key、P/R/FINAL、旧Boot key或Session floor为Inbox授权**                                                                                           |
| 原C05 wire / shared coordinator                                     | strict current/grants、unknown、单flight、handoff/执行边界                              | 纯ingress v1没有持久位置承载claim/exec/handoff/ACK；Store做成也不能宣称完整provider或启capability                                                                                                                               |

旧B15a journal的正确恢复原则可借鉴；其类、路径/格式/默认语义不在本提案更改。若将来Root选择factor为多个domain，需列同源旧Session/Image/WAL全部回归与默认关闭新配置，不能在本片顺带放宽旧parser或目录允许集。

## S1建议新增完整文件与native API

Android仅新增 `FoundationDeepLinkInboxCryptoV1.kt`（固定frame/AAD、真实JCA AES-GCM和active codec组合）；iOS新增 `FoundationDeepLinkInboxCryptoV1.h/.mm`（strict frame/AAD、调用新独立Swift bridge）、`FoundationDeepLinkInboxAeadV1.swift`（CryptoKit）。如Root优先仅Android，iOS可由对应owner后续同向量实施，不能标双端已过。

```kotlin
// native-private，无React导出，无路径/JS token/provider registry。
internal object FoundationDeepLinkInboxCryptoV1 {
  fun sealActive(ledger: JSONObject, scope: Scope, existingKey: SecretKey): ByteArray
  fun openActive(rawFrame: ByteArray, scope: Scope, existingKey: SecretKey): CryptoCandidate
  // CryptoCandidate封闭副本，仅含经codec验证的private ledger/frameHash。
  // 名字和API不含Stable/Received/Current/Grant；没有commit/recover/createKey。
}
```

iOS对等 `FDICrypto1SealActive(NSDictionary*, const FDIC1::Scope&, NSData* nativeKey32)` / `FDICrypto1OpenActive(NSData*, scope, nativeKey32)`；返回native-private封闭value/错误，所有材料不进日志/JS。生产函数不获取或导出KeyStore key.encoded，不重建SecretKeySpec；主机synthetic key仅harness，Android真实Keystore随后独立App UID测试由Root再授权。iOS nativeKey32须长度准确，正式ThisDeviceOnly来源由后续provider保证，本函数不能凭NSData声称来源真实。

seal前完整validate/encode canonical ledger与scope，预检所有长度/输出上界，再操作Cipher；open先frame/长度/scope格式验证，再AES认证，最后完整ledger decode，并要求decrypted bytes等于ledger encode canonical bytes（不采纳认证但非canonical变体）。失败返回固定E_INVALID_REQUEST/E_INBOX_AUTHENTICATION/E_INBOX_CAPACITY，不带cause/path/link/tag/key/cipher。解码返回private原生数据，不是URL公开诊断或bridge receipt。

原生caller本身不能因持有任意AES key获得Inbox授权；后续只有独立existing-key provider才给正式Store调用这些primitive。S1没有production caller，也不建立“传SecretKey就表示安装已入主”的合同；测试不得把Session key传进去凑成功。

## S1待批准的exact binary active frame（避免提前解冻旧JSON parser）

建议新purpose `native-deep-link-inbox-active-v1`。采用定长binary header而非再嵌套JSON：现pure codec的strict parser为各自私有实现，没有可直接调用的通用parse入口；不为新envelope改旧冻结parser，也不先JSONObject/NSJSONSerialization丢失重复key/数值精度。

| 区域         | exact bytes                                                    |
| ------------ | -------------------------------------------------------------- | --- | ------------------------------------- | --- | ----- |
| magic        | 4 ASCII bytes FDIB                                             |
| format       | 1 byte，精确1                                                  |
| role         | 1 byte，精确1=active；S1拒所有其它值，不预放行prepare/envelope |
| sealedLength | 4 byte U32BE，精确后续sealed长度，无trailing；先界限再分配     |
| sealed       | nonce12                                                        |     | ciphertext(严格canonical ledger UTF8) |     | tag16 |

header10B，sealed=plaintext+28，whole=plaintext+38。canonical ledger≤524288，所以最大active frame524326，严格小于physical cap786432；whole/input均预检，不用字符数/估算。未知magic/format/role、错误length、截断、多余byte、bad nonce/tag、超上界均拒绝；无可默默忽略的extension fields。S1不接受prepare或OS saved-state envelope。

AAD建议精确定义：ASCII `foundation-deeplink-inbox-aead-v1` + NUL + header10B + U32BE(length)+UTF8(appId) + U32BE(length)+ASCII(inboxInstallation) + U32BE(length)+ASCII(platform) + U32BE(length)+ASCII(purpose)。文本沿既有Scope校验与strictUTF8，不扩app/account范围；长度先UInt32+本scope界限。header本身也认证，因此role/length不可换；app/install/platform/purpose与真实native expected scope来自caller，不信cipher自选。

Nonce必须由真实native AES-GCM随机产生：A Cipher.init(ENCRYPT_MODE, existingKey)→iv严格12；I CryptoKit AES.GCM.seal默认nonce→nonce/cipher/tag准确拼接。生产无注入nonce接口，不重复同key/nonce。golden用固定synthetic32B key+已知nonce的**open**向量，可由测试reference生成；seal只验真实随机往返/nonce不重复样本，不声称随机性证明。算法为既有AES-GCM，正式key目标256bit，非自创密码；S1 Android函数不读取SecretKey.encoded，不能仅凭SecretKey接口断言其size/provenance，256bit/配置由后续真实KeyInfo provider准入。主机测试明确32B synthetic key，iOS参数严格32B。本片primitive并不替代key provider。frame/AAD是需要Root批准的新purpose封装。

## S2：独立key与首次bootstrap必须先解决的缺口

以下是后续protocol要求，不在S1实现/默认启用：

1. **app-fixed discovery先于任何root/key/material create。** 新独立Inbox AES key、saved-state HMAC key、OS protected locator/commit head必须有固定app/purpose命名空间；不能仅按可删除的36B marker找key。root无而OS namespace有记录必须blocked。多scope、畸形/未知同prefix项立即bounded拒绝，不能无界aliases.toList再筛。
2. Android key handle真正非导出AES256/ENCRYPT|DECRYPT/GCM/NoPadding/随机化/无用户认证（若政策选择如此须Root确认）；load检查实际alias/KeyInfo origin/size/purposes/blockmode/padding/auth配置。I独立native random32B key受SecItem ThisDeviceOnly保护，non-synchronizable、固定service/account/accessibility，不读取或直接派生installation.secret。锁屏/OS访问错误不是notFound，不自动创建。
3. key存在、marker存在不证明它们配对，也不证明同keyId未换key。已有active/authenticated init candidate+OS bound digest可通过实际AES认证与exactraw绑定识别key替换；缺失任一证据不重新seal、入主或reset。不能拿alias文本作为密码学possession证明。
4. 首次可信fresh判定、OS INTENT/BOUND latch/schema/磁盘init plan尚未冻结。必须原生已验证compiled app/config与独立namespace无历史，OS INTENT耐久先于keycreate，准确init candidate/plan耐久先于protected commit/BOUND；存储发现不得依赖local plan存在。无需Inbox可用Session才能建盘，但必须future native ingress证据而非JS布尔；Boot存在也不自动证明fresh。
5. 推荐先允许保守失败边界：任何已有BOUND后缺key/ledger/plan或错配都blocked保留。未BOUND的首次key window如要可恢复，必须单独证明same exact有效intent/source、无既往授权/commit事实；不能copy candidate P/R/FINAL字段当新purpose已批准。Root此前candidate的安全原则可借鉴，具体Inbox schema需再评审。
6. 不能在现六leaf里偷偷新增init.plan/locator/secret/KeyStore lock文件。OS locator/latches和初始化文件位于何处、允许集如何演化必须先Root批准。现Files existing-only没有mkdir/lockcreate；bootstrap需专用native接口，不能让Files“顺便补齐”。

S2若尚未实现，S1在production没有合法existing key输入，保持未接线/unsupported；不能用harness的synthetic首次AES/fixture标成真实安装授权。

## S3：Inbox专用WAL与恢复的精确提议

下一WAL保持六leaf：formal `inbox.prepare.enc`、唯一 `.inbox-prepare.part`，active `inbox.enc`与 `.inbox-state.part`。新专用private `FoundationDeepLinkInboxJournalV1`，不用旧domain=session/image。prepare role/frame/body要新审；候选exact示意如下，未批准前不实现：

```ts
type CommitHead = { version: SafeUInt /*>=1*/; cipherHash: Hex64 };
type Prepared = {
  formatVersion: 1;
  purpose: "native-deep-link-inbox-prepare-v1";
  platform: "android" | "ios";
  appId: AppId;
  inboxInstallation: LowerUUID;
  transactionId: LowerUUID;
  before: CommitHead; // 普通更新必须既有，不接纳null=bootstrap
  after: CommitHead; // before.version+1，digest=candidateFrameHash
  candidateFrame: CanonicalBase64; // exact已封好的active frame，不恢复时重seal
};
```

另规定decrypted before+candidate ledger通过pure validateSuccessor，after.version=candidate.version；实际active旧版本/digest精确等before，marker/native expected scope一致；未知字段/重复/trailing/精确数字/UTF8/base64均strict。prepared至多1个，历史UNKNOWN不证明未提交；无bounded history表或未来原生ordinal不宣称永久UUID去重。缺真实source时不能仅凭candidate结构接受。

受保护head单独native provider（A AndroidKeyStore scope/seq/digest绑定，I Keychain原子head）先readback，不能以普通文件或JS callback存floor。单域更新只需一个protected commit head；marker不充floor。真实head格式、Androidbounded双head前缀/GC策略、iOSprotected-item ACL/更新语义、whole-root丢失发现需S2/S3冻结，当前没有这些provider。

顺序：locked校验existing active+protected head→纯validate successor/全部bytes/quota预检→seal**一次**candidate→seal准备体→写prepare temp/file fsync/readback/dirsync→publish prepare/readback→advance/readback protected head→写准确candidate temp/fsync/readback→publish active/readback→确认active/head都after→删除prepare+syncparent。各异常不删除唯一证据；返回未知后重试先准确读取持久候选，不二次生成token/nonce或把同UUID当never committed。

| active                               | protected head | durable valid prepare | 恢复                                                                                                        |
| ------------------------------------ | -------------- | --------------------- | ----------------------------------------------------------------------------------------------------------- |
| exact before                         | before         | exact before→after    | 继续该准确后继                                                                                              |
| exact before                         | after          | exact before→after    | 必须向前发布同candidate                                                                                     |
| exact after                          | after          | exact before→after    | readback后精确GC，缺失cleanup仍sync parent                                                                  |
| exact after                          | before         | 任意                  | 不合法prefix，blocked                                                                                       |
| 第三份cipher、错scope/key、坏prepare | 任意           | 任意                  | 保留blocked，不选最新mtime/seq猜                                                                            |
| active+head一致                      | 相同           | absent                | stable只读load；遇未知temp不自动GC                                                                          |
| active缺失但formal prepare存在       | 任意           | 任意                  | 当前Files只读prepare-only，**不偷偷recover写**；需另批具有floor/source授权的recovery lease或明确保守blocked |

最后一项是实际接口门禁：现Files RO不是可绕过的限制。建议普通更新WAL只恢复active仍存在的合法prefix；现single-rename replace不会合法制造active absent，缺失active当损坏blocked。若未来bootstrap确需prepare-only写入，必须单独设计/验收更高权限的专用bootstrap/recovery lease，不能本片改writable或new hidden backend绕行。

## 预算、锁与公开权威分离

现已批准physical cap是active/temp786432、prepare/temp1572864、root4194304、新增可用字节incoming+65536。S1准确frame max524326。S3准备body内base64 candidate最多699104字节，仍须加exact metadata、JSON escaping/canonical和AEAD frame真实bytes计量，不能先估计就放行。可建议prepare plaintext额外上限1MiB/metadata16KiB，但这是**待Root决定的新上限**，不把physical1.5MiB当任意明文或双base64保证。

完整峰值每阶段按实际A/T/P/J/M计费：写J前A+P+T+Jnew+36；写T前A+P+J+Tnew+36（旧A不能漏）；rename不复制但正式/临时重叠已计，返回fresh inventory才减少。任何prepared/head advancement之前预检后续完整计划峰值，不能先接受入队/advance再发现target写不下；相同候选已有temp只有认证到准确角色后才复用，不按文件名扣除。现FS quota物理层与将来encoded transaction planner是不同保证。

将来锁顺序仍Module→Boot→Session→Inbox（只取所需），existing key/discovery不得持Inbox锁后回取Boot/Session。S1纯crypto不取文件/OS锁。未来Store必须在既有Files lease内使用已验证key/head上下文，无外部JS/network/UI等待；prepare-only读不能在同callback里升级锁。临时source identity/restore pending仍由真实唯一Session owner提供，不新增HostSession，不改schema3业务Unavailable。

## S1实际验收门槛 / 后续未计项

S1批准后可做：完整新A/I源码SDK编译、真实JCA/CryptoKit（host非OS key）AES-GCM、测试专用synthetic32B key独立Node reference vectors、max524326/+1、header/nonce/tag/cipher每段篡改、错app/install/platform/purpose/role、truncate/trailing/unknownformat、invalidUTF8/duplicate/precision/ledger URL/TTL/successor维持原codec合同、immutable返回/错误无私有材料。seal输出random nonce+open往返，无production deterministic nonce入口。明确SecretKeySpec模型不叫AndroidKeyStore，NSData不叫ThisDeviceOnly。

真实Keystore AES load/KeyInfo/FD/冷进程与实际iOS Keychain测试要独立隔离App批准；真正bootstrap每cut/受保护floor/同raw candidate恢复/磁盘不足/目录sync未知、OS ingress、claim/exec/handoff/ACK均继续未实现。本段不注册FoundationDeepLinkInbox、不返回capability=true、不让shared fallback或getInitialURL成为authority。

## 请Root决定的最小项

- [ ] 接受S1独立active binary frame/AAD与A/I crypto helper/认证ledger decode切片；不先写mutable Store。
- [ ] 决定是否双端同时实施；若先A，只计A实际代码，I按同purpose另交owner。
- [ ] 确认S2独立key/bootstrap、S3专用WAL/head与S4真实Store glue后续单独评审；普通WAL不放宽prepare-only RO，bootstrap新权限不夹带。

本提案的依赖路径与准确SHA见同candidate `store-proposal-inputs.json`，实际逐文件读取。没有调用任何既有Session读写/key函数来补scope，没有修改旧冻结文件，也没有触发/替代host_session_b13。
