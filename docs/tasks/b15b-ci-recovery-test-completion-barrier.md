# 配置恢复测试：等待真实完成而非固定延时

日期：2026-10-16。完整本地CI r8在既有 `recovery.test.ts` 的取消/过期恢复用例失败：预期安全水位version2，实际读到version1。原始 [失败日志](../../artifacts/p1-batch15b-root-local-ci-validation-r8/validate-contracts.log)保留；r8不是通过截点。

测试先阻塞watermark.advance，取消恢复请求，再释放异步写入，原先仅等待20ms就读水位。真实文件更新需要完成多步异步IO，这个固定时长没有建立完成先后关系。修订只改测试：为实际advance的settlement设明确完成信号，释放后等待该信号，再保留全部原断言：配置文件仍为bad、水位准确递增、后续过期拒绝和可信恢复成功。

- [x] 原测试源码按r8输入SHA另存，不覆盖失败版本。
- [x] 修订后的完整配置恢复专项 **9/9、0skip**通过，[日志](../../artifacts/p1-batch15b-root-recovery-completion-barrier-tests.log)。
- [x] 未改配置客户端、native store、服务或权限规则。
- [x] 新完整CI r9单独通过：Node944pass/672skip/0fail、5组React、类型/lint通过，929份输入前后与回执一致；其结果不回填r8。

这是测试同步方式修复，不增加等待时长、移除断言或将失败归为已通过。安全水位与配置文件的跨步骤行为仍按既有真实测试适配器验证，不是移动端安全存储证明。
