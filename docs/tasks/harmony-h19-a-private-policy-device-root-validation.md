# 鸿蒙 H19 A：私有策略探针设备验收

最新 r3 设备验收已通过。Root r28 精确 1,034 基线加六个私有作者，官方双 ABI HAP 经 Root 独验后，仅新安装 `com.playlet.foundation.harmony.h19acontrolprobe.r3`，UID 20020080。首进程 PID 18953 的一次 seed 通过 13 项；只停止本探针一次，同安装冷启动到 PID 18987，一次 cold 通过 AppInfo 稳定、禁用模块拒绝和原生私有 MAC 恢复三项。两次实际 Security TM 空字符串/abc 标准摘要及 P256 检查均通过，六个固定阶段日志完整。安装 fingerprint、revision11 和 authorityDigest 前后相同；Main、r1/r2 的 UID/安装记录保留。Root 已查看首屏、seed 和 cold 截图。

- [x] r3 官方 SDK 两次构建及实际固定点；HAP `74e817ca82c99d6820e8896eb57d1b4f10d81df41fb49a6afa456dcb97a425d4`。
- [x] Root 安全解包 1,035+1 输入、精确六作者/1,029 只读输入、实际 16 rawfile/20 ELF/ABC、编译后的空编码与空 update 分支、JS 六阶段、实际 R/fp 与公开签名八向量独验。
- [x] 新 UID 首进程 13 项、同安装新 PID 冷进程三项通过；无重装、清数据或 reseed。
- [x] r1 冷失败、r2 seed 失败原记录保留；新成功不改写旧尝试，也不唯一证明旧 generic 错误的原生原因。
- [ ] 原生绘制、完整 signed Plan、Boot/health/outbox、真机与正式执行继续待验；未声明硬件安全等级或整个私有目录合法旧状态重放保护。

当前证据：[r3 SDK Root 独验](../../artifacts/p1-harmony-h19-policy-r3-sdk-root-validation-r1/validation.json)、[实际 seed/cold](../../artifacts/p1-harmony-h19-policy-r3-device-root-r1/validation.json)、[截图及实际阶段审查](../../artifacts/p1-harmony-h19-policy-r3-device-root-r1/root-visual-and-stage-review.json)。后续 r2/r1 段落是历史截点，保留当时失败与待验状态。

最新 r2 截点：Root 独验通过 1,035 输入、六个私有作者、1,029 未改 Root 输入，官方双 ABI HAP、16 rawfile/20 ELF/ABC、实际 JS→Security TM 空字符串/abc 调用位置与八个公开签名向量。新应用 `com.playlet.foundation.harmony.h19acontrolprobe.r2` 安装为 UID 20020079、PID 16719，基础启动通过；首次 seed 仅点击一次，实际返回 `FAIL E_DIAGNOSTIC`，没有观察到 H19A_POLICY 阶段标记。未执行 cold、重试或替换旧包。生产空 UTF8 编码是待验证原因，当前错误不足以确定失败阶段。见 [r2 SDK 独验](../../artifacts/p1-harmony-h19-policy-r2-sdk-root-validation-r1/validation.json)与[r2 部分失败回执](../../artifacts/p1-harmony-h19-policy-r2-device-root-r1/partial-validation.json)。下文保留 r1 历史验收范围。

2026-10-18。此专项使用独立 applicationId，不把诊断逻辑合入 Main。官方 API23/aarch64 模拟器上的首进程验证已通过；同安装冷进程在探针身份预检处失败，尚未进入私有策略恢复。因此目前只接受首进程结果，冷恢复保持待验。

- [x] Root 安全解包并逐项核验源码 1,033 输入、精确六个私有作者、其余 1,027 输入、实际 HAP 的 16 rawfile/20 ELF/ABC，以及重新计算的 runtime 构建标识。官方 SDK 第一次 ArkTS 类型错误保留，修正同一作者后 bootstrap/final 构建成功。
- [x] 独立安装 `com.playlet.foundation.harmony.h19acontrolprobe.r1`，UID 20020078。首进程 PID 17177，仅点击一次 seed，实际返回 SEED_COMPLETE；Main 与旧应用数据保留。
- [x] 实际 AppInfo.getInfo 连续读取稳定；原生 CryptoFramework 与现有 Security TM 的 P256 合法/错误签名检查通过；真实私有 HUKS 认证的策略 revision10→11 发布通过。
- [x] 首进程 13 项检查全部通过：AppInfo 稳定、原生及 TM P256、私有 HUKS 发布、坏签名保留缓存、低 revision、等 revision 异内容、错 audience、受保护模块、过期策略、禁用新入口、路径穿越、通用/私有根隔离、复制通用 MAC 到私有目录拒绝。
- [x] 仅停止此 r1 探针一次，确认旧 PID 消失；同 UID/安装记录冷启动至 PID 17250，无重装、清数据或 reseed。
- [ ] 冷按钮唯一一次返回 `E_PROBE_COLD_APP_INFO`，日志停在 JOURNAL_GUARD，未到 APP_INFO 或 authorityStore.restore。没有实际 AppInfo 冷持久化或 HUKS authority 冷恢复通过结论。
- [x] 定位探针的零字节锁文件摘要辅助函数调用了空 updateSync。官方开源调用链与严格 host 端口反例支持该原因；旧商业系统错误被 catch 抹去，不能声称已捕获其具体原生错误码。
- [x] 新 r2 私有候选跳过零字节 update、仍调用 digest，并增加有界冷检查阶段日志。旧源码严格 host 反例 11 pass/6 fail，新候选 18/18；不是设备通过。
- [x] 同时发现生产 Security.sha256 对空字符串有相同边界问题，已精确三作者修复并经 Root 独立验收；见[摘要专项](harmony-security-digest-root-validation.md)。
- [x] r2 已基于 Root r27 重建并完成 SDK 独验；新 applicationId 首次 seed 的失败现场和日志已保存。
- [ ] 修复生产空编码边界，补齐前置摘要检查的有界阶段诊断；再以新 applicationId 验真实 TM 标准摘要、seed 与同安装 cold，保留 r1/r2 失败现场。
- [ ] B 原生绘制、C Boot/持久取消/outbox、独立完整 release/spec/artifact 签名准入、真机与正式执行仍待。

HAP SHA256：`4c3d86498f494821308efa7ad46cc4cdcb57b84d3cb64f4347938b2d38ea84e5`。runtime 构建输入标识 `harmony:sha256:e6adbdd303b4f8fb9453967f9d8e45e200ccae8b525859ff69634f3e3206d398`。公共 fixture 只有 SPKI 和签名内容，签名私钥留在外部私有目录，未进入源码包/HAP/公开归档。

证据：[Root SDK 独验](../../artifacts/p1-harmony-h19-a-native-policy-probe-sdk-root-r1/validation.json)、[实际设备部分验收](../../artifacts/p1-harmony-h19-a-native-policy-device-root-r1/partial-validation.json)、[r2 host 修复](../../artifacts/p1-harmony-h19-a-native-policy-probe-host-r2/HANDOFF.md)。

安装 ID 日志只含运行范围内摘要；HUKS 结论来自模拟器，不包含硬件安全等级或完整私有目录合法旧状态重放的防回滚保证。Main 默认配置与原生正式执行门禁仍关闭。旧 r1 的按钮、数据、密钥和失败报告不得通过重试改写为成功。
