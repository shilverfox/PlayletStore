# C05 iOS ingress-only codec / reducer：接口审查与实施合同

状态：2026-10-16，只读审查完成，**iOS 新实现待 Root 批准**。本片只新增本文，未修改 AppDelegate、Boot、Session、Debug、Host、现有 parser、React bridge、工程配置或设备。实际执行的探针仅为 macOS Foundation/JDK17 纯解析，不是 iOS callback、持久化、认证、真机或 App 运行验收。

本片建议与 Android 同步实施两个独立、完整的 native-private codec/reducer 文件和实际源码 harness；不创建 Store/Files/密钥、不调用 attach/初始化、不生成 deliveryToken、不授执行权，不注册 provider/capability。持久化、Session first-restore authority 和实际 OS adapter 另片。

## 共同协议以一份 schema 为准

唯一 private 格式见 [c05-native-ingress-ledger-v1-schema.md](c05-native-ingress-ledger-v1-schema.md)，完整后续 public wire 仍见 [native-deep-link-inbox.md](native-deep-link-inbox.md)。Android owner 正在按 Root 裁定更新 WIP，freeze 后再绑定最终 SHA；本文不把先前无 platform 的 WIP 当最终格式，也不复制一套不同 wire。

Root 已批准的当前平台规则：

| 层 | 两端统一要求 | iOS 特有约束 |
| --- | --- | --- |
| Scope / Ledger | 必需 `platform`，和 expected native Scope 精确绑定；unknown/missing/null/另一平台均拒绝 | 固定 `ios`；不接受 `android` 或由 ledger 自选平台 |
| Ledger exact | `formatVersion,purpose,platform,appId,inboxInstallation,version,nextIngressSeq,timeFloor,records,episodes` | purpose=`native-deep-link-ingress-v1`，format=1，与 Android 相同 |
| Record exact | `deliveryToken,ingressSeq,receivedAt,expiresAt,captureBootId,source,episodeId,link,state` | 同 Android，不加 `taskId` 或授权字段 |
| Episode | 按顶层 platform 区分 exact shape；record↔episode 双向一对一 | exact `episodeId,deliveryToken,ingressSeq,expiresAt`，**拒 taskId**，不填0，不发明 OS 任务 ID；Android 保留真实 Int32 taskId |
| Adapter envelope 私有类型 | platform/app/install/token/seq/episode/received/expiry 精确关联，不是新 public wire | 固定 ios、无 taskId；类型结构有效不等于 MAC 已验证 |

未来 Scenes 另版本；不能把 Scene session、process ID、window ID 或 URL digest 偷换成 v1 taskId。两个平台的 appId 实际值可以不同，但 grammar 和 expected-scope 校验一致。

其余字段完全沿共同 schema：ID ASCII、inboxInstallation/token/episode lower UUID，identity appId 与 scope 相同，Session installation 与 inbox installation 不默认为同一值。`source` 仅 fresh-unbound / identity / restore-pending 三支；后者 ownerBoot=captureBoot、target=source generation+1，先检查 MAX 溢出。source 的结构合法不证明真实 Session/首次 restore。

## 旧 iOS 能复用什么，不能复用什么

| 当前代码 | 已核行为 | 本片复用边界 |
| --- | --- | --- |
| `AppDelegade.swift` | openURL 经过 Boot/internal-host guard 后交 RCTLinkingManager；launchOptions 存下供 RN 启动及 recovery retry | 只作为后续入口位置；launchOptions/super成功/RN重启不证明新 OS callback。当前不改入口 |
| `FoundationBootLedger.withSessionGate` | Boot OS 锁覆盖 Session transaction | 将来持久 adapter 必需的锁前置之一；纯 codec/reducer不取锁、不调用 begin/snapshot伪造 epoch |
| `FoundationSession.mm::FSRoot/FSLoad/attach` | 根创建/加载/恢复；attach可初始化或切realm；inspect读取已有 operation receipt | 都不是 existing-only epoch peek，不能从 OS URL 回调调用第二次 attach/inspect补证明 |
| legacy `pending.cleanupPrevious` | 保存前一公开状态，transition当前账号清为null；重复begin可沿用旧cleanupPrevious、再次增generation | 不能把 current.accountId=null 当source；也不能假定任意 retained pending 都是 source+1，必须由未来唯一 Session owner出具准确 first-restore proof，不修旧Session来适配本codec |
| `FoundationSessionLifecyclePolicyV3` | native-private retained/authority验证区分；v3 ordinary attach仍不授 business ready | 新 codec不把结构验证当授权，不擅自加C05字段到严格旧schema |
| `FoundationSessionPayloadCodecV3.h::FSC3Parser` | strict UTF8/duplicate decoded keys/trailing/surrogate；数字在Foundation舍入前读词法；深度64，Session专用budget/schema | 可按同样安全原则独立实现，**不 include旧整套Session validator，不 factor/修改冻结头**。新namespace、深度24、512KiB、非负数规则独立测试 |
| `FSC3JSON/FDJSON/FDHandoff` | Foundation JSON序列化；legacy handoff是exact link/digest/expiry且有旧字符计数/前缀条件 | 不是本purpose canonical或完整URLvalidator。不能放宽旧v2、拿旧hash推算新canonical、用旧handoff receipt当 ingress receipt |

新 encoder 必须按共同 purpose 规则自行输出：递归固定 ASCII key 排序、无空白、斜杠不转义、普通合法 Unicode 原样 UTF8、引号/反斜线转义、U+0000..001F统一小写 `\u00xx`、整数普通十进制。Foundation 的短转义与该规则不同；这不是声称每份合法 ledger 都必然编码不同（当前字符串约束会排除许多控制字符），而是不能把旧 encoder 的行为当成新规则已被证明。旧 Session canonical bytes/摘要全部保持原样。

## 数字、UTF8与URL的具体兼容点

新 decode 先限 raw bytes≤524288，拒 BOM、非法 UTF8、未配对 surrogate、重复解码 key、trailing/comment、深度>24，再 exact schema。禁止先 NSJSONSerialization 再验证整数；否则精度信息已丢失。直接 native NSNumber 同样拒 CFBoolean、NaN/Infinity、fraction、越界；decode 的 number token 必须先精确验证再构造有界整数。

统一数值域 `0..9007199254740991`，version/next/record seq≥1；token长≤1024；允许合法JSON整数语义的 `1.000000000000000000000`、指数或-0，canonical归一为整数；不把 `1.000000000000000000001` 四舍五入为1。为了与 Android BigDecimal 一致，新的 decimal-lexeme 逻辑必须在零值快捷路径**之前**验证 exponent/scale 的有效有界范围，再用位数/尾零/字典比较判断 safe integer，不能先转 double/NSDecimalNumber，也不能为巨大指数分配填充串。

本机只读 JDK17 探针实际结果：`0e2147483647`、`0e-2147483647` 合法零；`0e2147483648`、`0e-2147483648` 构造 BigDecimal 即拒。旧 FSC3Parser 在 digits全零时先return0，机械复制会多接受后两种；这是新 purpose 的移植差异，**没有据此修改或宣称旧 Session 存在业务漏洞**。共同 corpus应同时覆盖 scale 溢出（小数位数−exponent）和前导指数零。

URL 保持原文，不执行 canonical rewrite、网络请求、endpoint授权或跨域白名单决定。先按共同规则 strict UTF8/16KiB字节、Cc/Cf、raw URI/percent、一次 form-query解码（`+`→space）校验，再验证 outer foundation-debug/session/空或单斜杠路径/无userinfo和任何fragment/恰一个url key；target仅完整http(s) authority、无userinfo/fragment、有界合法port。一次编码query key、大小写scheme/host、合法显式port、正常非ASCII path继续按Android合同。

不能只用 NSURL/NSURLComponents 作为 strict 解析器。本机 macOS Foundation 实际探针：`https://example.com/a b` 被改为 `a%20b`，`%GG` 被改为 `%25GG`；JDK URI对两者都拒绝。Foundation还会把原文中文路径序列化为百分号，不能据其重新序列化结果把 Android 接受的 raw Unicode path 当非法或更改私有原文。

iOS 新实现需**先做独立 raw URI grammar/percent/Unicode 校验**，Foundation至多在已验证后辅助拆分，不能依赖其修复或 host/IDNA规范化。共同 golden 必须覆盖当前 Java URI 的实际 host 边界，不能简单称“等价URL parser”后省略：

| 实际 JDK17 URI 探针 | 共同测试义务 |
| --- | --- |
| ASCII host + raw中文path 有host；Unicode host没有host | 不把IDNA自动转换偷偷扩大接受范围 |
| IPv4 `1.2.3.4`有效；`127.1`、`999.1.1.1`无host；`0x7f000001`按DNS字符host被接受 | 不直接套WHATWG IPv4 repair；不凭看似IP的文本改变语义 |
| `[::1]`、`[fe80::1%en0]`、`[fe80::1%25en0]` 有host | scoped IPv6需专门向量；不能把scope里的%一概按普通path escape处理而产生差异 |
| `host:`的空port视-1，`host:00080`视80 | 不暗收紧成必须规范数字形式；非数字/负数/65536拒绝 |
| raw path `[a]`语法拒绝，query `?x=[a]`允许 | 按位置验证ASCII保留字符，不一张全局字符白名单粗判 |

Android owner已收到这些候选向量。允许受控保守子集相对旧JS，**不允许iOS与Android又各自选择不同子集**；最终freeze以同一corpus逐向量相同accept/reject和原文保存为门槛。当前 Swift URL callback 已是OS提供的URL对象，后续adapter还须明确捕获的absoluteString是OS观测表示，不声称拿到了外部原始输入bytes。

## 候选继任与 iOS reducer 最小接口

建议两个新文件：`apps/mobile/ios/Boilerplate/FoundationDeepLinkInboxCodecV1.h`、`FoundationDeepLinkIngressReducerV1.h`，完整 Objective-C++ pure实现，仅依赖 Foundation/必要标准库；同新namespace，不加RCT导出、不改pbx/旧header。若实现采用.mm分离也保持同一纯逻辑边界，Root批准后确定，不为本片重构其他组件。

codec完整接口：`Decode(NSData, Scope) → immutable/copy-isolated Snapshot`、`Encode(Snapshot,Scope) → NSData`、`Validate → {bytes,records,pending}`、`ValidateSuccessor(before,after,scope)`、`ValidatePrivateLink`；固定错误只有 E_INVALID_REQUEST/E_CAPACITY，不携URL/token/账号/原始cause。native不可变模型或深副本必须隔离caller输入和返回值，不能持有可变 source/dictionary后被改写。

继任按共同schema逐项移植：version恰+1、timeFloor/next不退；新增seq从oldNext连续、数量恰等于增量、received≥oldFloor、新state pending；旧capture/source/link/expiry/seq/episode全不改，双向episode映射不可重绑；pending可terminalize但terminal kind/at不改、不复活；只删除before已terminal且expiry≤newFloor的记录及对应episode，不能把过期pending直接GC，不能同一提交新terminalize后顺便丢掉；旧episode即便同时GC也不供新token重用。相同URL的不同确认callback仍是不同投递，不用URL/hash当token。

时间与预算：TTL=(0,900000]ms、received≤floor；terminal at∈[received,floor]，expired at≥expiry；pending≤32、全部≤128；真实canonical bytes≤512KiB与raw bytes≤512KiB分别核。读时不自动过期/GC；timeFloor不当成已获OS protected floor。create前检查version/seq/MAX−TTL，准确新增token/candidate编码后的最终容量和CAS留给未来store锁内重验，CreateInstruction不预留任何容量。

`Decide(snapshot,scope,nativeEvidence,now)`只返回 `CreateInstruction / RestoreReference / Blocked`，同Android固定错误码集合。iOS native evidence建议：

| iOS私有variant | 纯决策（实际adapter尚未存在） |
| --- | --- |
| ConfirmedOpenCallback(link,captureBootId,episodeId,source) | 未来唯一真实open回调adapter才可构造；新episode，sameURI仍可create建议；不mint token、不承认received |
| RetainedAuthenticatedReference(platform/app/install/token/seq/episode/received/expiry) | 类型仅表达未来MAC前置，不提供verify=true接口；全字段精确匹配、pending、未过期才restore reference，不回URL、不增seq、不consume |
| ProvisionalLaunch / RNReloadSavedLaunch / KnownEpisodeWithoutHandle / UnauthenticatedReference | 一律Blocked(AMBIGUOUS_RECREATION)；didFinish/super成功不转Confirmed；不按URL/时窗/boot猜关联 |

iOS没有Android task-based NewColdIntent分支；不凭空加task条件。reducer先validate ledger、now safe UInt与now≥timeFloor，之后处理variant。未知/pruned/外scope/过期/terminal reference分别固定拒绝，不能fallback成create。所有native evidence在测试都标synthetic；私有构造器/名称不是认证实现。

## 共同 golden 与可执行验收计划

Root批准实施后，建议由一个owner维护 `packages/foundation-native-debug/test-tools/c05-ingress-golden-v1.json`，两端完整实际codec都读同一字节向量；不要各维护一份同名fixture。向量包含ID、platform/expected scope、raw UTF8/base64（可表达坏UTF8和重复key）、预期固定错误或canonical bytes/SHA；测试只输出ID/结果/计数，不输出私有link或完整snapshot。平台差异是显式两条有效向量，不做运行时隐式删taskId转换来猜预期。固定正向最少包含 empty、pending、identity、restore-pending、terminal、safe-max-number、正常Unicode URL 七组，每组 Android/iOS 各一份**完整 schema canonical bytes + 固定 SHA256**（至少14份，使用公开合成scope/link）；两实现分别与固定期望逐字节比较，不能只有 encode/decode roundtrip。数值raw额外固定 0e2147483647、0e-2147483647 的合法零，以及两方向 2147483648 越界和 1.000000000000000000001 的拒绝向量。

| 分组 | 至少覆盖 |
| --- | --- |
| 跨平台exact | ios/无taskId有效；android/taskId有效；另一Scope platform、缺platform、未知平台、ios多taskId、android缺taskId互拒；source/identity/record/episode全部unknown/missing/null |
| 词法与canonical | decoded/escaped重复key、strictUTF8、BOM、paired/unpaired surrogate、深度24/25、safe MAX/MAX+1、bool/fraction/NaN、exact decimal、zero大指数/scale边界、slash/Unicode/control原语canonical规则 |
| URL | 上表host/IP/port/IPv6、编码key、single query、+、一次/二次percent、坏percentUTF8、Cc/Cf、空fragment/userinfo、额外空&、raw/encodedUnicode与真实16KiB±1 |
| 整图/继任 | record→episode及episode→record遗漏/重复/错token/seq/expiry；乱序seq；TTL900000/900001；同scope错installation；全部终态不可变/复活/GC边界/episode复用；计数/512KiB真实字节±1 |
| reducer行为 | confirmed相同URL两次仍两个seq建议；所有provisional/reload歧义零create；authenticated前置对象各字段错配/expired/terminal/pruned；时钟回退/overflow/满额；caller输入/返回深副本隔离；日志不泄私有内容 |

iOS harness用完整两新生产文件编译并在macOS Foundation执行全部纯逻辑cases；另用真实iPhoneSimulator arm64/x86_64与iphoneos arm64 SDK作完整源码对象编译。macOS runtime不是Simulator/真机OS投递，SDK对象编译不是App链接或设备运行。Node wrapper明确opt-in并区分外层Node用例与内部native case计数；默认skip不冒充执行。保留失败原log和源码/共同fixture SHA，Root独立复跑后freeze。

本 review 未发现需要修改现冻结 public wire 的新增理由。尚待后续实现/验收：独立inbox持久盘面/专用key/floor/bootstrap/WAL、实际前后台/OS callback、唯一Session existing-only与first-restore journal、组合Debug execution/handoff/ACK、真实Host消费、Scenes/鸿蒙。纯codec/reducer通过不能勾C05整项完成。
