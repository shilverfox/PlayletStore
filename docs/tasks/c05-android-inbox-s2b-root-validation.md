# Android Inbox S2b：Root 合入与验收

日期：2026-10-18。仅初始化及中断恢复，不提供普通 WAL、OS 收件入口、当前状态证明、Session 或 Host ready。

- [x] 独立核验候选归档 48 个文件、22 个 Root 前置输入、11 个精确作者路径及 before/after SHA；3 个修改前文件另存。
- [x] 从归档提取到新的临时目录，Root 实际复测 8/8，0 skip：277 项初始化/故障断言、245 个效果切点（191 必须恢复，54 必须拒绝且保留现场），真实双 JVM 文件锁及 13 个完整生产 TU SDK36 编译。
- [x] existing-only Files 回归 127 项中，126 项保持原合同；1 项并发合同明确调整为同进程第二 owner 立即拒绝、退出后可重试。共享原子 owner gate 防止关闭第二个同 inode FD 意外释放 POSIX 进程锁，跨进程仍由真实 OS 锁协调。
- [x] 11 个作者路径已合入；Root 完整宿主 `:app:compileReleaseKotlin` 成功（27 秒，189 tasks）。
- [x] 合入后统一本地 CI r15 通过：969 输入无漂移，Node 971 pass / 686 skip / 0 fail；6 组 React 及类型/lint 通过。5 个新增 opt-in 项在默认 CI 中跳过，以上独立 8 项实际执行单列，不能重复充算。
- [x] Root 独立读取 17 个实际安装 APK 与 19 份原生报告：normal/cold/locks 和 14 项异常拒绝共 17 PASS；实际 API34 ART/AndroidKeyStore（securityLevel=0），冷启动 keys/身份/盘面保持，真实不同 PID 同 UID 的 OS 锁通过。
- [ ] hardlink 的 ART nlink guard 仍未通过：原夹具与新独立包两次尝试失败，后者跨路径/同 canonical 父目录均 errno13/EACCES，未形成 nlink2、未调用被测拒绝。精确 PID/UID 日志仅记录 2 条 SELinux link 拒绝安全类别；不绕过、不重试。
- [x] 17 个包、数据及 owned AVD 保留；本次 Root 仅只读复核，89 文件及安装前 APK/源码证据已冻结。[ART 实际验收记录](../../artifacts/p1-c05-root-s2b-art-final-r2/validation.json)。
- [ ] S3 普通状态写入/WAL、S4 原生收件接线及完整 C05 验收。

协议通过固定 bootstrap → inbox 锁序、OS 保护的 INTENT/BOUND/COMPLETE、认证 binding 与精确初始磁盘事实共同恢复；已有正式或临时 binding 后禁止再造 AES/AUTH key；已完成安装缺少文件必须拒绝，不自动重建。`BootstrapComplete` 只证明初始事实，未来活跃账本更新后不得用该初始化接口代替当前状态认证。

[Root 验收记录](../../artifacts/p1-c05-root-android-s2b-r1/validation.json) · [原始独立复测](../../artifacts/p1-c05-root-android-s2b-r1/portable-tests.log) · [完整宿主编译](../../artifacts/p1-c05-root-android-s2b-r1/full-host-kotlin.log) · [实现范围](c05-android-inbox-s2b-implementation-scope.md)。
