# C05 双端 existing-only 收件文件层：实施范围

日期：2026-10-16。Root 已审定 [Android 提案](c05-android-inbox-existing-files-lease-proposal.md)与 [iOS 提案](c05-ios-inbox-existing-files-lease-proposal.md)，两份提案原字节冻结，原文“待评审”表示其提交时状态。两端existing-only实现现已独立验收并合入，主机测试、SDK编译和实际App运行分别登记。

- [x] 批准固定六 leaf、36B physical installation marker、active/temp 768KiB、prepare/temp 1536KiB、总额4MiB及64KiB可用空间余量。
- [x] 批准 existing-only：不创建私有根、锁或 marker，不初始化密钥/加密/floor/WAL，不接入口/Session/React，不自动修复或GC。
- [x] formal prepare-only 仅为只读 lease；所有写入、publish、cleanup、fsync 与 mutation 预检拒绝。有 active 的物理写 lease 也不是业务授权。
- [x] Android直接引用现完整TrustedOsBase，不移动或修改已冻结旧helper；默认公开Android API完整SDK编译。路径/fd前后身份检查明确不等于非合作同UID namespace的内核CAS。
- [x] iOS新增声明与独立完整.mm，进程registry跨TU唯一；可信当前bundle/home/support捕获，公开Darwin目录fd相对IO，absent目标采用RENAME_EXCL且不支持时拒绝降级。existingOld仍没有按bytes/inode的内核CAS。
- [x] iOS lease 使用可安全retain的封闭handle。callback结束立即invalidate并释放fd/锁/registry；逃逸handle仍是合法对象，后续方法在IO前拒绝，不能以已经析构的栈引用测试“关闭后拒绝”。
- [x] observation属于单一lease；新lease须重新观察，不能复用旧owner句柄或自填inode。重放/删除重试须准确bytes、fresh材料与对应文件/目录sync。
- [x] [Android](c05-android-inbox-files-root-validation.md)独立3/3、127个主机用例/六完整TU SDK/双JVM OS锁及完整Kotlin编译；[iOS](c05-ios-inbox-files-root-validation.md)独立4/4、116个Foundation/POSIX用例/跨TU及真实flock/六SDK对象均已验收。实际ENOSPC/EINTR等OS故障仍未由这些结果覆盖。
- [x] [Android实际App UID N阶段](c05-android-inbox-appuid-n-root-validation.md)默认backend四阶段40条与[G/L](c05-android-inbox-appuid-gl-root-validation.md)两阶段26条均独验；[iOS UIKit模拟器N四阶段](c05-ios-inbox-appuid-n-root-validation.md)和400FD迭代亦独验，真实UID/FD/配额边界分别报告。两端专用探针均已准确清理，历史归档保留当时pending状态；fixture明确synthetic。
- [ ] 专用crypto/WAL/安装锚/恢复授权及真实原生收件另行实施，不能用物理文件层、主机测试或本页批准代替。

Android默认backend与显式JVM测试backend、iOS当前App工厂与显式macOS测试上下文分开报告。文件sync只确认API返回与准确读回，不授予硬件断电保证。异常现场保留，错误/摘要不输出私有路径、URL、账号、token或原始bytes。
