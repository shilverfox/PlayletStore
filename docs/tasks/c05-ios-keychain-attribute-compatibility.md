# iOS Keychain 返回属性兼容修复

状态：2026-10-21，四个允许文件已精确合入，统一 CI r36 通过。后续 R8 新 SDK/完整产物及实际运行证据已独验归档，初始化仍为 UNKNOWN；同步整数零已确认，返回 ACL 与新默认 ACL 比较不等。显式默认 ACL 写入候选正在私有开发，未合入或端上验证。

- [x] 候选保持原五字段 canonical 属性、访问级别、用途隔离、查询范围和删除前末次 32 字节材料比较。
- [x] synchronizable 仅接受 CFBoolean false，或非浮点且可无损转换为 SInt64 的整数零 CFNumber；拒绝字符串、缺失、NSNull、decimal、浮点零、非零及有损值。
- [x] ACL 缺失维持原规则；存在时必须为公开 SecAccessControl 类型，并与公开工厂创建的 AfterFirstUnlockThisDeviceOnly、flags=0 对象 CFEqual。创建错误、其他保护级别或约束均拒绝。
- [x] 61 项公开内存对象测试已通过；两生产 guard 替换及不变路径的第一轮独立源码审查无阻断问题。
- [x] 作者与独立复核各自完整执行原 50 项、组合 111 项（50+61），默认五 ObjC++/一 Swift 闭合及六项私有接口负编译通过。测试通过真实 production TU/port，不复制私有检查实现。
- [x] 两项旧 guard 反向对照有效：还原旧同步检查令更新后的原 50 项失败；仅还原旧 ACL 检查，原 50 项通过但新增覆盖失败。
- [x] 四个允许文件精确合入，其余 1,085 个 CI35 输入不变；CI r36 共 1,089 输入，Node 1,299 pass / 740 skip / 0 fail，React 七组及类型/lint 通过。
- [x] 历史 S2 R8 独立 SDK、完整产物与真实 UNKNOWN 运行证据已独验归档。
- [ ] 新实例真实初始化、冷恢复及当前 Main31/Journal 端上验收通过。

R8 已在初始化异常后的既有一次属性查询中增加五个固定布尔字段，实际依次为 true/true/true/true/false。limit=10、最多九行、十行哨兵不遍历等限制保持；没有输出 ACL 描述或材料。该结果缩小排查范围，但 `productionCauseIdentified=false`。

R8 使用新 native 摘要/签名树与全新实例，旧 36 实例保护通过；旧报告和现场保留。后续探针须保护至少 37 实例及 R2—R8 七个失败现场。主机公开对象等价性不能代替真实系统返回对象验证，原 UNKNOWN 不升级。

[R7 真实诊断](c05-ios-s2-diagnostic-r7-root-validation.md) · [待开发总清单](../foundation-development-backlog.md)。

CFBoolean @NO 的输出类型由 canonical 五字段源码未变证明；同步属性跨 snapshot 的行为测试本身只证明数值兼容，不能单独证明该类型。ACL 缺失与等价默认对象的跨 snapshot 变化亦有行为覆盖。工厂分配失败分支仅源码审查，尚未故障注入。主机运行报告的直接 SecItem/随机密钥接口守卫均为零；既有 synthetic AEAD 测试的正常 CryptoKit nonce 随机性另列。

[主控合入回执](../../artifacts/p1-c05-ios-keychain-compat-integration-root-r2/integration.json)。

[源码与主机证据冻结](../../artifacts/p1-c05-ios-keychain-compat-root-freeze-validation.json)，334 份证据及 1 份清单；归档 SHA256：`47faae78f0b613efd6eaa2f92514cc67b5e5dabbbc150ddd73b29f87a7c4d585`。

[R8 完整验收](c05-ios-s2-r8-compatibility-validation.md)只对历史 S2 native22 移植相同策略，其余 21 项不变，不能替代当前 Main31/Journal 运行验收。[显式默认 ACL 写入候选](c05-ios-keychain-explicit-default-acl.md)依据固定公开源码链，保持读取 guard，不以当前 OS 根因已证或 roundtrip 已通过自居。
