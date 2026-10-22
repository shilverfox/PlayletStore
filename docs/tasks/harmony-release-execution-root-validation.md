# H18：鸿蒙正式执行基元验收

接续当前状态（2026-10-18）：H19 A SDK兼容版和 AppInfo 锁修复已合入 CI r26。Root R6 双 ABI HAP 的 API23 同包首次/冷启动、RN/图片字体、网络、Files/元数据、HUKS 0/1KiB/64KiB 与超限拒绝、OS锁竞争及同进程前后台恢复均通过；原 WRITE_0 和 OS lock 失败已修复复验。正式多模块、原生绘制与全局健康提交、完整原生签名准入仍未完成，正式执行继续关闭。见[R6验收](harmony-app-info-lock-root-validation.md)。下文R2/R3/R4过程保留当时范围。

当前截点（2026-10-18）：R3 三作者与 R4 一作者已分别独立核验合入，H20 十一作者已合入；正在以当前 1,018 输入创建新目录，统一生成 Metro/运行时身份/双 ABI HAP。

- [x] R3 Root 核对 552 份源码、3 作者、549 个既有输入，独立恢复正式资源并编译主机桥，165/165、0 skip 通过；实际双 ABI HAP 与编译后的 ArkTS 标识核验通过。
- [x] R3 实际更新安装成功，PID7870 保持运行，设备日志确认 `release/base.bundle.js` 执行成功；原 R2 的进程崩溃未复现。
- [ ] R3 首次启动及一次可见 Retry 操作后，画面仍停在 native starting 分支，没有 RN 页面。不能把进程存活或 bundle 执行记为完整运行通过。
- [x] R4 仅修改内层条件为始终读取受观察的 `presentationEpoch`；raw RNInstance 与严格原生对象 guard 保持。Root 独立核验实际 R3 SDK 产物及新旧条件 getter 读取，修复已合入；设备因果与新包运行仍待。
- [x] [H20 安全存储和可观察诊断界面](harmony-secure-storage-diagnostics-root-validation.md)已独立测试并合入，不能使用旧 HAP 冒充新界面。
- [x] 当前整合源码统一 CI r21通过：1,018 输入一致、Node 1,131 pass / 718 skip / 0 fail，七组 React 与类型/lint通过。
- [ ] 新包首次/冷启动、真实 HUKS 64KiB 与网络操作结果。
- [ ] 正式远程两模块、资源、实例替换及 [H19 原生生命周期、完整健康准入与上报](harmony-release-h19-admission.md)。现有 Boot 的布尔 healthy 入口仍需整体硬化。

[Root R3 完整测试](../../artifacts/p1-harmony-h18-root-validation-r3/all-tests.log) · [R3 设备现场](../../artifacts/p1-harmony-h18-device-smoke-root-r2/first-start-review.json) · [R4 精确合入](../../artifacts/p1-harmony-h18-root-validation-r4/source-merge-validation.json)。

以下为 R2 历史冻结验收，保留当时证据范围。


日期：2026-10-18。24 项改动已合入，原生 owner、正式 Metro base/A/B、资源校验与取消对账属于本片；完整设备运行尚未通过。

- [x] Root 独立核验 552 个源码成员、24 作者与 528 个未改输入；另一个新目录从冻结 HAP 恢复公共资源、独立编译 C++ 主机桥，实际 164/164、0 skip 通过。
- [x] HAP 的主/正式 Metro policy AST、包内生成资源与双 ABI ELF 独立核验；默认正式发布仍关闭。
- [x] 两轮 Root 反例修复：等待 Boot 时关闭不再启动 JS；并发关闭共享同一 Promise、drain 和 SDK destroy，失败保留 closed owner。
- [x] Boot HUKS 查询修复已合入；独立诊断包首次/冷启、RN 图片字体通过，证据与本 H18 包分别统计。
- [x] 合入后的统一 CI r19 通过，1,007 个输入无漂移。
- [ ] 当前 H18 HAP 实际运行失败：官方安装更新成功，但 PID17826 因 `E_STALE_REALM` 在 `Index.ets` 的 ForEach key 函数中抛出，系统按 JS_ERROR 终止进程。R3 修复正在独立候选推进，尚不能登记 H18 设备运行通过。
- [ ] 正式远程两模块、资源、实例替换及冷启动设备验收。
- [ ] [H19 原生生命周期、完整健康准入与上报](harmony-release-h19-admission.md)。现有 FoundationBoot 仍暴露 `markRelease(..., healthy:boolean)`，不能宣称整个包已禁止 caller 布尔健康绕过。

[Root 独立测试与 HAP 核验](../../artifacts/p1-harmony-h18-root-validation-r2/validation.json) · [精确合入](../../artifacts/p1-harmony-h18-root-validation-r2/source-merge-validation.json) · [设备启动与失败记录](../../artifacts/p1-harmony-h18-device-smoke-root-r1/installation-and-start.json) · [精确 PID 日志](../../artifacts/p1-harmony-h18-device-smoke-root-r1/first-start-app-17826-hilog.stdout)。
