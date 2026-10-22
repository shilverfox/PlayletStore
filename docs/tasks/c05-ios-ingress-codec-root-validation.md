# C05 iOS 原生收件纯逻辑：Root 验收

日期：2026-10-16。仅验收新的 codec/reducer 分片，C05 扫码收件整项仍未完成。

- [x] 独立阅读完整两份生产 header、实际 caller、测试包装及范围文档；精确合入五个新增作者文件，既有入口、桥接、Session、Store、Key 与工程配置不改。
- [x] 主 agent 独立执行专项 Node **3/3，0 skip**；完整生产 header 在 macOS Foundation 实际执行 **258 个唯一用例**。
- [x] 独立再次编译并保存实际 caller binary，以及 Simulator arm64/x86_64、iphoneos arm64 三份 SDK object；三种 SDK 编译均成功。
- [x] 核验候选证据包全部 **38 文件**的实际字节、大小与 SHA；共同 golden r2 原有 SHA 保持不变。
- [x] 合入后默认测试 **1 pass / 2 explicit skips**，默认执行不冒充原生专项。
- [ ] 真实 OS 扫码投递、持久化收件箱、加密/MAC、防回滚、首次恢复授权与 Session/Host 接线另行开发。

完整实现和用例范围见 [作者记录](b15c-ios-deep-link-ingress-pure-r1.md)，共同私有格式见 [schema](c05-native-ingress-ledger-v1-schema.md)。iOS episode 无 Android taskId；两端共享 14 份完整 canonical 向量、59 个 URL 向量和 17 个数字向量。测试另覆盖 Foundation 会剥 UTF8 初始 BOM 的平台差异，query key/target 的此类输入均拒绝。旧 public parser 不改。

原始独验日志：[专项](../../artifacts/p1-c05-root-ios-ingress-r1-tests.log)、[默认执行](../../artifacts/p1-c05-root-ios-ingress-r1-default.log)、[完整 binary/object 审计](../../artifacts/p1-c05-root-ios-ingress-r1/audit.json)、[合入清单](../../artifacts/p1-c05-root-ios-ingress-r1/merge.json)。候选原始失败日志保留在冻结证据包，不与最终结果混计。

Root 审计脚本首轮错误地要求只读参考文档也存在候选目录、归档脚本首轮漏计包内 index，均在写入生产源码前停止；修正证据路径和归档清单后复核通过，没有据此修改生产实现或重标旧日志。

macOS Foundation 执行和 iOS SDK object 编译没有证明完整 App 链接、真实 iOS 运行或授权。CreateInstruction 仅为纯建议；RetainedReference 没有消费或执行权。新 header 尚未被生产入口 include，不能将本分片计作完整扫码下载运行能力。
