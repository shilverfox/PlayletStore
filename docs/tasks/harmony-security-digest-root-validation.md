# 鸿蒙 Security 空输入 SHA256 修复

当前实际设备回归已通过：r3 独立探针在商业 API23/aarch64 模拟器上，首进程与同安装冷进程均实际通过 Security TM 空字符串/abc 标准摘要。固定六阶段日志完整，当前生产空编码绕开分支与跳过空 update 分支已编译进 Root 独验 HAP。私有 HUKS 策略 seed/cold 及 AppInfo 冷持久化同时通过。证据：[设备验收](../../artifacts/p1-harmony-h19-policy-r3-device-root-r1/validation.json)。下方 r2 失败及 r27/r28 host 记录保持各自历史范围；旧 generic 错误的具体原生原因未被唯一证明。

最新设备检查：r2 同源官方双 ABI HAP 已独验，新 UID 20020079 首次 seed 唯一一次返回 `FAIL E_DIAGNOSTIC`，未观察到策略阶段标记，未执行 cold 或重试。当前生产实现仍无条件调用 `TextEncoder.encodeInto('')`；既有 HUKS 实现已对平台空编码结果做特殊处理，而本专项原 18 项 host 端口没有覆盖空编码返回 undefined 的情况。这是待验证的原因，不能把 generic 错误认定为已捕获的原生错误。空编码最小修复已精确两文件合入；Root 独立增强测试旧16通过/6失败→新22/22，其余1,032输入不变，wrapper不变，CI r28通过。设备原因仍未确证，需新r3回归。见[设备失败回执](../../artifacts/p1-harmony-h19-policy-r2-device-root-r1/partial-validation.json)。

2026-10-18。生产 `FoundationSecurity.sha256` 对 UTF8 长度为零的输入跳过 Md.update，始终完成 digest；非空流程、1MiB 限制、错误传播与其他方法保持原样。精确合入一个生产文件和两个测试文件。

- [x] Root 独立读取旧实现，在明确拒绝空 update 的 host crypto 端口上得到 15 pass/3 fail；新实现 18/18。
- [x] 测试执行实际 ArkTS 类，覆盖空字符串/abc 标准摘要、Unicode/NUL、精确 1MiB 和 UTF8 超限提前拒绝、create/update/digest/encoder 错误传播，以及并发独立摘要上下文。
- [x] 其余旧 1,031 输入字节不变；CI wrapper 唯一注册。
- [x] 完整本地 CI r27：1,034 输入前后/回执一致，Node 1,247 pass/723 skip/0 fail，React 七组 96/31/8/25/8/4/65，类型/lint 通过。
- [ ] 真实商业 API23 的 Security TM 空字符串/abc 与私有策略冷进程回归未通过：新 r2 首次 seed 已失败，保留现场；host 端口不是设备密码实现证据。

新源码 digest：`158d395c14b23c8e1478fb0d286505cdfeb81ef6f7a53e4679fae4bb3a98d520`。生产文件 SHA256：`4154dfc509d853b3f7d1cf325ace4fb594a69f27826194c97330d559e179262d`。

证据：[Root 精确合入与独立红绿测试](../../artifacts/p1-harmony-security-digest-root-validation-r1/integration.json)、[CI 实际回执](../../artifacts/p1-batch15b-root-local-ci-validation-r27/validate.json)。此修复不放行正式发布门禁，不包含平台硬件密码学证明。

空编码修复当前生产 SHA256：`27de1093ca042755e1cd8f61967d00759343bfbc4eeec63a0d9600dc0ef840cf`。CI r28 源码 digest：`d856d6b13b8b0033a68c64b989c8bdfca591dd810cd606f0c5585601685b1766`，Node 1,251 pass / 723 skip / 0 fail，React 七组与类型/lint通过。证据：[Root 空编码精确合入](../../artifacts/p1-harmony-security-empty-codec-root-validation-r1/integration.json)、[CI r28](../../artifacts/p1-batch15b-root-local-ci-validation-r28/validate.json)。上方 r27/18项结论为历史截点。
