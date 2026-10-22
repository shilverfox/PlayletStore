# B15b 原生恢复页原因展示缺口

接续：本地模拟器entitlement包首次与冷启动已真实进入RN，Boot revision2→4且失败计数0；[运行归档](../../artifacts/p1-batch15b-root-ios-signed-runtime-r1-validation.json)。展示修复已通过Root20项独立检查和3个明确synthetic输入的真实UIKit场景，[展示归档](../../artifacts/p1-batch15b-root-ios-recovery-reason-r1-validation.json)。尚未捕获原故障底层Security OSStatus，修复尚未进入主App整包；以下保留原始缺口记录。

主 agent 在独立 iOS26.5 模拟器 `18BF4C0C-024C-4C0E-95F6-FF05D5BF0285` 安装本轮完整 Simulator Release 包，观察到原生 Foundation Recovery 和禁用重试按钮，尚未进入 RN。原始证据位于 `artifacts/p1-batch15b-root-ios-default-launch/`。这不影响已验收的构建/链接范围，但不允许把整包构建计为 RN 启动通过。

- [x] 实际包的 bundleId 为 `org.reactjs.native.example.Boilerplate`。Root 首次误用 Android 包名导致 NotFound，原始失败日志保留；从实际 Info 读取后启动成功，PID15372。
- [x] `beginHostBoot` 异常返回 `reason=storage-unavailable` 并清空 BootMemory；恢复页按钮依据 BootMemory 禁用，文案却固定为连续未完成启动，没有区分存储错误。当前截图与该路径相符，但还没有实际捕获底层 Security OSStatus。
- [x] `CODE_SIGNING_ALLOWED=NO` 产物的 codesign display 没有输出 entitlement；链接器可能仍产生 ad-hoc signature，因此不能仅凭构建参数断言包完全没有签名。
- [ ] 独立本地模拟器签名构建，明确 application-identifier / keychain-access-groups 后保持默认 provider/internalHost 关闭，复验首次与冷启动。签名和 Keychain entitlement 是否为本次恢复根因仍待验证。
- [ ] 原生恢复页按公开原因显示：`incomplete-startup` 保持连续失败提示；`storage-unavailable` 明确说明无法访问启动状态、数据保留及当前不能重试；未知值使用中性恢复提示。不得展示路径、密钥标识或底层敏感错误。
- [ ] 不改变原生门禁、失败阈值、重试授权、schema3 或 Host 接线；不通过删除旧数据、伪造健康状态或宽松 Keychain 策略绕过故障。
- [ ] 后续文案修复应通过真实 UIKit 渲染以及模拟器/SDK检查验收；若同步 Android，只在其源码冻结后实施，避免并发覆盖。

另：stderr 中出现三类 RCTSwiftUI 重复 class 警告（App 与 React.framework），原始日志保留。它们不是当前恢复原因的已证实根因，亦不能因主进程存在便宣布无风险。
