# B15b 完整 Session v3 私有 codec

状态：新双端纯 codec 已实现，最终同源原生 harness 已通过并冻结。**没有接现 Session/Bridge/FSP、迁移发布、密钥生命周期或 capability。** 旧 v2 validator、A1/I1、prepared commit 与正式盘面保持原样。本片根据 Root 对 API/歧义的逐项批准实施，不修改冻结 core wire。

冻结记录：[source manifest](../../packages/foundation-native-debug/test-cases/session-payload-native-source.json)。

## API 与实际范围

- Android `FoundationSessionPayloadCodecV3.kt`：`validate(JSONObject, appId, installation): Sizes`，`encode(...): ByteArray`，`decode(ByteArray, appId, installation): JSONObject`。
- iOS `FoundationSessionPayloadCodecV3.h`：`FSC3Validate(value, appId, installation): NSDictionary`（sizes），`FSC3Encode(...): NSData`，`FSC3Decode(bytes, appId, installation): NSDictionary`。
- trusted appId/installation 必须由未来 native adapter 提供；本纯函数不自行读取二进制、Boot、Session、Keychain 或文件，也不信任 JS 配置作为安装权威。
- 仅两类内部错误：`E_INVALID_REQUEST`、`E_IDENTITY_METADATA_CAPACITY`。没有新 bridge 错误/字段/默认值。A1/I1 的可确认容量错误保持 capacity，其余 association 拒绝统一 invalid。
- 所有输入保持不变；encode 返回独立字节，decode 返回新构造的对象。调用方以后修改对象不等于仍已验证，写盘必须重新 encode。

完整覆盖冻结 `AndroidSessionPayloadV3/IOSSessionPayloadV3` 的 exact base、public、credentials、transition/refresh、lifecycle、MigrationTransaction、Debug/Network head（live/legacy/payload/references）、平台固定 legacy asset sourceFloors、v2/v3 receipt union。iOS pending 和独立 refresh 保留真实平台字段；retained 旧 owner 可加载，不授 fresh realm authority。

`lifecycle.migration` 非 null 时完整解码准确字段、domain/digest 集、completed 在 source+target 都存在、asset reference 与 Network head 一致；随后仅对已验证的副本将 migration 投影为 null，复用冻结 A1/I1 的 retained association。原对象/字节不修改、预算按原对象计算，不把 policy 的 migration unsupported 当完整 codec。

当前 candidateAuthorization 只验证 native-private 64lowerhex 格式和关联；不计算 HMAC。v3 receipt requestCommitment 同样只验证已批格式，不证明 key 或 request commitment 真实性。receipt 是历史结果，不是 current authority；任意 UUID 缺缓存不表示未提交。

## 关联与兼容边界

- head 保留固定最多三个历史环境槽；所有环境 E≤安装当前 generation，R≤producerClosedThrough 且 R<当前 generation，资源 generation≤当前 generation。当前 enrollment 对应当前 head 槽；这不开放环境切换。
- Debug namespace/owner 仅未 completed rows 唯一；stage/journal 沿旧全域所有权约束，repair 精确引用本 session 已登记 stage、派生 namespace/target/quarantine。
- namespace、stage、journal、quarantine 延续 ≤256；旧合法 `installed/<namespace>/<digest64>` target 最多331，不能因通用256限制误拒可保留历史。禁止绝对路径、空段、./../反斜线、控制字符及 `%` 编码逃逸；不猜新路径根。
- escrow 必须存在 exact sourceIdentity 与 debugSessionId/moduleId/namespace 的 live 或 legacy source row/session；不采纳孤儿 mapping。
- handoff 使用准确 SHA256(link)、strict Unicode、既有 prefix 与长度；Cc/Cf 控制/格式字符拒绝，存量 expiry 必须>0，但不按当前时钟拒已过期记录。credential stored expiry=0 仍按已批 UInt 保留，两者不混淆。
- ensure ready receipt 四 enrollment coverageId 唯一、环境与 reply state 同、start≤reply generation；ACK 历史 receipt confirmations 四域准确且 coverageId 唯一，不绑定当前 head。
- 当前 lifecycle cleanupConfirmation 的 coverageId 必须同域匹配 lifecycle enrollment；Debug/Network proof headRevision≤当前 embedded head.revision。Image/Storage 实际头不在 Session payload，实物关联由后续 provider 在其锁内负责。
- 当前 account 与其他 head 同 generation account、ready account 与 eligible escrow account 的进一步 producer 关联由 Root 明确保留后续接线验收。本纯 retained codec 不擅自删除或拒绝合法 legacy 历史，也不把保留记录当授权。

## 严格解码与实际预算

decode 在任何平台宽松 JSON parser 之前使用真实严格 parser：UTF-8、BOM、尾随数据、重复解码键（含转义别名）、非法 escape、孤立 surrogate、深度、JSON 数值语法与精确十进制整数/安全范围均检查。高精度原生 BigDecimal/NSDecimalNumber 另做精确整数校验，不先 double 取整。普通 JSON 解析丢失精度不能由后置 validator 补救。

预算按各端实际 encoder 的 UTF-8 产物：base96、lifecycle64、Debug384、Network128、receipts192KiB，whole880KiB；v2+v3 回执 count 合计≤256。base 去除 lifecycle/debugHead/networkHead/receipts/lifecycleReceipts（iOS 再去 order），receipts 计费对象统一 `{receipts,lifecycleReceipts}`，iOS 加 order。分区不互借。容量预检在 retained association 和任何未来副作用之前；没有资源 provider 可由本片调用。

**未来 writer 必须直接 seal/crypt encode 返回字节。** iOS 本 codec 使用 SortedKeys|WithoutEscapingSlashes，旧 FSJSON 仅 SortedKeys；不能 validate 后又用旧 FSJSON 重编码另一份候选。Android 同理不能换 encoder。两端等语义 JSON 的字节数不必相同；各自准确计费，prepared 恢复保留原 cipher，不重编码/重加密来猜“等价”。普通 WAL/密文与 composite 预算仍是后续真实 adapter 的独立预检。

在全部字段/ID/token 条数约束下，base96/lifecycle64/whole880KiB 上限未必存在合法可构造的 exact 满额对象；测试不造未知 padding 字段充数。可达 Debug/Network/receipts 分别用实际 native 编码断言精确上限与+1；其余限额仍强制检查，不以不可达假设取消。

## 验证与局限

命令：

```sh
FOUNDATION_NATIVE_PAYLOAD_TESTS=1 node --test packages/foundation-native-debug/session-payload-native.test.mjs
```

harness 编译未改写的新生产文件，Kotlin 真实调用 org.json/native classes，Objective-C++ 真实 Foundation；另外编译 Android SDK 与 arm64 iOS Simulator SDK 对象。Android 主机 org.json 版本和真 ART 的 JSON encoder 可能有差异，因此预算测试只能证明各自实际运行的 encoder，正式 Android adapter 仍需端上验收，不能把 SDK 编译当 ART 运行。

Root-owned 共享 fixture 最终98（22接受/76拒绝），覆盖 retained/public/credentials/pending/refresh/candidate/完整资源与 sourceFloors、迁移、所有 receipt union 及正反例。本 agent 只读消费并将 fixture/generator SHA 列入冻结输入，不改其生成产物。

另有19 raw decode 正反例、18独立结构/预算/Unicode/迁移目标容量例，两端各135条输入；每个对象前后真实序列化比对输入不变，接受对象 encode→strict decode→encode 字节一致。额外直接检查两种 native 高精度小数拒绝，以及两端实际 Character/NSCharacterSet 的9个 Cc/Cf/正常 Unicode 分类点。

重点包括 Debug393216、Network131072、receipts196608 实际字节 exact/+1；最大16384字符的引号/反斜线 token；combined receipt count、candidate count 的 capacity 分类；C1 U+0085、Cf U+200B 即使 SHA 正确也拒绝，中文与补充平面 Unicode URL 保留；长旧 repair target 合法；迁移候选超限保持输入不变并拒绝。这里没有给 codec 任何 filesystem/provider 句柄，**不是实际迁移源文件/Keychain/floor 零写事务测试**；真正保留旧盘面与各 WAL cut 留给下一片 adapter。

- [x] 双端完整纯 codec/API、strict decode、预算与 retained association。
- [x] shared 正反例、独立边界/数值/Unicode/分类及 SDK 编译。
- [ ] 真 Session v2/v3 load/save/floor/FSP adapter 消费本 codec；普通与 composite 持久化故障验收。
- [ ] key enrollment、prepare/commit HMAC mint/compare、四域 producer/confirmation 与正式 Host。
- [ ] 新能力发布与设备覆盖安装验收。
