# iOS Inbox S3a：prepared 编码与认证原语私有候选

Root更新（2026-10-20）：本片九项作者已选择性合入，source/host、实际双架构SDK库及统一CI r32通过，见[当前验收范围](c05-ios-inbox-s3a-root-validation.md)。以下“Root未修改/SDK未执行”等描述保留原私有候选交付截点；不代表当前整合状态。Main PBX/整包与真实运行仍待。

沿用 Android 阶段命名：**S3a是PreparedCodec/PreparedCrypto与封闭类型边界**，ordinary head writer/loader留后继S3b。Root CI31的1063输入/sourceDigest `6afc19b6a0b11a66dfddca96ad0789b189a2249c9b97f606a1e659ed1d851dec` 全部逐SHA一致后复制到私有candidate。Root源码、既有22个iOS原生输入、S1 Swift、S2a/S2b/HeadBootstrap/Files/PBX、独立探针39源码及runtime controller均不改。

## 九个新增作者

before在Root均absent：

1. `apps/mobile/ios/Boilerplate/FoundationDeepLinkInboxPreparedCodecV1.h`
2. `apps/mobile/ios/Boilerplate/FoundationDeepLinkInboxPreparedCodecV1.mm`
3. `apps/mobile/ios/Boilerplate/FoundationDeepLinkInboxPreparedCryptoV1.h`
4. `apps/mobile/ios/Boilerplate/FoundationDeepLinkInboxPreparedCryptoV1.mm`
5. `packages/foundation-native-debug/ios-deep-link-inbox-prepared.test.mjs`
6. `packages/foundation-native-debug/test-tools/DeepLinkInboxPreparedIOSRunner.mm`
7. `packages/foundation-native-debug/test-tools/c05-ios-inbox-prepared-reference.mjs`
8. `packages/foundation-native-debug/test-tools/c05-ios-inbox-prepared-v1.json`
9. 本文档。

只接受显式已有32B native key作为原语参数，不证明Keychain来源；不发现/新建/删除/导出OS key，无通用MAC/secret getter/caller nonce/AAD/path。S2 AUTH仍只用于bootstrap-possession，本片不使用它。S2初始化/genesis与普通完整successor是不同契约，不拿本片结果喂旧initializer伪造初始盘面。

## FDPT / FDIP 协议

外层FDIP format1/role1，固定10B header（magic4/format1/role1/U32BE sealedLength4），后续nonce12/ciphertext/tag16。长度准确、无尾随/扩展。明文最大1049076B，外层1049114B。

固定AAD：ASCII `foundation-deeplink-inbox-prepare-aead-v1` + NUL + **准确header10B**，再依次U32BE长度+ASCII native expected appId、installation、`ios`、`native-deep-link-inbox-prepare-v1`。不从cipher选择scope，不接caller覆盖；旧active prefix/purpose及active/prepared角色互换拒绝。

FDPT body同Android次序，**platform discriminant2=ios，Android1拒绝**。令A=app ASCII长度，B/C=准确before/candidate FDIB长度：

| 字段 | offset | bytes |
|---|---:|---:|
| FDPT / format1 | 0 | 5 |
| app长度U16BE / appASCII | 5 / 7 | 2 / A(1..256) |
| installation lowerUUID | 7+A | 36 |
| platform2 | 43+A | 1 |
| transaction lowerUUID | 44+A | 36 |
| before.version / beforeFrame SHA256 | 80+A / 88+A | 8 / 32 |
| after.version / candidateFrame SHA256 | 120+A / 128+A | 8 / 32 |
| before长度U32BE / 准确before | 160+A / 164+A | 4 / B |
| candidate长度U32BE / 准确candidate | 164+A+B / 168+A+B | 4 / C |

version逐byte U64BE读取，无Double/有符号截断，限1..9007199254740991，before<MAX、after严格before+1。每份active完整固定shape预检后核准确SHA256。各FDIB最大524326B，body=168+A+B+C；39B最小active只是结构界限，不宣称合法账本。

iOS旧codec episode无Android taskId，独立reference按现有iOSgrammar生成。最大真实before/candidate canonical各524288B，32条合法pending及配对episode，通过合法URL path尾部调到精确容量，实际旧完整codec/AEAD/successor均执行。没有给opaque body补零冒充合法状态。+1另构造真实字段/URL上限内的524289B账本，对应body1049077B/outer1049115B，因容量拒绝。

## native API、错误与非授权边界

`FDIPC3::Encode(scope,tx,bv,av,before,candidate)` / `Decode(body,expectedScope)` 只返回结构事实。Structure私有构造、禁止copy、输入/输出防变复制，description固定 `PreparedStructure(private-not-authenticated)`；encode计算hash，不接caller hash。

`FDIPE3::SealPrepared(before,candidate,expectedScope,tx,existing32ByteKey)` 先冻结scope/tx与**两份完整active shape**，才读取key。逐个真实旧S1 OpenActive解密/完整canonical验证，调用既有FDIC1::ValidateSuccessor；版本从认证账本导出，才构造FDPT并执行prepared AEAD。准确原active不重seal，不返回current/durable授权。

`OpenPrepared(raw,expectedScope,existing32ByteKey)` 的outer cap/shape/scope先于key与AEAD。真实AEAD后解析FDPT/核双hash；逐个旧S1 AES/canonical、完整successor，核声明version等于真正认证账本version。不能依赖“过去writer验证过”。

PreparedCandidate仅OpenPrepared能构造，copy/赋值删除；frames/canonical/ledger/scope/tx/version/hash均封闭快照，description固定 `PreparedCandidate(private-not-current)`。不是Keychain proof、current/Stable/Received/Grant。

FDIPC3::Error为固定typed boundary：InvalidRequest/Authentication/Capacity，what仅E_INVALID_REQUEST/E_INBOX_AUTHENTICATION/E_INBOX_CAPACITY。旧ObjC异常映射，不回显cause/path/URL/key/tag/ciphertext。

调用**未改真实Swift CryptoKit TU**的既有私有Objective-C AES-GCM ABI。新prepared TU供应固定AAD，没有新增泛化AEAD/MAC接口。CryptoKit seal省略nonce参数，取新随机nonce。mutable临时key/body finally尽力清零，不宣称Foundation/CryptoKit/immutable快照副本全部擦除。

生产没有新增host seam/port，因此没有Synthetic factory或测试后门；未来若需seam必须显式编译guard。wrapper只有 `FOUNDATION_IOS_INBOX_PREPARED_TESTS=1` 明确opt-in才编译/执行，默认4skip。host deterministic nonce只在独立公开synthetic Node夹具，生产没有caller nonce。显式NSData32不是OS非导出句柄。既有Security/Files默认调用与guard原字节不变；本原语不调用Security/Files。

## 实际host验证

- [x] 最终4/4 Node opt-in，完整3个ObjC++ TU（旧S1+新codec+新crypto）及未改Swift TU的macOS host编译、链接和运行；另编译真实Swift生成ObjC header contract。
- [x] 1684个唯一native检查：7合法向量、42实际AEAD认证后非法向量、outer每byte篡改、body每长度截断、safe整数/声明版本整体平移、双hash/角色/错误key、完整successor反例、max/+1、defensive copy、结构不等于认证、pre-key sentinel零触碰。
- [x] 独立Node不导入被测native/prepared实现；准确golden重建，真实解密7个native随机prepared输出（含1049114B最大），核双frames/canonical/body/tx/version。64个native nonce样本无重复，只称样本事实。
- [x] 七个实际编译负控：Structure/Candidate私有构造、deleted copy、caller nonce、通用MAC/keylookup/Synthetic factory均拒绝。
- [x] 默认无测试宏同一host生产closure真实CryptoKit链接，nm无Synthetic/TestAccess/SecItem/SecRandom/Bootstrap/head/Files调用；这不是iOS SDK产物。
- [x] 旧S1仅host两组通过：392 native、12 native随机active由Node独立打开、54 reference AEAD向量；未运行其iOS SDK子项。
- [x] discovery唯一发现新wrapper，默认4skip不计通过；Root及candidate旧1063逐SHA不变。
- [ ] iOS SDK/Main PBX Sources、模拟器/沙箱/真实Keychain未执行或授权，不能套用macOS host成绩。

原失败保留：attempt1为新host runner ObjC getter语法、负控诊断匹配过窄与nm -g漏Swift内部类符号；attempt2为Android夹具episode taskId不符iOSgrammar。只修测试，未放宽旧codec。attempt3完整通过；final移除wrapper未用import并固定精确1684，再按最终字节复跑。文档目录不在CI源码snapshot，第一次写入路径不存在仅host shell错误，创建私有docs/tasks后补写；无Root/设备影响。

## 尚未开发

S3b：默认Keychain真正existing ordinary AES授权边界、ordinary loader、protected head writer/精确delta/GC、同lease协调及未知分类。S2 HeadBootstrap只seed初始head，不能替代普通writer。

S3c：prepared/WAL写入与sync/rename、protected head推进、active发布、exact predecessor GC、最后clear WAL、崩溃恢复。当前prepared未落盘、无durable/commit语义。

S4：Store/Ingress/OS入口、唯一Session owner与Host组合、claim/exec/handoff/ACK、capability/ready。本片不接以上入口；一个认证PreparedCandidate不能推导它们已实现。
