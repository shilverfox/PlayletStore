# C05 Android Inbox S3a：prepared 编码与认证原语候选

2026-10-18。独立candidate开发，Root作者源未修改，设备17包/H17/旧证据均未操作。仅以下7个新增作者文件，Root合入前均为absent：

1. `apps/mobile/android/app/src/main/java/com/boilerplate/FoundationDeepLinkInboxPreparedCodecV1.kt`
2. `apps/mobile/android/app/src/main/java/com/boilerplate/FoundationDeepLinkInboxPreparedCryptoV1.kt`
3. `packages/tooling/tests/c05-android-inbox-prepared-native-runner.mjs`
4. `packages/tooling/tests/c05-android-inbox-prepared-native.test.mjs`
5. `packages/tooling/tests/c05-android-inbox-prepared-reference.mjs`
6. `packages/tooling/tests/fixtures/c05-inbox-prepared-v1-vectors.json`
7. 本文档 `docs/tasks/c05-android-inbox-s3a-implementation-scope.md`

作者before/after与bytes/SHA见同candidate `author-allowlist.json`；旧13生产TU和12份既有回归wrapper/runner/reference/golden是未改输入快照，不是作者改动。实际CI发现函数已验证新wrapper唯一注册，repo-root解析使用`../../..`。脚本不依赖candidate专用inputs.json；合入后仅7作者项与Root既有13TU即可运行。测试默认不执行native（5skip）；opt-in才编译/运行。生成harness/log/sample默认在系统独立临时目录，或显式`FOUNDATION_ANDROID_INBOX_PREPARED_ARTIFACTS`下，均不需在Root写build源。

## 接受的范围与非授权边界

本片实现独立FDIP/FDPT format1、固定prepare AAD/purpose、完整before/candidate双FDIB、真实AEAD和原完整ledger successor校验。Root明确批准同一既有Inbox AES可在独立AAD角色下用于prepare，nonce由实际JCA随机产生；生产API没有caller nonce参数。只接显式native SecretKey作为原语输入，不取得/新建OS key，不导出key.encoded，不用bootstrap AUTH做saved-state/WAL MAC。

没有Context、Files、OS namespace发现/创建、protected head、锁、WAL提交/恢复/GC、Store、Session、原生入口或React注册；不返回Stable/Received/current/Grant，不打开capability。SecretKey参数不证明其来自合法Inbox OS provider。主机SecretKeySpec是公开synthetic256bit材料，JCA执行不等于AndroidKeyStore/ART。旧S1 active帧/AAD、S2a五role、S2b初始化、旧Files六leaf/4MiB/prepare-only RO、共享owner gate、旧Session/Candidate域均保持原字节。

## 二进制合同

prepared envelope：4B ASCII `FDIP`，format1、role1=prepared、U32BE sealedLength；header共10B。其后nonce12、ciphertext(准确FDPT明文)、tag16。sealedLength严格等于后续bytes；无trailing、未知format/role或extension。外层总长=明文+38，结构界限1049114B。原FDIB不因此放宽角色；active与prepared互换被拒绝。

AAD：ASCII `foundation-deeplink-inbox-prepare-aead-v1` + NUL + 准确header10B，然后依次U32BE长度+ASCII appId、installation、`android`、`native-deep-link-inbox-prepare-v1`。scope来自native expected参数，先按既有app/UUID规则校验，平台只接受android；不是由cipher选择。外层header本身也认证。

FDPT固定字段如下，A=app ASCII bytes，B=before FDIB bytes，C=candidate FDIB bytes：

| 字段 | Offset | Bytes |
| --- | --- | --- |
| `FDPT` | 0 | 4 |
| format=1 | 4 | 1 |
| app长度U16BE | 5 | 2 |
| app严格ASCII | 7 | A（1..256） |
| installation lower UUID | 7+A | 36 |
| platform=1（Android） | 43+A | 1 |
| transactionId lower UUID | 44+A | 36 |
| before.version U64BE | 80+A | 8 |
| before.frameSHA256 | 88+A | 32 |
| after.version U64BE | 120+A | 8 |
| after.frameSHA256 | 128+A | 32 |
| beforeFrame长度U32BE | 160+A | 4 |
| 准确旧FDIB | 164+A | B |
| candidateFrame长度U32BE | 164+A+B | 4 |
| 准确后继FDIB | 168+A+B | C |

版本使用整数逐byte读取，不经Double，拒绝高位/溢出，限定1..9007199254740991，before必须小于MAX，after严格before+1。hash是准确FDIB整体的SHA256（包括其header/nonce/cipher/tag），不是明文或文件mtime。两份FDIB先完整固定结构/长度预检，再认证其中ledger；不修改旧parser。所有字段必需且唯一布局，无宽松JSON/base64层，也不接受尾随bytes。

固定开销168，明文=168+A+B+C。B/C各上限524326，A<=256，明文上限1049076，外层上限1049114。真正合法极值已构造：256B app、32条pending record及32个配对episode，合法URL path尾部分配使before/candidate canonical ledger各准确524288B（版本1→2，其他不可变字段一致），各FDIB524326B。完整codec解码+validateSuccessor+JCA认证实际通过，不是将opaque cipher/plaintext补零。+1另构造合法字段/URL上限内的524289B ledger结构，它因容量被拒绝，不称合法ledger。prepared对应明文1049077/外层1049115，预检在任何Cipher/key前拒绝。

## API与完整认证过程

```kotlin
PreparedCodecV1.encode(scope, transactionId, beforeVersion, afterVersion,
                      beforeFrame, candidateFrame): ByteArray
PreparedCodecV1.decode(rawBody, expectedScope): Structure
PreparedCryptoV1.sealPrepared(beforeFrame, candidateFrame, expectedScope,
                             transactionId, existingNativeKey): ByteArray
PreparedCryptoV1.openPrepared(rawPrepared, expectedScope,
                             existingNativeKey): PreparedCandidate
```

Codec.Structure明确仅结构事实、不认证；构造私有，但decode合法结构即可得到，不授予ledger权威。encode计算准确hash，不接受caller hash。所有数组/Scope都深拷贝；strict ASCII拒绝替换解码；U32长度在转Int/分配前校验。

seal先冻结并预检两份FDIB和scope/tx，然后实际调用原S1 openActive认证before与candidate、完整旧codec.validateSuccessor，才产生FDPT并独立prepare AEAD。candidate本身不重seal；返回prepared只包准确原frame。JCA Cipher.init(ENCRYPT_MODE,key)产生nonce，严格检查12B；没有生产确定性nonce入口。

open先完成外层cap/header/scope预检，再actual AEAD；解密后的FDPT严格解析并核两份hash，逐一actual S1 AES认证及完整canonical ledger校验，重新validateSuccessor，再比对两份ledger版本与声明head。即使两frame是合法successor，声明版本整体平移仍拒绝。完整beforeFrame保留使active已经after时也能重验关系，不依赖“过去writer必定校验过”断言。

PreparedCandidate私有构造，内部工厂同样全认证。frames/canonical bytes/ledger都防御复制，toString固定`PreparedCandidate(private-not-current)`。没有key getter/OS proof/current语义。所有错误固定E_INVALID_REQUEST/E_INBOX_AUTHENTICATION/E_INBOX_CAPACITY，无cause/路径/URL/tag/key/cipher回显。预检用throwing SecretKey与Cipher provider观测验证：非法外层、scope/tx或任一输入FDIB结构不会触碰key/Cipher；认证后的坏明文不误称“before key”。

## 实际测试证据

- [x] 最终协议/最终packages路径：5/5 opt-in Node tests；2042个唯一native/JCA检查，全部check实际执行。
- [x] 独立Node reference不导入任何被测prepared实现；从已批准active规范自己生成FDIB、FDPT与FDIP。7 positive、42 authenticated negative；golden准确重建。
- [x] Node实际打开全部7份native随机prepared输出，包含准确1049114B最大输出，核双frame原bytes、明文hash、版本和body完全相等。
- [x] header/role/length/nonce/cipher/tag逐段（小frame每个sealed byte）、每个body截断、U64高位/安全整数边界、hash/双frame错误key、合法但错误body app/install、scope、purpose/prefix、声明版本平移、immutable/terminal/pending/seq/time successor反例、准确max/+1、copy与key回调修改输入、opaque/private构造。
- [x] 64个实际随机nonce样本无重复；不宣称统计随机性证明。
- [x] 完整15个production TU独立SDK36编译，不带host org.json或model TU。host JCA执行另用public synthetic SecretKeySpec、org.json:20180813。
- [x] 旧S1/S2a/S2b/Files 14/14 Node回归；native444+237+277+127=1085。S2b245效果切点=191可恢复+54partial保留。Files仍为126原合同+1经批准并发语义调整，不写127原样不变。
- [x] Root实际`discoverFoundationNodeTests`在candidate下唯一发现新wrapper；默认5skip能运行；生成物默认临时目录，不依赖额外Root inputs.json或新root/tooling目录。
- [ ] 新prepared原语没有ART/AndroidKeyStore执行；旧S2b17场景与hardlink ART未过的事实不变。

历史日志不覆盖：attempt1是生成harness的Kotlin typealias嵌套类型编译错误（production TU无该错误）；attempt2的2039通过属于尚未纠正的版本/hash排序修订，不能计最终协议；自审后改回上表批准顺序并补3个认证反例；attempt3/4记录后续协议/路径验证；最终attempt5按准确作者bytes通过。Root最终验收应重建golden/审AAD/独立跑完整15TU，不只信数量。

## 后续保持未完成

S3b：真正既有Inbox AES授权provider/existing ordinary-active loader、独立protected head、真实key possession、bounded序列与GC、统一app discovery。S2a现在只有openBoundInitial，不能假定已有普通AES getter；BootstrapComplete仍只表示初始盘面。未来新增head prefix必须在任何新建前统一发现其历史，不能让旧S2观察器忽略新head再误判fresh。

S3c：专用Journal的准确prepare写入/fsync/rename/head advance/active替换/GC与合法前缀恢复、完整库存峰值/65536空间、真实锁与每效果故障。当前S3a不写任何leaf，不扩大prepare-only RO，不叫WAL通过。

S4：真实Store/source/唯一Session owner、ingress/claim/exec/handoff/ACK与Host组合。任何后续phase仍须Root独立授权/验收，不能从一个authenticated prepared primitive推导current或ready。本candidate不改以上现有合同，也不启动设备。
