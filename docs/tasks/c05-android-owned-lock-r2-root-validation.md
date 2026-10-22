# Android Inbox：owned lock handle 原生验收

2026-10-20。独立 R2 修复 WorkerClient 构造失败时的服务清理；Root 同类旧红→新十项绿。私有探针仅观测 Files 实际持有的句柄，不替换生产锁实现。APK 经真实十条 SDK 命令构建，实际 DEX、源码、签名及资源对齐已独验，未修改 Root 生产代码。

- [x] 新 AppID `com.foundation.c05.s3.ownedlock.r1`，实际 UID10165；一次安装、一次 OL00、一次 OL01。
- [x] OL01 实际原生报告 PASS，2,160ms/11 项断言；同一实际句柄关闭前有效、关闭后无效，独立进程同类 FileChannel 记录锁从 busy 转为取得，并完成真实默认 Journal 提交。
- [x] 原驱动 636 次调用后因正常 single-top stderr 警告停止 UNKNOWN；没有重发 intent、重装或改变历史结果。
- [x] 后续严格只读采集 454 次调用/8.55 秒，完整 services 输出证明目标 service 不存在；worker 保持同一缓存进程身份。旧 24 个应用的安装及控制证据保持。
- [x] Root 与独立审查均核验原始调用、原生报告、已知句柄证明和晚采集边界。3,871 文件及库存归档，排除私有签名目录。
- [ ] 原驱动 20 秒内完整收集门禁未通过；晚采集不升级原流程。
- [ ] 此证明仅涵盖已知 Files 所有句柄，不证明整个进程 FD 表关闭。
- [ ] 旧 N11 仍为 FAIL/stopped，FD01/FD02 仍为 UNKNOWN；N12 未派发，完整 ART Journal/Store/Ingress/Session 尚未完成。

[实际 Root 验收](../../artifacts/p1-c05-owned-lock-r2-actual-root-validation-r1/validation.json) · [已知句柄证明](../../artifacts/p1-c05-owned-lock-r2-native-proof-root-r1/validation.json) · [冻结回执](../../artifacts/p1-c05-owned-lock-r2-root-freeze-validation.json)

归档 SHA256 `6258afa90084a53ad26a1071d96a5c626181841a68d1df25dfcdcc28bf067afd`。APK SHA256 `c5c0dde4b04d1b80cc3b29f388650c4f09837466f2e380a565b87451508ed053`。
