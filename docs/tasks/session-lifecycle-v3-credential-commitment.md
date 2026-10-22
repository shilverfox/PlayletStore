# B15b 补充：native candidate 凭据 commitment

状态：**Root 已批准 canonical version1：固定prefix+NUL、U32BE严格UTF-8长度、presence位、U64BE安全整数，以及完整消息上限33882bytes。** Node reference/golden及两端真实native canonical/HMAC/fixed32 compare子原语已实现并通过主机harness与SDK编译；**安装保护key enrollment/生命周期、正式Session prepare/commit中的mint/compare及设备接线仍未实现**。本补充不改冻结core/A1/I1/WAL，不把policy格式验证当作凭据授权。

## 1. 格式验证不等于授权

`candidateAuthorization.credentialCommitment` 的格式固定为 `/^[a-f0-9]{64}$/`，即32字节HMAC-SHA256的小写hex。它只存在于 native authenticated private state；不进 bridge receipt、日志、公共诊断或 JS。不能用公开SHA256(credentials)替代，也不能允许JS直接提供一个64hex去建立授权。

当前 pure policy 验证该字段只是在验证**持久schema格式**；它信任调用者已经通过原生加密/受保护floor验证的state。policy未实现凭据序列化、HMAC mint、constant-time比较，不能据其测试宣称“已验证输入token与candidate匹配”。未来真实 prepare/commit 入口必须在同一Session事务中使用native key计算并比较。

现新增独立crypto helper实现了这些计算函数，但没有被A1/I1 policy或正式Session调用。不要把helper的合成输入/HMAC通过，记成正式candidate授权已落地。

native key按安装、app和固定独立purpose隔离；不得复用网络token作为key，不经JS。key缺失/改变不能悄悄重新mint并开放既有授权；保留盘面并blocked。Android Keystore非导出HMAC key、iOS安装保护材料的独立purpose派生/保护key由各端方案统一冻结后实施。

## 2. 已批准 canonical version1

不使用平台默认JSON序列化、字符串拼接分隔符或对象字段遍历顺序。唯一顺序的二进制消息：

```
UTF8("foundation-session-candidate-v3") || 0x00 ||
TEXT(installation) || TEXT(appId) || TEXT(environment) ||
ACCOUNT(accountId) || U64BE(generation) || TEXT(transitionTicket) ||
CREDENTIALS(credentials)
```

| 编码                | 准确规则                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------- |
| TEXT(s)             | U32BE(严格UTF-8字节数)后接原UTF-8字节；不trim、不normalize、不隐式转换、不替换无效surrogate |
| ACCOUNT(null)       | 单字节0x00                                                                                  |
| ACCOUNT(string)     | 单字节0x01后接TEXT(accountId)；不能把null编码为空字符串                                     |
| U64BE(n)            | 8字节无符号大端；输入必须safe integer 0..9007199254740991，拒bool/负数/NaN/小数             |
| CREDENTIALS(null)   | 单字节0x00，且必须accountId=null                                                            |
| CREDENTIALS(object) | 0x01后接TEXT(accessToken)、U64BE(expiresAt)、REFRESH；且accountId非null                     |
| REFRESH absent      | 单字节0x00                                                                                  |
| REFRESH present     | 0x01后接TEXT(refreshToken)；present undefined/null/空串拒绝，不能与absent合并               |

输入对象exact字段仍按当前Session合同：credentials仅accessToken/expiresAt与可选refreshToken；token为当前native接受的ASCII `0x21..0x7e`，长度1..16384；ID仍现有ASCII `/^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/` 范围，环境仍development/staging/production且受binary启用范围限制。本算法没有扩大账号ID、token或环境支持。UTF-8长度规定用于跨端一致性，不授权额外字符。拒未知字段、invalid surrogate，不把非法UTF-16替换成U+FFFD再计算；合法surrogate pair仍因当前ASCII范围而拒绝。

完整消息上限 **33882 bytes**，必须计算所有prefix、NUL、长度帧、标记、整数及实际文本字节：prefix31+NUL=32；五个scope/ticket TEXT的长度帧20、内容最大 `4×256+11=1035`；account presence1；generation8；credentials presence1；access/refresh两个TEXT的长度帧8、内容 `2×16384=32768`；expiry8；refresh presence1。总计33882。account=null时不写account TEXT、credentials=null时不写任何token/expiry/refresh部分，不能用空串补齐。超限不截断、不归一化、不先mint后报错。

最终计算 `HMAC-SHA256(K_install_app_purpose, message)`，保存lowerhex64。scope、ticket、identity、generation、所有凭据字段与presence均进入消息；任一改变必须不同目标。HMAC碰撞的常规密码学假设不等于永久UUID历史。

## 3. prepare/commit 授权边界

prepare在准确native pending已ACK、fresh完整fence和target结构/expiry合格后native计算commitment，保存仅当前pending一槽。重复same exacttarget可以幂等；新account/token/expiry/refreshToken存在性或值必须拒绝，不覆盖原授权。bridge只回public prepared context。

commit重新校验pending/ticket/fence、四域native admission、未过期target，按同canonical算法重算并constant-time比较32字节结果，然后与真实credentials/current一起durable提交；不能只比较hex字符串长度或相信JS的digest。commit/fail/begin换票精确回收旧授权，仍受资源引用保护的candidate不能跟着丢失。

## 4. Test-only reference与golden

- [Reference encoder与固定synthetic HMAC](../../packages/foundation-native-debug/test-tools/candidate-commitment-reference.mjs)
- [Fixture生成/核对工具](../../packages/foundation-native-debug/test-tools/generate-candidate-commitment-fixtures.mjs)
- [19组完整messageHex/HMAC及35组JSON反例](../../packages/foundation-native-debug/test-cases/candidate-commitment-v1.json)
- [独立帧reader与Node测试](../../packages/foundation-native-debug/candidate-commitment-reference.test.mjs)

固定公开synthetic key为32 bytes `00 01 … 1f`（完整hex在fixture）；仅用于对照，encoder没有传入生产key的参数。所有token均显式synthetic或边界重复字符。工具只位于test-tools/test-cases，使用Node crypto，不修改package SDK exports、不进入生产SDK src、不给RN bridge mint权限。不能把测试key导入真实安装或把reference函数作为生产授权provider。

reference输入仅exact `{identity,transitionTicket,credentials}`，是从原生已验证prepare请求中提取的canonical target；不是完整bridge请求。实际原生外层仍要exact校验protocol/operation/fence等全部字段，不能借“只编码三项”忽略非法外层字段。reference只验证编码域，不验证pending/ticket所有权、当前fence、四域admission或live expiry；golden中的expiry=0仅验证编码，不代表可认证。

```sh
node --test packages/foundation-native-debug/candidate-commitment-reference.test.mjs
node packages/foundation-native-debug/test-tools/generate-candidate-commitment-fixtures.mjs --check
```

只有评审确认需要变更golden时才用 `--write` 重新生成；不能通过自动更新golden掩盖两端字节不一致。reference首轮60/60通过；额外用Python严格UTF-8/struct大端/HMAC独立交叉核算19/19一致。golden/reference冻结记录见 [reference source manifest](../../packages/foundation-native-debug/test-cases/candidate-commitment-reference-source.json)，其中doc SHA是该次reference冻结时的历史快照，本文随后增加native进展不改变四个冻结reference/case源码输入。

## 5. 两端真实native crypto子原语

- Android [FoundationSessionCandidateCommitmentV3.kt](../../apps/mobile/android/app/src/main/java/com/boilerplate/FoundationSessionCandidateCommitmentV3.kt)：`canonicalBytes(target)`、`commitment(target, SecretKey)`、`constantTimeEqual32`、`matches`。直接把调用者的native SecretKey交给 `Mac(HmacSHA256)`，helper不读key.encoded、不构造SecretKeySpec、不创建Keystore别名。只返回private 32B HMAC，不增加hex持久化或JS入口。
- iOS [FoundationSessionCandidateCommitmentV3.h](../../apps/mobile/ios/Boilerplate/FoundationSessionCandidateCommitmentV3.h)：`FSCV3Canonical`、`FSCV3Commitment(target, nativeKeyData32)`、`FSCV3Equal32`、`FSCV3Matches`。实际CommonCrypto `CCHmac`；protected key材料仅native传入，不新建Keychain项、不序列化或导出JS。
- [actual native harness](../../packages/foundation-native-debug/candidate-commitment-native.test.mjs)：编译未改写的上述生产函数，逐项对照同19golden的messageBytes/messageHex/真实HMAC、拒绝35反例，逐个篡改全部32字节位置验证compare/matches，拒31/33长度、拒高精度native fractional数且不修改target。Android另对真实Android SDK编译，iOS另生成arm64 Simulator SDK对象。

```sh
FOUNDATION_NATIVE_CANDIDATE_TESTS=1 node --test packages/foundation-native-debug/candidate-commitment-native.test.mjs
```

首轮收口2/2通过，两端各19golden/35反例一致。Android主机用**公开synthetic SecretKeySpec**驱动真实JCE Mac，JVM provider内部可能读取其encoded；这不等于helper导出了key，也不证明AndroidKeyStore不可导出HMAC已验证。iOS主机用公开synthetic NSData驱动真实CommonCrypto，不证明Keychain生命周期。没有新key enrollment、Session事务、React bridge、fake capability或正式服务/设备操作。

固定有效长度32后，Android用JCA `MessageDigest.isEqual`；iOS固定32轮volatile XOR累积，无数据相关提前返回。测试覆盖每字节差异和长度，不以主机耗时冒充硬件时间侧信道测量。iOS对native高精度NSDecimalNumber用NSDecimalCompare准确拒绝小数，避免NSNumber compare先舍入double；这不是扩大JSON/ID/环境合同。

Foundation本身拒绝含孤立surrogate的整份JSON，因此iOS harness只对这两个反例机械构造原始UTF-16 NSString，并断言保留准确非法code unit，再直接调用生产helper验证拒绝；没有改写helper，也没有把输入改成空字段蒙混通过。首次harness解析问题及其修复不计作生产Session故障。

## 6. 实施前门槛

- [x] Root批准canonical version1及33882bytes完整计费上限；现ASCII ID/token bounds不变。
- [x] Node真实HMAC golden、独立frame reader、完整上限/+1和非法输入反例；无真实token/key。
- [ ] 原生独立key/purpose enrollment、key缺失/变更行为及OS保护实际实现。
- [x] A/I真实crypto helper以相同synthetic输入产生逐字节相同message/HMAC；两端SDK编译及native harness通过。
- [ ] 原生真实prepare/commit mint/compare在OS锁与durable事务内，wrongtarget零授权替换、reply丢失幂等。
- [ ] policy格式验证、原生crypto/FS测试、SDK编译、真实安装迁移各自报告，不互相替代。
