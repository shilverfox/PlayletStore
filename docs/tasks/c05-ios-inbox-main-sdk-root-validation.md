# iOS Inbox：Main SDK 编译与链接验收

2026-10-20，S2a/S2b 与 PBX 接线合入后，Root 在新隔离目录执行一次完整 `xcodebuild`：190.49 秒、退出码 0。Root 与另一 agent 分别核验实际产物，关闭本片 SDK 编译、链接门禁。

- [x] arm64、x86_64 两个 iOS Simulator 架构均实际编译；九个新增 TU 加既有 S1 共形成 20 个 ObjC++ object，另有两个真实 Swift object。
- [x] ProcessOwner 定义及最终 LinkFileList 每架构各一次；Security、CryptoKit、LocalAuthentication 实际参与最终链接，载荷中存在对应加载指令。
- [x] 最终 launcher 与 debug payload 均含两个架构，四个 slice 与实际 thin link 产物逐字节一致；实际编译参数未启用测试端口。
- [x] 构建使用冻结 1062 源输入，只有两个显式私有构建环境覆盖；前后源码一致。该快照与生产 CI r31 的 1063 输入分别绑定。
- [x] 原控制器五秒等待窗口超时记录保留。三个 Apple 辅助进程随后自行退出，Root 只读复核，无 kill 或重编译。
- [x] 114 文件的源码及证据包已逐成员核验；独立评审包含 85 项精确清单。
- [ ] 真实应用 Keychain、沙箱首次初始化与同安装冷恢复。
- [ ] S3 Journal、Store、OS 入口及业务 Session 的 iOS 完整集成。

该结果不包含应用安装或运行。后续运行探针将使用新 AppID，实际权限失败保留 UNKNOWN；不复用历史应用的 Keychain access group 或签名身份。

[Root 冻结回执](../../artifacts/p1-c05-ios-inbox-main-sdk-root-freeze-validation.json) · [独立产物核验](../../artifacts/p1-c05-ios-inbox-main-sdk-root-validation-r3/validation.json) · [进程最终退出记录](../../artifacts/p1-c05-ios-inbox-sdk-root-completion-r1/completion.json)
