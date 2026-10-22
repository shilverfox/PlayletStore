# iOS Main S3a/S3b/S3c 双架构 SDK 验收

状态：2026-10-21，主控与独立结构核验通过，完整证据已归档。冻结输入为 CI34 的 1,085 项源码，仅两处构建环境文件作已批准替换；不是后来 CI35 整树或 CI36 Keychain 兼容修复的 SDK 证明。

- [x] 单次 xcodebuild，约 144 秒，exit 0、BUILD SUCCEEDED，1,085 项源码前后一致，无重试、无 Metro、无设备操作。
- [x] 从 Main PBX 实际 Sources phase 推导 31 个源文件：28 个 ObjC/ObjC++、3 个 Swift；两架构 62 个实际对象与编译命令、SDK27.1、最低 iOS15.1、simulator 平台相符。
- [x] 4 个实际 thin 链接产物与最终 launcher/debug payload 的 4 个 fat slice 字节一致；Journal 等新 TU、唯一 ProcessOwner 定义、ObjC/Swift bridge 和 Security/CryptoKit/LocalAuthentication 绑定核对通过。
- [x] 5 个 PBX 资源入口、3 个 framework 复制关系、最终 App 的 50 个文件已逐项核对；字体、许可及 PrivacyInfo 复制一致，storyboard/assets 的编译记录存在。构建明确 SKIP_BUNDLING，不含 main.jsbundle，不声明可直接运行完整 RN。
- [x] 27 项公共依赖变化逐 SHA 对应预存 Release→Debug tar；2 项 codegen 与 4 项新增文件对应实际模板/输入，另 3 个目录仅确认空目录层级。
- [x] 原控制器记录 FAILED：构建返回后仍观察到三个脱离原组的 ibtoold 辅助进程，没有向其发送信号。后来对 1,910 个已观察 PID/命令身份和原进程组只读检查，均已退出；这不改写原失败，也不证明未观察进程的全局不存在。
- [x] 独立实际复跑与资源核验通过，另重核 1,210 个消费输入，结果与主控一致。
- [x] 最终证据归档：1,480 份证据及 1 份清单，归档逐字节复核通过。
- [ ] 真实 Keychain 初始化、Journal 设备恢复、Store/Ingress/Session 和发布签名。

本次私有构建目录触发 RN 生成器的路径别名边界：新 podspec 混用 `/tmp` 与 `/private/tmp`，RN_DIR 实际解析到不存在的位置，禁止直接复用或重新 pod-install。当前 Root 正常工程路径与默认 CI 计算没有复现同错。后续私有构建使用没有系统别名的目录并验证路径解析；vendor 通用兼容补丁作为独立候选保存，未修改生产依赖。编译成功并不证明新生成元数据可复用。

编译核验脚本曾将合法 Mach-O `@rpath`、裸 `@executable_path` 误判为响应文件，R2/R3 两次只读核验失败保留。R4 仅修正精确符号路径识别，14 项边界及 4 条真实链接 argv 检查通过，完整核验约 14 秒通过；没有因此重跑 SDK。

[主控接受回执](../../artifacts/p1-c05-ios-main-ci34-final-compile-root-r2/validation.json) · [资源核验](../../artifacts/p1-c05-ios-main-ci34-resources-root-r1/validation.json) · [晚只读进程观察](../../artifacts/p1-c05-ios-main-ci34-late-observed-physical-root-r1/observation.json) · [S3c 源码整合](c05-ios-inbox-s3c-root-validation.md)。

原 wholeBatchAccepted=false 保持。结构编译/链接证明不授予运行、代码签名身份、真机安装或正式发布资格。

[完整冻结回执](../../artifacts/p1-c05-ios-main-s3abc-ci34-root-freeze-validation.json)，归档 SHA256：`802fdc64035e6f0f4b237946691014a08e72c332b146d3a5d357f5ffa9d425f5`。
