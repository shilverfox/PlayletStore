# 鸿蒙 HUKS 首次安装与冷启动修复验证

接续当前状态（2026-10-18）：H18 ForEach 及状态依赖修复后，主工程当前同包首次/冷启动已进入 RN；本页 hasKeyItem 修复保留。H20 credential 自检另有 WRITE_0 UNKNOWN，与此前 Boot 密钥不存在问题分开定位，不登记完整安全存储已通过。见 [新主包证据](../../artifacts/p1-harmony-safearea-huks-device-root-r2/validation.json)。

日期：2026-10-18。修复已随 H18 R2 同源构建和总控验收合入，统一 CI r19通过；主工程 H18 设备启动另有 ForEach key 异常，尚未通过。

- [x] 独立诊断包 r1 的真实 API23 运行定位：首次 Boot 查询不存在的密钥，在 `missing-ledger-key-check` 阶段抛出 `12000011`，进入原生恢复页。
- [x] 核验固定 SDK：`hasKeyItem` 自 API11 提供，满足项目最低 API12。它在不存在时返回 false；原 `isKeyItemExist` 会通过错误码报告不存在。[华为官方说明](https://developer.huawei.com/consumer/cn/doc/harmonyos-center-guides/faqs-universal-keystore-12-0000002592784278)。
- [x] 候选仅把 seal provider 的三处查询改为 `hasKeyItem`；未增加 catch-all，不将 IPC、权限、存储或其他查询错误当成不存在。真实语义 stub 回归九种错误均不生成密钥，连同原 Boot/seal 测试 2/2 通过。
- [x] 新独立包 `com.playlet.foundation.harmony.bootprobe.r2` 在同一设备实际安装、首次启动与 force-stop 后冷启动通过；PID 分别为 24673、24738，Boot 两次均 `reason=normal / recovery=false`，真实 RN 页面文字可读，图片 onLoad 和自定义字体显示可见。
- [x] 冷启动经原生现有路径验证持久化认证账本；没有导出密钥、改签名策略或绕过恢复守卫。
- [x] 主工程 H18 R2 已合入修复，重生成 runtime baseline/Metro/HAP，24 个作者路径独立验收通过。
- [ ] 正式多 bundle、后台准入、mounted-ready/健康提交及生产发布，仍需 H18/H19 后续验收。

首次/冷启和图片字体是诊断变体的真实运行证据，不能当作主工程 H18 已运行通过。官方读取已安装 HAP 的命令被系统权限拒绝，未绕过；安装前包 SHA、官方安装成功回执、应用 metadata 和截图均已保存。此前 H17 冷启动窗口 IPC 超时没有因此被证明已解决。

[Root 验证记录](../../artifacts/p1-harmony-huks-existence-root-r1/validation.json) · [首次启动日志](../../artifacts/p1-harmony-huks-existence-root-r1/first-start-own-probe-hilog.stdout) · [冷启动日志](../../artifacts/p1-harmony-huks-existence-root-r1/cold-start-own-probe-hilog.stdout) · [冷启动截图](../../artifacts/p1-harmony-huks-existence-root-r1/cold-start.jpeg)。
