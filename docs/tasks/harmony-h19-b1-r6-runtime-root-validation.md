# 鸿蒙 H19 B1：R6 SDK 与实际绘制观测验收

2026-10-20。R5 的操作按钮因未跟踪状态持续禁用，原故障安装 UID20020081 保留。R6 仅修复响应式可用状态并使用独立 AppID；Root 核验 1,041 输入、精确五文件差异，其余 1,036 项不变。该候选仍为私有观测探针，未合入生产。

- [x] 新目录单次真实双 ABI SDK 构建通过（138.23 秒）；实际 LTO 对象、真实头文件依赖、最终 ELF 链接及生成的响应式 ArkTS 已独验。
- [x] HAP 82,857,822 字节，58 成员：15 raw、20 ELF、1 ABC；SHA256 `a4b750756b11754ac6e742843f26bfb60ceac9661b5d59b10bf0ec7850a7335f`。
- [x] 同一 owned API23 模拟器，新 AppID `.h19b1drawprobe.r2` 单次安装/启动，实际 UID20020082/PID22013；五个既有应用初末安装元数据一致。
- [x] D1：真实 A/B 根对象各注册并收到一次 draw callback，随后 drawn；文字与图片在截图中可见。
- [x] D4：四条路由关闭，两个 layout 和两个 draw 注销均真实返回成功；MAIN 上 inFlight/posted 为 0 的 drained 早于实际 surface stop、destroy、reload。
- [x] D2：仅 A 存在时，只收到 A 回调；reserve 后 30,004ms 拒绝并排空，无完整双根 drawn。
- [x] D3：已有 A 部分回调后，更换同 nativeID 的真实对象，accessibilityId 350→353，slot 293 不变；4,668ms 即拒绝，早于固定到期。追加 B 后未重新接纳或 drawn。
- [x] D5：正式入口只有六条实际事件，formal-refused 之前无 slot/register；无正式授权。
- [x] Root 纯文件重放与独立审查通过；独审 872 条证据断言包含 542 次 SHA 核验，并非 872 个设备测试。
- [ ] D3 旧 A129 仅有 route-closed；组件过期分支没有实际 unregister-draw 事件，也未独立观察 dispose 完成，不能把 D4 的显式注销结论套用到 D3。
- [ ] installed HAP 读回被权限拒绝，未取得字节。安装输入的冻结 SHA 已验证，但未验证设备安装文件 SHA；没有重试或改变权限。
- [ ] 正式签名 Plan/有效期/资源授权、Boot、业务健康与失败 outbox，以及真机矩阵。

D2/D3/D5 的 `failed=true` 和 error 是被验证的预期拒绝，原始报告保留。draw callback 与截图可见不授予 pixel health 或业务健康。正式执行、SignedPlan、内部发布配置仍关闭。

[Root 运行证据](../../artifacts/p1-harmony-h19b1draw-r6-runtime-root-validation-r1/validation.json) · [Root 冻结回执](../../artifacts/p1-harmony-h19b1draw-r6-root-freeze-validation.json) · [独立运行审查](../../artifacts/p1-harmony-h19b1draw-r6-root-frozen/runtime-independent/REVIEW.md) · [独立 SDK 审查](../../artifacts/p1-harmony-h19b1draw-r6-root-frozen/sdk-independent/REVIEW.md)

完整归档含 1,982 证据文件及库存，SHA256 `a15a185346ac89d2f85286a4cd6b9e84546e16189f0a59cd61c2eab8bc508dce`。不包含公开依赖缓存或任何签名私钥。
