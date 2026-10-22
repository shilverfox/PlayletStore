# iOS Keychain 显式默认 ACL 写入候选

状态：2026-10-21，七文件写入修复已精确合入，统一 CI r37 通过。新 R9 历史 S2 探针实际初始化、同安装冷恢复及完整材料缺锁拒绝三阶段均通过，主控与独审接受。完整 Main/S3abc/Journal 及 S4 仍待继续验收。

## 依据与边界

[R8 实际运行](c05-ios-s2-r8-compatibility-validation.md)确认异常后返回的 ACL 类型正确，但与公开 factory 新建默认 ACL 的 `CFEqual` 为 false；同步属性确认为整数零。实际初始化仍为 UNKNOWN，报告保留 `productionCauseIdentified=false`。

固定 Apple Security 源码快照中，ACL 比较针对完整内部字典；`CreateWithFlags(..., 0)` 会添加默认 ACL，而 accessible-only 输入使用另一条 protection 构造路径。该差异支持验证显式 ACL 写入，但不能证明当前 OS 实现或 R8 的单一生产根因。[比较与默认约束](https://github.com/apple-oss-distributions/Security/blob/db15acbe6a7f257a859ad9a3bb86097bfe0679d9/OSX/sec/Security/SecAccessControl.m#L101)，[两类输入路径](https://github.com/apple-oss-distributions/Security/blob/db15acbe6a7f257a859ad9a3bb86097bfe0679d9/keychain/securityd/SecDbQuery.c#L386)。

公开 factory 可指定保护等级及 flags。本候选用它生成 `AfterFirstUnlockThisDeviceOnly`、flags=0 的 ACL，Add 仅给 `kSecAttrAccessControl`，避免同时传 accessible；读取仍严格核对返回 accessible、sync、ACL、命名空间及材料。这里避免双传是工程选择，不把 Apple 对 `kSecAttrAccess` 的互斥说明误写成 accessible 的正式规则。[公开 factory](https://developer.apple.com/documentation/security/secaccesscontrolcreatewithflags(_:_:_:_:))，[ACL 属性说明](https://developer.apple.com/documentation/security/ksecattraccesscontrol)。

## 开发和验收 checklist

- [x] 逐项核验 38 项公开研究材料：11 份固定 commit 源码、四份官方文档、三份 public headers 及冻结报告；Git blob 校验和主控纯重放通过。
- [x] 固定研究与实际证据边界，不解析 description、不调用 private ACL API、不放宽读取 guard。
- [x] 候选仅修改 `appendIndependent` 的普通写入构造；保留 service/account、@NO、Data Protection、32 字节随机材料及 finally 擦除，读取与删除整段不变。
- [x] factory null/error/ACL+error 均拒绝 Add；成功、Add 状态失败/异常路径清零及对象余额检查通过。主控额外验证 factory 设置 error 后抛异常及错误 account 类型；factory-fail 内部 buffer 擦除仍未直接观察，不作过度声明。
- [x] 原 111 项读策略、bootstrap39+168 切点、head590、Journal604、默认构建/负编译及新 writer9 项通过；主控独跑原9+新增2项通过。全部为 macOS 主机，真实 Security keypath 有守卫，不能代替 iOS 系统返回验证。
- [x] 独立源码/主机、新双架构 SDK、28 对象及六 slices/435 页、九条官方只读签名检查通过；新 R9 初始化、同安装三个不同 PID 冷恢复/缺锁拒绝通过，五份 Keychain 材料和相关摘要一致。
- [x] 主控与独审核验 72 条子命令、37 旧实例/七失败现场保护及新安装六文件；缺锁时拒绝且不重建。历史 UNKNOWN 不升级，不据此证明 R8 的单一根因。[R9 运行接受](../../artifacts/p1-c05-ios-s2-r9-runtime-outcome-root-r1/independent-acceptance.json)。
- [x] 精确合入七作者：五个既有路径及两个新测试路径，其他 1,084 项 CI36 输入不变；统一 CI r37 通过，1,091 输入，Node1299 pass/742 skip/0 fail，React 七组、类型/lint 通过，releaseReady=false。[整合回执](../../artifacts/p1-c05-ios-default-acl-writer-integration-root-r1/integration.json)。
- [ ] 完整 Main/S3abc/Journal 的新源码 SDK 和端上运行，以及 S4 后续阶段验收。

R8 及全部失败现场保留；新 R9 成功实例同样保留，后续必须保护至少 38 个模拟器实例，包含 R2—R8 七个失败实例与 R9。主机测试与本次实际 S2 三阶段分别计证据；不把它扩展为完整 Main/Journal 或真机结论。

七文件候选包含两份 Keychain 源码、两个新 writer 测试文件及三份确受 Add 影响的模型 fixture。Journal 的测试 plist 不支持 opaque ACL，fixture 使用严格默认 ACL marker 做跨进程重建；这是测试适配，不是 OS roundtrip。原始失败源码/日志均保留，未修改生产来迎合测试。主控已逐项核验 975 项候选证据、159 个 macOS Mach-O，并确认 Root 的 CI36/1089 输入仍完全不变。[源码/主机接受回执](../../artifacts/p1-c05-ios-default-acl-writer-root-acceptance-r1/validation.json)。

[候选及主控额外验证归档](../../artifacts/p1-c05-ios-default-acl-writer-root-r1-freeze-validation.json)共 1,050 成员，SHA256 `46048e55dbadf8bab80ae2d66cf05b5d0a1743b08bb6f9fd851b0a3643097ee0`。该历史归档只含源码/主机准备；后续 R9 的新 SDK 与实际三阶段证据见 [专项验收](c05-ios-s2-r9-explicit-acl-validation.md)。

[完整研究](../../artifacts/p1-c05-ios-acl-public-research-root-r1-frozen/public-research/RESEARCH.md) · [主控接受及归档](../../artifacts/p1-c05-ios-acl-public-research-root-r1-freeze-validation.json)。研究归档共 44 成员，SHA256 `bc2b4685657a283cd3291a030219a1ee73f3af142fa459cfd5791ead304cf4fd`。
