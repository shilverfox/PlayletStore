# Android Inbox S3c：文件 Journal 与恢复验收

日期：2026-10-18。精确八个作者路径已合入，Journal 在同一个真实 WriterContext lease 内完成 prepare、WAL、受保护 head、active 发布和最终关闭；Store、OS 收件与业务授权继续另行开发。

- [x] Root 在独立目录逐字节核验 50 个输入，作者 before 与 Root 一致；41 个只读输入一致，统一验证计划仅保留已验收 H20 差异。
- [x] 新测试 5/5，750 项唯一原生检查、576 个独立状态和 147 个事务切点通过。实际四个子进程收到 SIGKILL 并以 137 退出，覆盖 prepare/active 临时文件为 0 与 17 字节的情况。
- [x] 旧功能及 S3a/S3b 独立回归 24/24，通过后 50 个输入保持不变；真实主机 JCA/POSIX、多 JVM 内核锁与 21 个完整生产 TU 的 SDK36 编译均通过。
- [x] 实际最大合法账本 524,288 字节，prepared 1,049,114 字节，临时文件峰值 2,097,802 字节；预留空间门槛及超限一字节均验证。可用磁盘空间使用显式模型，没有声称实际填满磁盘。
- [x] 合入后全宿主 `:app:compileReleaseKotlin` 实际成功：189 项任务，5 executed、184 up-to-date。
- [x] 仅 Journal 固定两类临时文件允许部分内容；普通只读加载器保持严格。无正式 WAL 的部分 prepare 只在认证稳定状态确认后丢弃，不能据此生成提交状态。
- [x] 最终关闭失败保留提交不确定性；Blocked 或 Unknown 均不代表没有提交，调用方不得据此盲目重试。
- [x] 合入后的统一 CI r22 通过：1,023 输入、1,131 pass / 723 skip / 0 fail，七组 React、类型/lint通过；冻结另有回执。
- [ ] Android ART、真实 OS KeyStore、冷启动、head 丢失/元数据变化及文件回滚专项；当前密钥是显式主机模型。
- [ ] S4 Store、Ingress、Session/Host 授权，以及 iOS/鸿蒙对应实现。

[独立复验](../../artifacts/p1-c05-root-s3c-validation-r1/validation.json) · [精确合入](../../artifacts/p1-c05-root-s3c-validation-r1/source-merge-validation.json) · [合入后编译](../../artifacts/p1-c05-root-s3c-validation-r1/full-host-kotlin-result.json)。四次实际 SIGKILL 证据不等同于断电或 ART 设备验收，默认 opt-in skip 不计通过。
