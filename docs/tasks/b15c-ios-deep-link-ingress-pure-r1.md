# C05 iOS ingress-only pure codec/reducer r1

状态：独立 candidate 实现，未合Root。旧 [只读审查](b15c-ios-deep-link-ingress-counterpart-review.md) 保持原freeze；本文记录其后的 Root 裁定与实际窄范围验证。没有改旧Session/Boot/Debug/parser、AppDelegate、Host、pbx/bridge、Store/Keys或设备；两新header没有被生产入口include，不开放capability或ready。

## 新增边界与共同格式

新增 `FoundationDeepLinkInboxCodecV1.h`（FDIC1）和 `FoundationDeepLinkIngressReducerV1.h`（FDIR1），完整 Foundation/标准库纯逻辑，非旧Session header的部分抽取或替换。Decode/Encode/Validate/ValidateSuccessor完整校验；错误固定 E_INVALID_REQUEST/E_CAPACITY，decider只给固定Code，无URL/cause公开日志。深副本隔离caller数据及Decision返回的source。

共同schema以 Android owner 冻结的 [c05-native-ingress-ledger-v1-schema.md](c05-native-ingress-ledger-v1-schema.md) 为准。formatVersion仍1、purpose仍native-deep-link-ingress-v1。Scope/Ledger必需platform且本实现只ios；Episode exact无taskId，带taskId直接拒绝，不填0。Android counterpart保留真实taskId；source三支、数字/TTL/容量、record↔episode双向一对一、terminal successor/GC与Android同合同。未知/另一platform不通过。iOS adapter envelope也固定scope/platform、无taskId，仅结构类型，**没有MAC实现**。

四类不确定输入（ProvisionalLaunch、RNReloadSavedLaunch、KnownEpisodeWithoutHandle、UnauthenticatedReference）均Blocked(AmbiguousRecreation)。ConfirmedOpen仅表示未来native adapter的前置，测试完全synthetic；相同URL新的episode仍可create建议。RetainedReference全scope/token/seq/episode/received/expiry精确匹配、pending且未过期才返回reference，不返回URL、不新token/seq、不consume。没有cold-task推断，没有用savedLaunchOptions/super成功认新投递。CreateInstruction不预留容量/提交/认证，未来Store必须在真实锁内mint token、重验CAS与准确candidate预算。

## 新URL profile与数字解析

Root补充裁定已统一两端并落入共享golden r2；旧public parser和旧Session编码都不改：

- outer host必须字面小写session，scheme仍case-insensitive；原JS对custom scheme的uppercase SESSION拒绝，不能把旧native测试的大小写正例当保守子集。
- 标准bracket IPv6拒任何zone/%，embedded IPv4尾部也必须4段canonical十进制0..255、无多余前导0；标准IPv6用纯 `inet_pton` 语法验证，无网络IO。
- IPv4必须4段canonical十进制；DNS沿JDK合法ASCII label语法、多label末label须字母起始；允许合法单label 123abc、localhost、普通DNS和末尾一个点。末label不得纯数字或0x开头；所有case-insensitive xn-- label明确不支持，包括原JS可接受的合法punycode。未引新IDNA库，未把Unicode host自动转换成ASCII。
- raw URI严格检查字符/percent/UTF8和位置，query form只解一次，拒Cc/Cf、裸空格/backslash/坏percent、任何fragment/userinfo/额外query段。保留普通Unicode path；未调用NSURL/NSURLComponents修复或改写原文。endpoint/TLS/签名与DebugSession授权不在此层。

数字词法≤1024字符、深度≤24。新独立decimal算法先核exponent绝对值≤2147483647与scale为Int32有界，再允许zero shortcut；非零只做有界位数/尾零/比较，不分配巨大零串。允许精确整数decimal/exponent/-0，拒fraction/bool/NaN/Infinity/MAX+1。Raw parse在NSNumber/NSJSONSerialization舍入前完成；native NSNumber另行验证实际值。canonical为独立同规则encoder（ASCII key排序、无空白、Unicode原样、/不转义、control统一小写\u00xx、普通整数），不改旧FSC3JSON。

## 唯一共同golden

Root已独立重算并合入 `packages/foundation-native-debug/test-tools/c05-ingress-golden-v1-r2.json`：42447B，SHA256 `13d07eaa82fec87c8db2fef0a3dde10dddfe6cdbeea3e8ec301d3f7edfa08228`。r1原fixture保持，r2是fixture修订，未改public/private协议版本。该数据由iOS owner单写后冻结，Android只消费，两边不各造一份。

- 7组×双平台14份完整canonical bytes/rawBase64/固定SHA：empty、pending、identity、restore-pending、terminal、safe-max-number、普通Unicode URL。iOS对7个ios向量逐字节/SHA比较，对7个Android向量互拒；不只roundtrip。
- 59共同URL向量，每项有实际旧JS legacyJsAccepted。全部新profile接受的向量和schema内链接已实际由旧parseDebugLink接受；合法punycode当前是明确保守unsupported负例。
- 17共同raw numeric：0e±2147483647合法零，±2147483648、scale溢出、precision fraction等拒绝。每项注入完整empty schema再解码，对固定canonical整数结果。

fixture仅公开合成scope/example.com URL。生产方法不打印link/token/账号或snapshot；harness报告仅case ID/计数/对象SHA。fixture和harness构造的native evidence均不是OS callback或MAC证据。

## 实际验收及限制

```sh
FOUNDATION_IOS_DEEP_LINK_INGRESS_TESTS=1 node --test packages/foundation-native-debug/ios-deep-link-ingress-codec.test.mjs
```

本机 Node24 正式 **3/3 pass、0skip**：fixture静态闭包1项；macOS完整两生产header实际ObjC++ caller **258个不同case ID**（共同90+本片168）全部通过；真实iphonesimulator arm64/x86_64与iphoneos arm64 SDK完整源码对象编译3种target通过。宏观Node用例数和内部native case数分开报告。默认不启native时1 pass / 2 explicit skips，未声称运行native。

本片168个caller cases含：exact对象未知/缺字段、platform/taskId互拒、匿名source/restore scope+1、数字/UTF8/BOM/surrogate/重复escaped key/trailing/depth24-25/词法1024-1025、真实UTF8链接16KiB±1与canonical ledger512KiB±1、32/128条数、TTL边界/终态时间、双向episode与seq、准确继任/GC/不可复活/不可重用旧episode、重复URL/ambiguous/reference错配/过期/terminal/pruned、时钟/计数耗尽、输入输出隔离和description私密性。

首次完整test runner编译有C++ lambda `__block`/字面量selector空格错误，修后native 246项通过；补10项后Node唯一case ID审计发现三个测试标签因NSNumber相等比较重复，改用显式index，native计数256且ID唯一。随后独立Foundation探针发现其UTF8 decoder会剥初始BOM，已在query key/target解码前拒该Cf scalar并补两项实际caller反例，最终258且ID唯一。原始失败log保留。它们是测试runner问题，不被隐藏或当作原生能力验收；生产header共同向量在首次完整native运行就已通过。

严格范围：macOS Foundation执行不是iOS/ART runtime；SDK对象编译不是完整App链接、OS深链投递或设备运行。没有IO/加密/MAC/floor/WAL/bootstrap、Session现有或首次restore权威、claim/consume/execution/handoff/ACK、真实Host/Scenes/鸿蒙集成。header有效Snapshot/CreateInstruction不等于持久received或业务ready，C05整项继续未验收。
