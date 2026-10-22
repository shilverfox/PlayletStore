# B15b iOS 缓存修复后的完整 App 验收

- [x] 实际 Root 声明的 postinstall 首次修改2个已审官方脚本，第二次0修改；SwiftUI、依赖锁与工程输入保留。
- [x] 快照并备份原 Release 缓存与两个配置 marker 后，只移除这两个 marker；全新 DerivedData Debug 构建实际重新提取并核验 Debug tar。另一全新 DerivedData Release 构建实际完成 Debug→Release 切换。没有手工调用旧 normalize 脚本。
- [x] 主 agent 独立扫描 Debug 6、Release 4 个 Mach-O，两架构的三个 SwiftUI 类均只有 React.framework 定义；独立验证 Release LOCALTEST ad-hoc 签名与默认 internalHost=NO。
- [x] 主 agent 核对两个完整 App 归档与实际包所有文件字节、50/81个文件条目、实际 phase 日志与配置缓存身份，[478份源码/证据已冻结](../../artifacts/p1-batch15b-root-ios-prebuilt-cache-r3-validation.json)。
- [ ] 本轮未安装或运行 App；不提供真机、商店签名、SwiftUI功能分支或Host B端上通过结论。

本次包属于 **Host A/defaultRoot、Host B合入前** 的冻结截点。13补丁作者源、锁、podspec和工程在构建前已冻结；扩大后的292项原始输入与实际iOS runtime首次快照在Debug结束后、Release期间取得，结束后逐项相同。全仓 sourceDigest 因非iOS开发输入变化而不同，报告明确记为false，不能追溯声称全仓或完整输入在构建开始前已冻结。原工具失败日志保留；主 agent 通过独立产物与冻结字节核验，不以改写全仓结论消除失败。

源码分片原验收见[53项与13源码合入](b15b-ios-prebuilt-cache-root-review.md)，实际App范围以本页和新冻结报告为准。Host B后续包、合并后的完整CI与模块端到端验证另行执行。
