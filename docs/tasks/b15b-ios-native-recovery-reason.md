# B15b iOS 原生恢复页原因展示修复

本片只修原生 Recovery 的展示及真实 native snapshot 传递。此前 Root 的未签名默认包实际进入 Recovery/Retry disabled，但页面一律声称连续启动失败；随后本地签名包实际进入 RN，不能将早期现象直接诊断为已捕获的 Keychain OSStatus。

## 改动

- `FoundationBoot.h` 保留旧 recovery API，新增 `recoveryController(snapshot:retry:)`。
- `AppDelegade.swift` 在原 `showNativeRecovery` 传递现真实 `bootSnapshot`。
- `FoundationBoot.mm` 仅新增 presentation 函数与展示重载：`incomplete-startup`、`storage-unavailable` 对应固定文案，未知/错误类型为保守通用文案；不回显 exception、路径、账户或任意输入。增加不可重试的说明和原生 AX identifiers。
- 改为“Module startup is paused”，不再无条件声称从未执行过RN（reload后可能不成立）。

retry资格仍来源于原 `BootMemory!=nil`，传入reason不能授权；原Boot阈值、读写/密钥/账本格式、重试判断和重试操作均不变。旧 API wrapper 使用未知原因的安全展示，不将调用方输入作为恢复权限。没有改 Session、Host、provider、wire、CI或模块工具。

## 验证

本轮实际 **20/20，0 skip**：

1. `FOUNDATION_IOS_RECOVERY_REASON_TESTS=1 node --test packages/foundation-native-metadata/ios-native-recovery-reason.test.mjs`：3/3。执行准确生产 presentation，12种native输入×2个实际native可重试布尔共24组合；错误/秘密样本不进入输出；逐段比较修前Boot核心完全相同；实际生产 AppDelegate 与全部 Swift 源使用真实 SDK/Pods、真实Xcode参数进行 arm64/x86_64 typecheck。首次测试选到重复SwiftDriver日志和未创建新session缓存文件的失败分别保留，修的是验证工具，不是生产逻辑。
2. `FOUNDATION_IOS_CANDIDATE_GATE_TU_TESTS=1 node --test packages/foundation-native-metadata/ios-candidate-enrollment-gate-tu.test.mjs`：完整 FoundationBoot.mm/FoundationSession.mm 双架构对象编译4/4；真实 SDK/React/Pods。
3. `FOUNDATION_IOS_CANDIDATE_GATE_TESTS=1 node --test packages/foundation-native-metadata/ios-candidate-enrollment-gate.test.mjs`：真实原生门禁13/13回归。

另有 **3个实际 UIKit 展示场景**，不混称20项Boot故障回归：

- 在 Root明确释放的独立 `18BF4C0C-024C-4C0E-95F6-FF05D5BF0285` 上，仅安装新随机 `org.foundation.RecoveryDisplayProbe.r8ec81433269a`。
- 标准独立 Xcode Simulator target，准确复制当前 production presentation+controller 方法，实际构建/签名/安装/启动，读取实际 UILabel/UIButton 和截图。`storage-disabled`、`incomplete-enabled`、`unknown-disabled`均通过；三图已实际查看，文字与按钮状态可见。
- native快照及BootMemory明确为 synthetic seam，**不是实际 Boot故障、原App生产入口、Keychain或Session授权测试**。enabled场景实际programmatic UIControl event调用原retry block一次；没有把它说成人工tap/读屏或disabled tap测试。固定reason不决定retry资格。
- 最小probe有自己的UIKit容器/显示比例，截图不是主App完整布局或大字号/读屏验收。原App布局/大字号矩阵仍属后续C15。
- 两个手工clang/sign探针先前被launchd拒绝（FBSRequestDenied/NSPOSIX163），原log、源和失败报告保留；未将它们算运行通过。改用标准Xcode目标后3场景成功，不宣称已独立证明两次手工失败的底层原因。
- 结束只卸载自己的随机probe，simulator已shutdown；没有向原Boilerplate发命令或读写其数据。

证据目录 `artifacts/p1-batch15b-ios-native-recovery-reason-r1/`：修前三源归档、native-and-swift.log、production-tu.log、gate-regression.log、probe-r3三份实际view报告/截图与Xcode构建日志。源码/必要iOS依赖/参数/截图逐项SHA另列manifest。

## 边界

新增展示尚未进入主App整包/主App故障运行验收；AppDelegate真实调用与完整production源码编译已验证。实际Root旧截图和signed首次/冷启动证据不改写。三类RCTSwiftUI duplicate class警告仍由独立任务处理，本片probe不含RN，不能据其无警告声称主App已修复。C03/C25整项、schema3业务与三端全量验收不因此关闭。
