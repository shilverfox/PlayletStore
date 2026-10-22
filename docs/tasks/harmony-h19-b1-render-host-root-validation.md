# 鸿蒙 H19 B1：原生渲染适配器 host 复验

最新结论（2026-10-20）：R6私有探针实际SDK与D1—D5观测运行已独验归档，见[完整范围与未关闭门禁](harmony-h19-b1-r6-runtime-root-validation.md)。下方R5按钮禁用和R6等待SDK是各自历史截点，不覆盖最新结果。正式签名执行、业务健康与outbox仍待。

最新运行截点（2026-10-20）：R5 观测 HAP 已实际单次安装/启动为 UID20020081，RN 页面可见；两轮真实截图与 View 树确认五个操作按钮持续禁用，D1—D5 未执行，绘制/回收尚未通过。原故障安装保留。新 R6 私有候选通过 Root 精确五文件 delta、其余1036输入不变及 7 项 UI/19 项 helper 主机独验；四处 AppID literal 改为独立 `.r2`，正式门禁不变，尚待新 SDK 和运行复验。[实际运行证据](../../artifacts/p1-harmony-h19b1draw-r5-device-root-freeze-validation.json) · [R6源码验收](../../artifacts/p1-harmony-h19b1draw-r6-source-root-validation-r1/validation.json)。


2026-10-20 增量：私有观测探针只启用 observation fixture，不合入生产 AppID/门禁。旧r4 SDK的两处 ArkTS 对象类型错误已保留；r5显式类型修订经Root19 host/严格类型、新目录一次双ABI SDK（185.17s）、actual LTO对象/真实SDK依赖/ELF链接及HAP58成员（15raw/20ELF/1ABC）独验通过。HAP SHA cee778126c33d72a9fac0edb37c87ebd884b9ea116a6afe5257fb44ef8756e8f。正式准入、业务健康与像素均未开放；尚未安装运行此探针，draw callback不等于像素健康。[Root验收归档](../../artifacts/p1-harmony-h19b1draw-r5-root-freeze-validation.json)。


当前 R4 的真实 SDK 编译与产物验收已通过：基于 Root r28 的新私有工程，主包和全部模块 Metro 均通过，唯一官方 SDK 构建 exit0（135.49 秒）。Root 独立核验了 arm64-v8a/x86_64 的实际编译命令、真实 RNOH/ArkUI 头文件依赖、LTO 对象与原生库链接，以及 HAP 的 58 个成员（15 raw、20 ELF、1 ABC）。正式执行、原生签名 Plan 授权与观测夹具仍关闭；运行标识尚未固定到配置，此 HAP 仅用于构建验收，设备真实绘制尚待。

- [x] R4 显式 `folly::dynamic body` 修复通过实际 SDK；真实 ObjectMaker host 端口可复现旧代码 5 个错误，新 core56/adapter7 与 sanitizer、额外组合例通过。
- [x] Root 核验当前私有 1,038 输入及生产 1,034 输入未变；91 份最终证据逐份校验并复制。
- [x] 新构建 HAP SHA256：`21004ca1e449049d1ba0d23912d3be6dcf325cead7fbda5e355687cc90752799`；原 R3 SDK 失败证据完整保留。
- [x] 宽范围 host 扫描的原 264 通过/2 失败保留。R5 仅修正 AppStore 的固定首项断言，Root 实跑 4/4、正常集合 265/265；手动 debug fixture 脚本缺少必需输入，仍不计功能通过。已精确合入 13 个适配作者及一个测试作者，其余 1,024 个既有输入不变，完整 CI r29 通过。
- [ ] 设备实际对象树、draw/时钟/MAIN drain，以及完整签名 Plan/健康/outbox 验收。

[Root 原生编译与链接](../../artifacts/p1-harmony-h19-b1-r4-native-root-validation-r1/validation.json)、[Root HAP 与标识重算](../../artifacts/p1-harmony-h19-b1-r4-hap-root-validation-r1/validation.json)、[最终证据复制回执](../../artifacts/p1-harmony-h19-b1-r4-sdk-evidence-root-r1/root-copy-receipt.json)。

合入证据：[Root 精确整合](../../artifacts/p1-harmony-h19-b1-root-integration-r1/integration.json)、[合入后完整 CI](../../artifacts/p1-harmony-h19-b1-root-integration-r1/post-merge-ci.json)、[SDK 冻结归档回执](../../artifacts/p1-harmony-h19-b1-r4-sdk-root-freeze-validation.json)。

以下保留 R3 及 R4 构建前的历史截点，不覆盖上述当前结论。

最新实际 SDK 截点：基于 Root r28 的 1,038 输入新私有工程，主包和全部模块 Metro 均通过；唯一官方 SDK 构建约 609.7 秒后返回 255。实际 x86_64 编译启用 `FOUNDATION_RELEASE_RNOH_ADAPTER=1`，没有 host ports，真实 Folly 头文件暴露 `auto body` 推导为 `ObjectMaker`，后续下标与转换失败。ArkTS 完成不代表原生编译成功；当前没有 HAP、双 ABI 编译通过或成功 runtime baseline 结论。旧 host 端口将此创建器简化为 dynamic，遗漏该差异；R4 已将该处改为显式 `folly::dynamic body`，并修正 host 端口以保留真实 ObjectMaker 的类型约束；独立重跑旧代码准确得到 5 个错误，新 core 56、adapter 7、sanitizer 与组合例均通过，无新增 P1/P2。新私有工程已通过 Root 源与公开依赖核验及两步 Metro，正在执行唯一一次真实 SDK 双 ABI 复验；尚不记为 SDK 通过。Root 已独验 36 份原始证据与全部 1,038 输入未漂移，见[实际失败回执](../../artifacts/p1-harmony-h19-b1-sdk-failure-root-validation-r1/root-validation.json)。下文保留 R3 的有限 host 验收。

2026-10-18。候选仍在私有目录，尚未合入 Root。R3 修复了独立评审在 R2 发现的 P1：注册后出现可恢复的节点异常，同时取消注册失败时，旧实现可能丢失未知清理状态和在途回调，并误把 Binding 包装对象销毁当作实际原生组件销毁。

- [x] 候选精确 13 作者；R3 相对 R2 仅三处 C++/host 支持文件变化。原 R2 源码、失败报告均保留。
- [x] 保留失败端口、实际组件弱引用、router flight 和 MAIN 排队任务；清理未知时禁止重绑与成功 drained ACK，保留首个业务错误。清理完整且无在途任务的合法 retry 保留。
- [x] 独立安全解包及源码身份核验通过。实际 production adapter 类体通过显式底层 host 端口编译执行，而非另写一套 handler。
- [x] 独立 core 56、adapter 7、ASan/UBSan 56+7 均通过；独立额外 unknown+worker flight+MAIN timer 组合例也通过。
- [x] 原 R2 仅接入相同 host 测试接缝后准确复现 3 pass/4 fail，证明新测试区分该修复；模拟 OHOS 与 host 端口组合被显式编译 guard 拒绝。
- [x] Root 校验并复制 19 个独立评审证据文件，原 manifest 与报告 SHA 均一致。
- [ ] 完整实际 SDK/RNOH/ArkUI 分支编译、链接、ABI 与设备回调/原生对象树/实际 draw/时钟/MAIN drain 验收。
- [ ] 完整签名 Plan/资源/有效期/最终原生提交，以及 Boot/health/失败 outbox。

[独立报告](../../artifacts/p1-harmony-h19-b1-independent-review-r3/REVIEW-R3.md)、[Root 证据复制回执](../../artifacts/p1-harmony-h19-b1-independent-review-r3/root-copy-receipt.json)。此结果只关闭本次 source/host 范围的 P1。host 替代对象不能证明真实绘制；绘制回调也不等于像素呈现或业务健康。ArkTS formal、C++ signed-plan 和 native observation fixture 三个门禁仍为 false。

R4 复验依据：[独立评审](/private/tmp/b1-h19-r4-peer-ikyevd8s/REVIEW.md)、[Root 构建范围](../../artifacts/p1-harmony-h19-b1-r4-sdk-root-scope-r1/scope.json)。原 R3 SDK 失败保留，R4 尚未合入生产。
