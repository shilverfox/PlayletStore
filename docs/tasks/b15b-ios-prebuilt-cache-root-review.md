# B15b iOS prebuilt 缓存修复：主 agent 验收截点

- [x] 两个 RN 0.84.0 官方脚本的精确补丁已审查，未知源码/版本拒绝，补丁重复应用保持幂等。
- [x] r2 独立复验暴露 macOS 默认临时目录路径别名问题；[原始失败日志](../../artifacts/p1-batch15b-root-prebuilt-cache-r2-test-attempt.log)保留。该命令另误写 SwiftUI 测试文件名，不作为 SwiftUI 源码失败结论。
- [x] r3 修复仅认可实际核验的 macOS 系统 `/tmp`、`/var` 前缀映射，进入缓存复用前检查路径；普通用户符号链接和内部归档链接仍拒绝。
- [x] 主 agent 在独立候选中启用真实 artifact 测试，未设置自定义临时目录，实际 **53/53 pass、0 skip**；覆盖真实四份已审 tar、缓存双向切换、提取失败和 CocoaPods 清理器行为。见[完整日志](../../artifacts/p1-batch15b-root-prebuilt-cache-r3-tests.log)与[测试输入快照](../../artifacts/p1-batch15b-root-prebuilt-cache-r3-test-inputs.json)。
- [x] 按 CI r5 冻结的旧源码 SHA 检查后，只合入13份作者源码，备份4个旧文件，保留 Host A 与 SwiftUI；见[合入清单](../../artifacts/p1-batch15b-root-prebuilt-cache-r3-merge/merge.json)。主工程默认测试另为27 pass / 26 artifact skip / 0 fail，见[日志](../../artifacts/p1-batch15b-root-prebuilt-cache-r3-default-tests.log)。
- [ ] 主工程实际 postinstall、全新 DerivedData Debug/Release App 构建与产物核验正在接续，结果另行冻结；本源码验收不替代完整 App 构建、设备运行或部署 CI。

补丁 pin 的是已有官方 Maven 缓存 tar 的实际字节身份，不声称本轮验证了发布者签名或独立网络重新下载。只检查指定必要 executable/Info 身份，复用时不对完整 header/resource 树做审计。缓存替换仍非事务：提取开始后失败会失效成功标记，下次需重新提取；没有新增并发缓存协调器。详细合同保留在[候选设计与原测试](b15b-ios-prebuilt-cache-candidate.md)。

本截点合入完成时没有修改 Root node_modules/Pods 或操作设备；后续构建已单独授权，只允许当前补丁和精确缓存配置转换，不改依赖版本/锁、不安装设备。业务 Session/Host 与完整36C/8H保持未完成。
