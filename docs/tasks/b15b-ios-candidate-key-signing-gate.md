# B15b iOS candidate key 最终签名配置门禁

本工具检查签名后的制品与受信固定 CI policy 一致，不修改 App、entitlements、签名或任何安装数据，也不自动启用 provider。当前 r2 为 11/11：4 项 policy 测试、7 项实际构造并签名的 synthetic Simulator Mach-O 用例；另已只读检查 B15ar2 双架构正式模拟器包。尚未接入正式 CI/发行流程，不能据此标记 C33/C36、实际 Keychain 或完整入主通过。

实现：[只读 gate](../../packages/tooling/ios-candidate-key-signing-gate.mjs)、[实际签名用例](../../packages/tooling/ios-candidate-key-signing-actual.test.mjs)、[policy 用例](../../packages/tooling/ios-candidate-key-signing-gate.test.mjs)。

CI 提供 exact policy：`formatVersion=1`、`protocolVersion=1`、`platform=ios-simulator|ios-device`、`appId`、`appIdentifierPrefix`、`accessGroup`、`teamIdentifier`（Simulator 为 null，device 明确配置）。policy canonical 是递归对象键按 ASCII 字典序排序、数组原顺序、无空白的 JSON；SHA256 在编译前已知。必须另提供自协议首次启用起保留的可信 pinned policy，不能从本次 App、查询无结果或新生成的本地文件自动建立历史 baseline。policy 任一字段变化均拒绝；无迁移协议时不允许更换 group、App ID prefix 或 app 定位域。

签名后的 Info 必须有实际 `CFBundleIdentifier`/`CFBundleSupportedPlatforms`，以及以下四个显式配置：

- `FoundationCandidateKeyProviderEnabled=true`（BOOL）；
- `FoundationCandidateKeyAccessGroup`；
- `FoundationCandidateKeyAppIdentifierPrefix`；
- `FoundationCandidateKeySigningPolicyHash`。

这些值供后续可信 native build context 使用，不能由 RN 传入。运行时 policy hash 仅是公开配置绑定，不是运行时签名证明。gate 在最终签名完成后核对真实 entitlement 与固定 policy，输出**外部** `artifactEvidenceHash` 供 CI 归档/发行；不回填二进制，避免“把最终产物的哈希嵌回该产物”的循环。

工具先捕获准确原始 Info 字节，从**同一份 bytes**解析并计算摘要，再取主程序初始摘要；随后做 `codesign --verify --strict --deep --all-architectures`，在结束时再次验证签名和两份原始字节摘要不变。每个受支持架构都核实际 Mach-O `LC_BUILD_VERSION` 平台，而非只信 Info。构建方必须先冻结整个 App 目录，不能与重编译/重签并行发布；多次外部工具读取不是文件系统原子快照。

Simulator 特别处理：当前 Xcode 的 `codesign --display --entitlements` 字典可能为空；实际模拟器 entitlement 位于最终可执行文件每个 slice 的 `__TEXT,__entitlements` 和 `__TEXT,__ents_der`。工具在唯一自有临时目录中 thin/extract，使用本机 Apple `derq` 解码 DER、`plutil` 解码 plist，要求 XML/DER 语义相同、所有架构相同，再核实际 application-identifier/group。结束时准确删除自有目录。缺节、工具不可用、解码失败、两种编码或架构不一致均拒绝，不降级为空或默认 group。该路径基于本机 Apple CLI 帮助、最终二进制和六项实际签名测试，不以源码 `.entitlements` 文件代替最终二进制。

Device 分支读取每个架构实际 code-signature entitlement 与 signature metadata，要求**每个 slice**非 ad-hoc、实际 signing team 与 policy/entitlement 一致，完整签名向量纳入摘要；App ID prefix 单独校验，不能猜 TeamID 就等于 prefix。依据 [Apple App ID prefix 说明](https://developer.apple.com/library/archive/technotes/tn2311/)。本片只有该分支的结构测试，没有真实 device 签名包或运行证据；证书信任链、profile 授权/有效期、安装/商店发行的其余检查仍由后续 C36 门禁完成，不能将此配置一致性检查说成完整发行许可。

调用方式（所有输入只读）：

```sh
node packages/tooling/ios-candidate-key-signing-gate.mjs \
  /absolute/path/App.app trusted-current-policy.json trusted-pinned-policy.json
```

实际测试以 `FOUNDATION_IOS_CANDIDATE_SIGNING_TESTS=1 node --test packages/tooling/ios-candidate-key-signing-*.test.mjs` 运行。包括签名后正确 policy、实际错误 group、XML/DER 不一致、第二架构隐藏不同 group、签名后 Info 篡改、新版合法 G2 与 pinned G1 不一致，以及一次并发 signed build 替换时拒绝混合快照。自有测试 App 不安装、不访问 Keychain；默认统一验证会明确 skip 七项依赖 Xcode 的实际签名用例。

证据：[Root r2 的 11 项日志](../../artifacts/p1-batch15b-root-ios-candidate-signing-gate-r2.log)、[B15ar2 r2 只读检查](../../artifacts/p1-batch15b-ios-candidate-signing-gate-existing-app-r2.json)。B15ar2 实际主程序 SHA 仍为 `731c2a5b01be3396ca28d5e1d8f35b6f162eeebc514071649c700973f5c8f8cb`，真实 group/prefix 可读取，但新 provider 配置不存在，gate 按 `E_SIGNING_CONFIGURATION_DISABLED` 拒绝，未给旧包补授新能力。

r1 的 10 项结果及源码归档保留。独立审查实测发现：解析 Info A 之后、初始 hash 之前恰好被并发构建替换为已重签的 Info B，会混合返回 A 的字段与 B 的摘要。r2 改为捕获同一 bytes 解析/摘要，并新增真实 signed replacement 回归；另补每架构 signature metadata，避免 device 以第一 slice 代表全部。[原发现](../../artifacts/p1-batch15b-ios-signing-gate-independent-review/snapshot-race-result.json)未覆盖。最初 synthetic DER fixture 未使用 Apple 编码器的 `--raw` 包装导致 4 项拒绝，失败日志也另存；该次修正是测试输入编码，没有放宽 gate。
