# C05 Android ingress-only ledger v1：纯 codec / reducer

状态：2026-10-16，Root 已批准本分片范围与下述 ingress-only schema。仅新增两个完整 Kotlin TU 和测试；尚未注册 native provider、接 OS callback/React/Session/Host，未实现存储、密钥、MAC、受保护 floor、WAL 或执行授权。本文的格式有效不等于 received 已耐久、native epoch 已认证、Session ready 或可执行 Debug 模块。

源码：[FoundationDeepLinkInboxCodecV1.kt](../../apps/mobile/android/app/src/main/java/com/boilerplate/FoundationDeepLinkInboxCodecV1.kt)、[FoundationDeepLinkIngressReducerV1.kt](../../apps/mobile/android/app/src/main/java/com/boilerplate/FoundationDeepLinkIngressReducerV1.kt)。不修改现有 Session2/Session3 exact codec，也不向它们添加本格式字段。完整后续 wire 仍见 [原 C05 合同](native-deep-link-inbox.md)；本格式没有 claim/consume/dispatch/execution/handoff/ACK 的持久事实，后续 authority/projection 必须单独版本化审批。

## Exact 格式

以下每个对象都拒未知或缺失字段；null 只在明确允许的位置合法。不补默认值、不修改输入、不读取时钟或文件。数组/对象的 JSON shape 不接受任意映射替代。

```ts
// 描述 native-private 持久格式，非 TypeScript SDK/React 新接口。
type SafeUInt = number; // 精确整数 0..9007199254740991；非 bool、非 fraction
// 文本固定 ASCII 合同，不在本片扩账户范围。
type Id = string; // [A-Za-z0-9][A-Za-z0-9:._-]{0,255}
type AppId = string; // [A-Za-z0-9][A-Za-z0-9._-]{0,255}
type LowerUUID = string; // [a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}
type Identity = {
  installation: Id;
  appId: AppId;
  environment: "development" | "staging" | "production";
  accountId: Id | null;
  generation: SafeUInt;
};
type CaptureSource =
  | { kind: "fresh-unbound" }
  | { kind: "identity"; identity: Identity }
  | {
      kind: "restore-pending";
      sourceIdentity: Identity;
      ticket: Id;
      targetGeneration: SafeUInt;
      ownerBootId: Id;
      ownerRealmId: Id;
    };
type IngressState =
  | { kind: "pending" }
  | { kind: "retired" | "expired" | "rejected"; at: SafeUInt };
type RecordV1 = {
  deliveryToken: LowerUUID;
  ingressSeq: SafeUInt;
  receivedAt: SafeUInt;
  expiresAt: SafeUInt;
  captureBootId: Id;
  source: CaptureSource;
  episodeId: LowerUUID;
  link: string; // 私有原文，严格 URL + UTF8 bytes 校验
  state: IngressState;
};
type EpisodeV1 = {
  episodeId: LowerUUID;
  taskId: SafeUInt; // 本片仅 Android Activity taskId，另限 <=2147483647
  deliveryToken: LowerUUID;
  ingressSeq: SafeUInt;
  expiresAt: SafeUInt;
};
type LedgerV1 = {
  formatVersion: 1;
  purpose: "native-deep-link-ingress-v1";
  platform: "android"; // 本片只实现Android，未知/iOS均拒绝
  appId: AppId;
  inboxInstallation: LowerUUID;
  version: SafeUInt;
  nextIngressSeq: SafeUInt;
  timeFloor: SafeUInt;
  records: RecordV1[];
  episodes: EpisodeV1[];
};
```

`Scope(appId,inboxInstallation,platform)` 是 caller 提供的 native 固定上下文，不能由 ledger 自选；codec 校验 ledger 与它精确相同。测试 scope 为 synthetic，当前没有真实 Context adapter。`source.identity.appId` 与 ledger appId 精确相同；其 installation 是 Session 的身份引用，不能默认等于独立 inboxInstallation，也不在此片证明其真实存在。anonymous accountId=null、generation=0 可保留结构，不能当作 fresh/ready 证明。

`restore-pending.targetGeneration = sourceIdentity.generation+1`，先要求 source generation<MAX，ownerBootId=captureBootId。ticket/realm/source 是结构化引用，不证明真实 pending 或首次 restore；将来由唯一 Session owner 在 Boot→Session→Inbox 锁链下填入。不得把 transitioning 临时 null 账号伪装成 source identity。

所有 version/seq/time/task/gen 都精确 UInt；version、nextIngressSeq、记录 ingressSeq≥1，其他下界为0。records 按 ingressSeq 严格递增，且每个 seq<nextIngressSeq。deliveryToken/ingressSeq/episodeId 均唯一。records 与 episodes 双向一一对应；episode 的 token/seq/expiry 与该 record 精确一致，不允许悬空 episode、少一份映射、重复 episode 或不同 task 的重绑。taskId 允许多个不同投递 episode 引用同一 Android task，因为新的 onNewIntent 可以来自同一 task。

**Root 已批准最小平台分支**：Ledger 与 expected Scope 必需platform并精确匹配；本Android codec只accept android。Episode exact由顶层platform决定：android保留实际Activity taskId；未来iOS字段集合不包含taskId，其余episode字段相同。不能伪造“OS taskId=0”、从URL猜任务或默默解释成另一类序列。本片不实现iOS decoder；未知platform拒绝，未来AAD也必须绑定platform，本文不宣称cross-platform provider已完成。

## 时间、容量和编码

- link UTF8≤16384 bytes，pending≤32，全部 records≤128（episodes相同条数），ledger 编码明文≤524288 bytes。
- expiresAt>receivedAt，expiresAt−receivedAt≤900000ms；receivedAt≤timeFloor。TTL 只验证盘面值，不替 caller 读取实际时钟。
- terminal.at∈[receivedAt,timeFloor]；expired.at 额外≥expiresAt。pending 没有 at。允许保留已到期但尚未被 writer terminalize 的 pending，仍占 pending 配额，codec 不在读时自动过期/GC。
- 32×16KiB 链接加 metadata 可能先触发 byte cap；条数上限不是容纳能力保证。512KiB 针对准确编码 bytes，非字符数、估算或 JSON 对象计数。
- `decode` 先 raw≤512KiB、strict UTF8，再本片自有 exact parser。拒 duplicate decoded keys（含 escaped-key alias）、trailing JSON、comments、非法数字语法、invalid surrogate/UTF8；数值token/原生Number文本长度均≤1024，JSON递归解析深度≤24；先BigDecimal保留token精度，再校验range/integrality，避免JSONObject先舍入。
- 1.000000000000000000000 是整数语义，可规范化为1；1.000000000000000000001拒绝。BigDecimal词法域也保留：`0e±2147483647`可表示0，`0e±2147483648`拒绝；不能在检查指数前以zero快捷分支放行。所有计算先校验有界值及加法上界，不将 bool/NaN/Infinity/超大整数当合法数。
- `encode` 使用本 purpose 独立 canonical：递归 key 排序（本 schema key 均固定ASCII）、无空白、`/`不转义、普通 Unicode 原样 strictUTF8；`"`/反斜线转义；所有U+0000..001F统一小写六字符 `\u00xx`（含换行/tab），不用短转义；数字十进制整数。不会调用旧 JSONObject.toString/NSJSONSerialization 冒充同样 canonical bytes。
- raw 输入中允许 JSON 必要 whitespace/合法数字写法，但 raw与canonical都受512KiB上限。未知 key 不因其排序或编码合法而获准。

## 候选继任检查与 GC

`validateSuccessor(before,after,scope)` 先分别完整验证两份候选，再要求：

1. `after.version=before.version+1`；before.version=MAX 时不可再写。
2. timeFloor 与 nextIngressSeq 不回退；新增记录数正好等于 nextSeq 增量，按旧 nextSeq 连续递增，新增 receivedAt≥旧 timeFloor，新增状态只能 pending。
3. 留存旧记录的 token/seq/receivedAt/expiry/boot/source/episode/link 全部不变。旧 episode 的 task/token/seq/expiry 也不可重绑。pending 可以变 terminal；既有 terminal 的 kind/at 都不改，不能复活。
4. GC 只删除 **旧 terminal 且 expiry≤新 timeFloor** 的记录；对应 episode 同时删除。pending 即使已到期，也要先有独立 terminalize 候选提交，不能同一继任直接消失。未过有效期的 terminal 不可为腾容量删除。
5. 新记录不得复用仍在 before 中的 episode。version/nextSeq/timeFloor 保留水位，不因清空数组归零。

这是候选关系验证，不是 OS floor 回滚检测、事务提交、永久UUID去重或历史 owner 证明。过期 GC 后 codec 不保留无限 UUID 集合；未来 adapter 必须用已认证 envelope expiry/time floor 拒绝旧 handle，新 OS callback 是新 token。unknown/pruned 不证明从未消费，更不生成 grant。

## Pure reducer 输入与输出

`decide(ledger,scope,evidence,now)` 不写 ledger、不生成 token/episode、不进行 MAC、不设置 received 已完成；now 是合成/未来 native caller 输入，校验 safe UInt 并拒 now<timeFloor。它没有 JS binding/“来自OS=true”布尔接口。

封闭 native evidence variants：

| Variant                                                                           | 未来真实 adapter 前置（本片测试均 synthetic）                                  | 决策                                                                          |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| NewIntent                                                                         | 一个真实新的 OS callback；外部extras已排除；捕获当前native epoch               | 同URI/同task仍可 CreateInstruction，episode必须新；不是receipt                |
| NewColdIntent                                                                     | 真实新cold callback且已有native判定非history/非丢saved-state恢复               | 若ledger已有同task episode则ambiguous；未发现旧记录本身不证明全局fresh        |
| Recreated(AdapterAuthenticatedEnvelope)                                           | 未来adapter已认证 envelope，native Context scope/安装/私有episode/实际task匹配 | exact仍pending且未过期只RestoreReference，不新seq/token、不暴露URL、不consume |
| HistoryWithoutEnvelope / ExistingEpisodeWithoutEnvelope / UnauthenticatedEnvelope | 已知无法证明本次是否新投递                                                     | Blocked(AMBIGUOUS_RECREATION)，绝不按URI/hash/时间窗猜重放                    |

`AdapterAuthenticatedEnvelope.fromNativeAdapter(...)` 仅验证字段结构并封装不可变 native 类型；名字描述将来的调用前置，**不是本片已认证MAC**。没有读取 raw MAC/secret 的接口，没有“verify返回true”的实现，测试构造对象不计认证通过。其 exact native字段为 appId/inboxInstallation/platform/deliveryToken/ingressSeq/episodeId/taskId/receivedAt/expiresAt；重建必须逐项匹配 ledger，未知token不能现场创建。

输出只含 `CreateInstruction / RestoreReference / Blocked(code)`。CreateInstruction 带 expectedVersion/nextSeq/time/epoch/source 的建议，私有 link/source accessor 只供未来原生持久层，toString不泄露；原 source 输入与返回 source 副本均隔离。它不预留容量：真实 token 尚未生成、准确追加候选bytes/WAL/物理磁盘预算仍必须在将来锁内提交前检查。quota已满或counter/expiry加法耗尽立即blocked，绝不是执行grant或ready。RestoreReference也不能用于后续claim而跳过Session adoption。

## URL 范围与明确收紧

依据当前 `foundation-debug/src/index.ts::parseDebugLink`：scheme=foundation-debug、host=session、path空或`/`，query解码后恰一个 `url`，target仅http/https、无userinfo/fragment；scheme大小写合法、outer host必须字面小写session（custom scheme的JS hostname不做HTTP式lowercase），原生保留当前已允许的合法显式port和一次编码query-key。目标endpoint可信origin/TLS/签名/Session验证仍由后续实际Debug流程承担，本codec不增加网络权限。

新native部分采用 strictURI/percent/UTF8、拒Cc/Cf。它是现JS URL宽容解析的**保守子集**，不会修改现validator。以下现JS能修复/忽略但本片明确拒绝；独立Node测试实际执行原validator确认前四项：

| 输入差异                                               | 本片处理                                               |
| ------------------------------------------------------ | ------------------------------------------------------ |
| target=`https:example.com`                             | 拒绝缺完整authority的repair型URI                       |
| outer结尾空`#`                                         | 拒绝任何fragment（JS hash为空时会接受）                |
| outer `foundation-debug://@session?...`                | 拒绝即使空userinfo                                     |
| 结尾空`&`或多余空query段                               | 拒绝额外query段                                        |
| Unicode host/短IPv4如`127.1`                           | 拒绝需要IDNA/IPv4修复的host；正常DNS/完整IPv4/IPv6接受 |
| malformed百分号/非法UTF8百分号、反斜线/裸空格修复型URL | 严格解析拒绝，不替换/修复                              |
| URL原文或第一次解码target中U+0085、U+200B等Cc/Cf       | 拒绝；正常非ASCII URL仍保留                            |

Root review后新增本purpose显式target host profile，不能只凭JDK URI的host非空就称为JS子集：

- IPv6必须是URI已验证的标准bracket IPv6，拒host中任何zone或`%`，包含`[fe80::1%en0]`与`[fe80::1%25en0]`；如果含embedded IPv4，尾部也须canonical四段0..255、无多余前导0。JDK允许的`[::ffff:192.168.001.1]`旧JS拒绝，本片也拒；不做DNS解析。
- IPv4仅4段十进制0..255，除了单独0不许前导0；短地址`127.1`、`09`、hex `0x7f000001`都拒绝，即使JS会规范化其中一部分。
- DNS在JDK合法ASCII host基础，任意label以`xn--`开头（大小写不敏感）均明确unsupported/invalid，暂不新加IDNA库；即使合法`xn--caf-dma.com`也保守拒绝，不声称支持全部国际域名入口。去一个合法末尾点后，末label不得全数字或以`0x`开头（大小写不敏感）。`example.123`、`example.0xabc`等拒绝；localhost、普通DNS/合法尾点、标准IPv6及正常Unicode path保留。
- outer host须字面小写session；旧JS实际拒大写SESSION，而大写scheme+小写session接受，inner HTTP hostname大小写仍合法。
- 真实旧JS对照额外检查两种scoped IPv6、09、numeric/hex末label拒绝，以及hex/短IPv4规范为127.0.0.1；本native profile拒绝这些repair型输入，不扩大旧validator权限。

这不承诺覆盖WHATWG URL的全部兼容写法；后续原生入口必须用同规则并明确向用户报告unsupported/invalid，不静默改写成另一URL。URL query可能私密，错误仅固定 `E_INVALID_REQUEST/E_CAPACITY`，不携link/cause/payload。codec canonical明文与测试fixture也不应写进公共诊断；本片输出仅合成case名称/计数。

## 本片验证边界与后续

测试命令：

```sh
FOUNDATION_ANDROID_DEEP_LINK_INGRESS_TESTS=1 /Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node --test packages/foundation-native-debug/android-deep-link-ingress-codec.test.mjs
```

测试编译并运行**完整两个实际新production TU**和独立Kotlin runner，JVM使用`org.json:json:20180813`主机实现；另完整两TU针对实际Android SDK `android.jar` 编译。主机UTF8/Character/URI与JSONObject不冒充ART系统运行。scope/nativecallback/envelope全部synthetic；不创建AndroidKeyStore、目录、App、服务或设备。

r1历史：Node3/3、232个Kotlin断言通过，但Root随后实际发现scoped IPv6与numeric-host的非子集输入；r1源/日志归档保留，不作为最终URL profile验收。r2早期profile又独立复现无效punycode/IPv6内嵌IPv4前导零的3项非子集反例，准确source与实际对照在`artifacts/p1-c05-native-ingress-url-audit-r2`保留；随后Root批准拒绝所有A-label及非canonical内嵌IPv4。最终统计见新r2 manifest。主机使用org.json:json:20180813；作者阶段两次runner编译失败日志保留，不计通过。

r2最终作者同源全开：Node6/6、0skip；完整两新production Kotlin TUs在主机执行360个命名合同断言（270本片用例+7Android canonical bytes/SHA+7iOS互拒+59共同URL+17共同numeric），完整两TU针对Android SDK36编译，另17次实际旧JSvalidator观察。共同fixture由Root合入，只读路径`packages/foundation-native-debug/test-tools/c05-ingress-golden-v1-r2.json`，SHA`13d07eaa82fec87c8db2fef0a3dde10dddfe6cdbeea3e8ec301d3f7edfa08228`；只证明对应纯函数/字节合同，不是Session或OS授权。

freeze manifest记录准确case统计、两TU/runner/test/doc与只读参考输入SHA、正确启用命令及所有执行日志。源码冻结后Root独立复跑；实际Android Activity/ART/OScallback与MAC、floor、WAL、Bootstrap/Store/Files/Session/Debug/Host集成均继续未实施。本片不启用schema3业务能力、不代替唯一HostSession、不新增另一个owner。
