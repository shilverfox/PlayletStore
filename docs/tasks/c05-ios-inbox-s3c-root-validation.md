# iOS S3c Journal 整合验收

日期：2026-10-20。当前接受范围为源码、macOS 原生主机验证及主工程接线；设备和真实 Keychain 验收仍待。

- [x] 13 个作者文件逐项核对 before/after SHA，另合入 1 个 PBX 文件；其余 CI r33 输入不变。未用历史完整树覆盖当前工程。
- [x] 独立复核重新执行 604 项原生用例：576 项恢复矩阵、14 项基础、9 项错误、4 项真实 SIGKILL、1 项最大容量链路。
- [x] 默认生产闭合 15 个 ObjC++ TU、1 个 Swift TU 编译链接通过，6 项私有接口负编译通过。
- [x] 独立增加 4 个边界检查，固定 S3b 材料变化反例保持拒绝、零删除；4 项实际 FD 关闭错误保持 Unknown。
- [x] Main PBX 增加 Journal 的 3 个对象、6 行；Journal.mm 进入 Sources 一次，旧配置及 framework 不变。
- [x] 合入后统一 CI r34：1,085 输入前后一致，Node 1,260 pass / 739 skip / 0 fail，React 七组及类型/lint 通过，releaseReady=false。
- [x] 合入后 [Main 双架构 SDK](c05-ios-main-s3abc-sdk-validation.md)编译成功，主控 31 源/62 对象及链接资源核验通过；原进程退出整批失败保留，结构独审及归档均已完成。
- [ ] 真实 Keychain、Journal 设备恢复。
- [ ] Store、Ingress、Session 及完整端到端收件流程。

Journal 复用 Bootstrap coordinator 和原 Inbox lease，仅私有恢复工厂允许两个固定临时文件在各自容量上限内存在。普通 S2/S3b 入口仍严格拒绝异常临时文件。只有已认证 WAL、after-head 和实际 active 的匹配关系足够时才允许恢复清理；物理关闭不确定时保持 Unknown。

主控整合回执：[integration.json](../../artifacts/p1-c05-ios-s3c-integration-root-r1/integration.json)。独立复核回执已随整合证据保存。真实主机 CryptoKit/POSIX 与模型 SecItem 的边界不变，SIGKILL 不代表物理断电验证。

作者早期旧回归误执行了 6 次 iOS SDK 目标操作，与主控 R6 编译存在时间重叠。原始事件、可保留 argv、产物以及 Files 时间仅能推断的限制均保留；该批次不计授权 SDK 验收。后续精确白名单的 15 项 host 回归另轮通过。后续 Main 构建已包含 Journal TU，当前结构核验范围见上文。

源码及主机证据归档 SHA256：`8f5d0b2ff36076cb9fc2448d3ce9e199296df584fbe82e42a90cd6558638b9c6`，6,397 份证据加 1 份清单。冻结时间在 CI r34 完成前，归档内较早待办不覆盖本文当前结论。
