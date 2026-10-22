# iOS Inbox S3b：ordinary protected head writer / existing-only loader

本片为Root CI32（1071个源输入，digest `c73b6ebed3901ddffe3285c1e90f09fbb6e4474f1b0f4b6cac8f2f043b256911`）上的私有候选。仅新 `/private/tmp/c05-ios-s3b-r1-ooq_rko0` 中写入；Root源码、PBX、SDK、模拟器、真机、签名及真实Keychain未操作。最终验收与交接以同目录冻结JSON清单为准，本文不把主机成绩写为真实iOS/Keychain运行。

## 交付范围

- 唯一 `FDIN3::Parse` 纯结构九role grammar；S2a KeyProvider、S2b Keys和新ordinary模块共用。保持原app-fixed service/account、descriptor、purpose、32B、9项目cap与10项sentinel；原初始前缀、相邻head/ready缺head语义不改。结构结果不持密钥、不构成授权。
- `FDIH3::ExistingLoader::ForCurrentApp()->loadExisting()` 只读取existing coordinator和Inbox，必须完整COMPLETE/binding真实AUTH HMAC及初始AES验证、当前namespace实际metadata/material稳定、ready单head、准确marker、无WAL/temp、真实S1 AES/canonical版本和raw frame hash匹配。返回private observation只表示锁内本次读，不是永续Current/Grant/Store/ready。
- `HeadWriter::ForCurrentApp()->withExistingWritable(callback)` 自己取existing bootstrap协调锁，再取原Files真实Inbox lease。Context私有构造、同步、同线程、返回后失效；两者共享唯一ProcessOwner TU，没有打开同Inbox lock的第二个FD，没有新mkdir/缺锁补造。BootstrapFiles.mm和Files实现保持原字节。
- `advancePrepared()`、`collectPredecessor()` 无调用者tuple/key/alias/bytes/durable参数。只从真实formal FDIP读取、旧S3a实际AEAD+两个完整S1 active+完整successor导出tuple。真实sync/readback/parent sync在OS效果前完成，最多相邻两head。
- 普通AES材料只存在新native TU的完整fresh属性+32B material快照，调用实际旧S1/S3a；没有公共key getter、通用MAC或新增加密nonce输入。S3a、CryptoKit、S1、HeadBootstrap字节不变。
- head新增固定沿用原独立随机Keychain item及固定head-role possession HMAC；GC仅在candidate active准确并真正sync/readback、formal WAL仍在时，删除认证FDIP的最低前驱。exact-name删除新port私有，窄至固定service、完整合法head account、已验证accessGroup；不得删AES/AUTH/五base/永久anchors/最高head。成功后全namespace精确增/删delta、保留metadata/material/HMAC及真实fresh readback核验。
- OS效果开始后，任何异常/未知OS状态、最终FS checkpoint/FD关闭失败均保持HeadUnknown；Unknown使当前Context poisoned，调用者吞异常也不能继续效果或伪报成功。无自动重试、re-seal、删除未知现场或猜赢家。

## 普通路径与文件顺序

| head / active / formal FDIP | S3b行为 |
| --- | --- |
| before单head / before / exact | 真实formal prepare耐久后创建exact after head |
| before+after / before或after / exact | advance幂等无新增；candidate未真实发布不GC |
| before+after / after / exact | candidate真实sync/readback后仅删最低before |
| after单head / after / exact | GC幂等；普通loader仍需WAL清理 |
| after单head / restored before / exact | 不降head、不重建；等待后续Journal准确roll forward |
| before单head / after / exact | blocked，保留异常顺序 |
| pair无WAL、ready缺head、未知temp、缺root/marker/lock | blocked/RecoveryRequired，保留 |
| matching单head / matching active / 无WAL/temp | ordinary只读本次观察 |
| prepare-only RO | 不升级、不补active |

candidate temp仅在after head已存在且与认证candidate逐字节一致、formal active仍before时允许保留；before单head的candidate temp或unknown temp一律拒绝。准备文件写入、active发布、exact temp发布、最后清WAL和崩溃恢复属于S3c，本片没有生产Journal文件发布接口。测试使用旧真实Files lease或明确host fixture制作并fsync实际文件，不能把fixture当已实现的生产Journal。

## 修改范围与兼容性

旧生产五路径：KeyProvider.mm、BootstrapKeys.mm（只抽出重复grammar）；Keychain.h/mm（只有新ordinary friend/私有exact-head-delete/default SecItemDelete与显式测试port）；BootstrapFiles.h（只有ordinary friend与前置声明）。旧host wrappers两个只加入唯一Namespace TU。新增Namespace.h/mm、Head.h/mm、新host wrapper/runner、独立Node oracle及public synthetic JSON、本文件。最终author-before/allowlist列精确SHA；未列路径一律原样。

默认无任何test宏，Synthetic/ports后门不导出；没有Host/OS ingress/Store/Session接线或capability=true；PBX Sources/main整包接线留Root后续单独审查。新默认完整host closure为14个ObjC++ TU加旧Swift；旧S2a closure新增Namespace后为5个ObjC++，旧S2b为11个，原案例数量不变。

## 平台保证与限制

Keychain数据不是Android非导出SecretKey，数据在受限native TU内可用；固定AfterFirstUnlockThisDeviceOnly、synchronizable=false、Data Protection Keychain和实际属性/密码学持有检查，不能宣传Secure Enclave通用AES、KeyInfo origin或通用硬件单调counter。防普通应用文件回滚依赖Keychain head状态可信且不随文件一起回滚；恶意同entitlement native code、OS整域清空或合法旧完整Keychain/整机快照回放不在保证内。固定Service不冒充显式OS entitlement证明；真实签名/AppUID/Keychain验收留Root。

exact删除依赖同app合作锁和完整before/after核验；公开Security API无跨File+Keychain事务或材料CAS。成功、错误后实际是否生效等未知必须保留为Unknown，下一个新owner按实际完整状态观察；不会以错误推断“没发生”。NS immutable/Foundation/CryptoKit副本不宣称完美清零。每个已知exact item加载后严格32B；Security内部没有提供value分配前字节上限，不改写既有受限查询的说明。

## 主机验证与尚待验收

最终fresh主机结果已通过：新3/3、590个唯一native（530个结构oracle+60个流程/反例）、9个负编译、默认14个ObjC++和Swift完整生产编译链接。原五组15/15通过：S2a50+6负编译、S2b39core+168cuts+9负编译、S1主机392+12独立native随机解密+54reference、Files116+真实双exec锁、S3a1684+7负编译/7独立随机解密。S1/Files的SDK子项通过test-name-pattern明确排除，非设备成绩；默认发现12项验证通过，新wrapper恰好发现1次，默认3skip不计通过。详细validation/命令日志冻结在私有交接目录。

独立Node oracle 530项（512全部role子集和18个畸形/边界），真实macOS POSIX、实际CryptoKit、明确SecItem模型、完整默认生产编译/链接及负编译。测试fixture从一次真实host POSIX S2初始化/seed与显式OS模型克隆，每例目录与rows独立；不称多次真实OS provisioning。最大样例实际524288B账本×2、524326B active×2、1049114B FDIP、candidate temp峰2097802B；不是padding伪造。

以上旧回归均按最终原生字节分别复跑并保留证据；不把skip算通过。首次编译缺少Head类型namespace限定、runner漏捕获已有FDIPC3::Error、旧初始新增数量45误标>=50、fresh-drift切点位于本次认证读取开始前等作者测试失败均保存；修复只按具体原因，不删除或改写旧日志。最终未通过项不得写为完成。

- [ ] Root独立源码/实际host验收与selective merge。
- [ ] 实际iOS SDK/PBX/main整包与真实Keychain运行。
- [ ] S3c WAL/Journal、S4 Store/Ingress/Session唯一来源。

## 同字节换inode耐久反例

自审在首个589项绿轮之后另加真实反例：formal WAL最初已sync，但在后续完整OS快照阶段被同字节新inode替换，首版只比较bytes，实际错误新增第9项（`changed=1 rejected=0 addsBefore=8 addsAfter=9 actualHeadRows=9`）。保留原Head.mm和红日志，最小修订在新head前再次对同Observation执行syncExact与parent sync，GC前同时重验formal WAL与candidate Observation；最终同例真实绿为`changed=1 rejected=1 addsBefore=8 addsAfter=8 actualHeadRows=8`，最终590项全部通过。该测试使用明确host注入与真实POSIX文件替换；不是实际OS Keychain故障/进程kill/断电，也不声称抵抗任意恶意同entitlement native并发。

## R2：GC末次exact material复核（待Root独审）

R1后来经独立深审被拒绝：GC私有removeExactHead末次loadExact确实读取了predecessor的32B material，却只比较attrs；删除后的retained delta排除已删项，不能追回该检查。原R1绿矩阵与回归不覆盖此P2，不能据它们升级R1。真实R1红和原日志永久保留。

R2生产仅改Keychain.h/mm和Head.mm：私有delete参数增加同lease `t.protectedState.material[name]`；冻结准确32B expected，末次loadExact仍逐项核attrs和32B，然后固定32轮XOR对比实际current material与expected，全部相同才调用SecItemDelete。失配显式HeadUnknown，在既有effectStarted catch内poison Context并向外保留typed Unknown；即使callback捕获也不能返回成功、复用Context或删除。无新增public getter/任意account/调用方durable参数，不要求Security未提供的跨SecItem CAS；最后已核读取之后的任意恶意替换不在此修复承诺内。

独审固定ContractRunner.mm（SHA ee8e81e3615b227c853b9f1a9fa91a2c58611ab944438068d5265f5094cc4910）和run-fixed-contract.py（SHA 7a914c47fba2cb894fc0dd97650c9d16906ef93a4c8b915223cb16295136cb0f）原字节/预期不改。fresh R1实际红 accepted1/deleteDelta1/remaining8；R2同合同实际绿 accepted0/rejected1/deleteDelta0/remaining9且typed Unknown。原590 native/9负编译/default14 ObjC+++Swift完整host闭合3/3仍通过，原runner/wrapper未修改。另35个独立host反例覆盖32个逐字节失配、31/33B末次结果、捕获Unknown后的poison/外层Unknown与零删除；不冒充实际Keychain运行。

R2其余旧回归与完整源码SHA/作者差异以本候选冻结validation与逐命令回执为准。相对R1仅上述3生产和本文档变化，其余1076/1080输入逐SHA保持。PBX、SDK、真实Keychain/设备、Journal/Store/Ingress/Session均未修改或验证；Root须独审后再决定selective merge。
