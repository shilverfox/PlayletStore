# Android Inbox S3b：受保护状态与只读加载器验收

接续当前状态（2026-10-18）：[S3c Journal](c05-android-inbox-s3c-root-validation.md) 已完成独验、八作者合入与 CI r22；本页以下为 S3b 交付时的冻结范围。ART/真实 KeyStore 专项及 S4/Store/Ingress/Session 继续，不能据主机检查关闭整项。

日期：2026-10-18。19 个作者路径已合入，新增统一 namespace、protected head、初始 seed、精确 WAL 驱动的 head 推进/回收及普通只读 loader。S3c 文件 Journal 和 S4 Store/原生收件尚未实现。

- [x] Root 逐字节核验 145 成员源码证据包、19 作者 before/after 和 42 个既有输入；以 30 个精确文件在新目录独立重跑，无 inputs.json 运行依赖。
- [x] 独立新回归 5/5，803 项唯一原生检查；真实主机 JCA、POSIX、多 JVM 内核锁及 20 个完整生产 TU 的 SDK36 编译通过。KeyStore 是显式 host 模型，没有 ART 成绩。
- [x] Root 另复跑旧四组和 S3a，共 19/19：旧 1,085 项、S3a 2,042 项分别保留原统计范围。
- [x] 真实最大合法双账本各 524,288 字节，active frame 各 524,326 字节、prepared 1,049,114 字节，实际候选临时文件峰值 2,097,802 字节；超限一字节准确拒绝并保留状态。
- [x] 全宿主 Kotlin 编译及合入后统一 CI r19 通过；测试条件跳过不计为通过。
- [x] 完整新安装预留 N+9，其他 alias 上限 4,087；两个永久 seed anchors 区分未初始化与 head 丢失，最多两个 head，GC 仅删除真实认证 prepare 对应的前驱。
- [ ] ART/真实 OS KeyStore 的 seed、推进、回收、冷启动及文件回滚专项。
- [ ] S3c 在同一个真实 WriterContext lease 内增加受限文件发布/恢复接口；现有 WriterContext 没有生产 Journal，不能另取 lease 或第二个同 inode FD 补接。
- [ ] S4 Store、OS 收件、Session/Host 授权及 iOS/鸿蒙对等实现。

H18 合入后唯一只读输入差异为已独验的统一验证计划文件；Root 精确核对其 H18 after SHA，原生输入和 S3b 作者 before 均未漂移。一次合入前编译已单列，不作为 S3b 成绩；以上全宿主编译发生于真正合入之后。

[Root 新测试](../../artifacts/p1-c05-root-s3b-validation-r1/validation.json) · [旧功能与 S3a 回归](../../artifacts/p1-c05-root-s3b-validation-r1/old-and-s3a-regression.json) · [精确合入](../../artifacts/p1-c05-root-s3b-validation-r1/source-merge-validation.json) · [合入后编译](../../artifacts/p1-c05-root-s3b-validation-r1/full-host-compile.json)。
