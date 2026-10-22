# C05 Android Inbox Files：G/L独立验收

后续补充：三owned包准确核对安装APK SHA后卸载，自启5558关闭并由Root只读确认断开，[清理报告](../../artifacts/p1-c05-root-appuid-ngl-cleanup-r1-validation.json)。以下pending保留原冻结时状态。

- [x] 同批冻结APK未重建，原N证据与六生产TU SHA不变。G/L候选231成员逐字节回读、Root独立APK签名、UI XML/dumpsys和目视截图核验，现场两份run-as原始JSON与冻结bytes一致。
- [x] G实际UID10142/PID2980，23条命名断言：12个坏物理现场拒绝、prepare-only读取和六mutation拒绝、逃逸/跨线程/重入拒绝及main FD观察。
- [x] L main3089/worker3114，同UID10143，真实non-exported remote Service跨进程锁；3条命名断言通过。800/3500ms nominal持锁实验分别观察acquired/Blocked，main elapsed832/3503ms，随后main lease可复用。
- [x] N四阶段40条与本次两阶段26条分列，共66条命名断言；400次FD循环另计迭代。
- [ ] 不据entered消息证明worker已开始等锁，也不据main elapsed推导精确worker timeout；没有测worker FD。G/L总FD增长和canonical过滤限制保留。
- [ ] 未覆盖hardlink/owner/gid/内部inode race、真实ENOSPC/EINTR/fsync故障；fixture为synthetic，不授crypto/WAL/OS投递/Session/Host授权。
- [ ] 三个owned包和自启5558仍保留；Root冻结后执行精确清理，结果单独补充。

原始范围见[候选结果](../../artifacts/p1-c05-android-inbox-appuid-r188fa5ccf4a3/GL-results.md)，独立验收脚本见[归档核验](../../artifacts/c05-root-appuid-gl-r1-acceptance.py)。
