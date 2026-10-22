# iOS S2：标准 Xcode Simulator 构建与权限核验

2026-10-20。独立 AppID 为 `com.foundation.c05.ios.s2probe.r3`。本轮使用 Xcode 正常的 Simulator 本地 ad-hoc 打包流程，未手工追加 Mach-O section、重签旧应用、创建描述文件或操作开发者账户。此前 R2/R3/R4 的失败记录均保留。

- [x] Source40、75份公开输入、22个未改生产原生输入及默认 EnabledNO 经主控和独审核验；主控新目录9项静态和13项报告合同测试通过。
- [x] 新目录单次实际 Xcode 构建成功，耗时4.665秒；源码40项未变，自有进程组已退出。
- [x] 主控独立重算六个实际架构 slice 的430个代码页、全部声明的 special slot 和资源封装；签名后的原生 section 与实际 thin link 相同。
- [x] 主程序和 preview 的两个架构均包含准确的模拟 iOS 三项权限 XML/DER section；debug dylib 不含这两个 section，实际链接命令与布局一致。
- [x] 实际宿主签名主程序 XML/DER 为 `{}`，两个 dylib 没有宿主权限 slot。六个 CMS wrapper 均仅8字节，没有 CMS SignedData。
- [x] 独审确认完整双架构 Swift/链接闭合，9条官方只读签名检查全部成功；主控已核对173份独审证据并形成最终产物接受回执。
- [x] 新控制器经Root和独审各33项host通过；实际新实例单次安装/启动成功，21条命令闭合，原33实例最终保护通过。
- [ ] 实际初始化返回`E_PROBE_CPP_UNKNOWN`并停止。预检-25300及namespace0均在初始化前，不代表无部分写入或初始化成功；cold/fault未执行。下一步仅补探针安全异常分类。

原 false SDK 计划将宿主权限精确预期为 `com.apple.security.get-task-allow=true`，实际 Xcode 输出为空，差异单列保留。主控提出新产物合同仅接受本次准确空字典及上述准确 section 布局，独立审查已接受该明确差异，最终产物回执绑定本次源码、SDK和全部字节；没有通过修改产物补齐原预期。`get-task-allow` 未注入的完整内部因果尚未证明。

本地 ad-hoc 构建、模拟权限中的 Team 字符串，以及此前真实 CMS 证书验证分别属于不同证据范围。本轮不提供真实开发证书、描述文件、真机或正式发布资格结论。

[主控源码核验](../../artifacts/p1-c05-ios-s2-r5-source-root-r1/validation.json) · [实际 SDK 回执](../../artifacts/p1-c05-ios-s2-r5-sdk-root-r1/result.json) · [主控纯文件产物核验](../../artifacts/p1-c05-ios-s2-r5-artifact-root-r1/validation.json) · [此前失败与 AMFI 原因](c05-ios-s2-signed-r3-root-validation.md)

[最终产物接受回执](../../artifacts/p1-c05-ios-s2-r5-artifact-root-acceptance-r1/validation.json) · [独立产物回执](../../artifacts/p1-c05-ios-s2-r5-artifact-root-acceptance-r1/independent/runtime-artifact-peer-receipt.json)。两份回执均明确 runtime 未通过，不能替代运行结果。

[本轮实际运行结果](../../artifacts/p1-c05-ios-s2-r5-runtime-root-r1/root-outcome.json)。新实例`B8A74759-BF9D-4602-8FF5-F059E476480B`及失败现场保留，没有重签、重跑或清理。

本轮565份证据已冻结并逐字节重读，归档SHA256 `d355f1d98d3f8f36330b7d87701e6677ac6417b1da503642f8a44040ab86fe31`，见[冻结回执](../../artifacts/p1-c05-ios-s2-xcode-r5-root-freeze-validation.json)。
