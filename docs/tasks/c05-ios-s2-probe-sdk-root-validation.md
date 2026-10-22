# iOS Inbox S2：独立运行探针 SDK 验收

2026-10-20。R2 探针的 39 个源码输入包含 22 个未改生产原生输入；解析器拒绝“成功但 Security 状态为负数或最终阶段不符”。Root 在新目录单次 xcodebuild 成功（4.92 秒），该结果为实际编译与链接验收。

- [x] 13 个 Clang TU、1 个 Swift TU 各编译 arm64/x86_64，共 28 个实际 object；ProcessOwner 定义与最终链接每架构各一次。
- [x] 六个实际 thin link、四份最终 LinkFileList、三个通用 Mach-O 的 slice 与链接产物逐字节一致，均为 iOS Simulator platform7。
- [x] Security、CryptoKit、LocalAuthentication 等五个 system framework 实际参与链接；Info 的独立 AppID 为 `com.foundation.c05.ios.s2probe.r1`，私有构建覆盖 Enabled=YES，源码工程默认仍为 NO。
- [x] Root 在新目录重放纯文件产物核验；与独立审查分别绑定实际日志、object、link inputs、Info 与最终 app tree。
- [x] 如实记录签名：三个 fat Mach-O 的 arm64 slice 只有 linker ad hoc CodeDirectory；x86_64 无 LC_CODE_SIGNATURE。没有 CMS、Team 或 entitlement。官方只读 strict verify 失败，不能据此声称完整双架构签名有效或具备 Keychain 权限。
- [x] 222 文件证据及库存已冻结，全包重读 SHA 通过。
- [x] 运行控制器 R1 的两个超时误接收及异常子进程遗留已通过 R2 实际反例红绿复验，Root 与独立 source/host 准入通过。
- [x] 实际新建模拟器并单次安装/启动；新 UDID `0F8392F1-167B-4E8C-A982-994B84021B93`、PID62334、21 条命令、六轮旧30实例守卫通过。真实 Security 预检返回 -34018，原始报告保留 UNKNOWN。
- [ ] 首次初始化尚未进入；同安装冷恢复和 COMPLETE 缺锁拒绝未执行。
- [ ] BOUND/合法前缀真实运行、S3 Journal、Store/Ingress/Session。

本轮已保护实际30个既有实例，仅创建上述一个新实例；该实例、应用和报告保留，下一轮保护集包含全部31个。没有在失败现场修改签名、复用历史 access group 或重试。实际 -34018 来自 BEFORE_NATIVE 的 Security 预检，productionRawStatusKnown=false，不将其冒称生产初始化本体已执行。Root另只读找到有效的本机Apple Development证书，后续可据真实Team准备独立签名候选；证书存在本身不等于应用权限或运行通过。

[实际运行Root复核](../../artifacts/p1-c05-ios-s2-runtime-closed-root-r1/validation.json) · [实际运行独审](../../artifacts/p1-c05-ios-s2-runtime-root-frozen/actual-runtime-independent/REVIEW.md) · [UNKNOWN证据归档](../../artifacts/p1-c05-ios-s2-runtime-root-freeze-validation.json)

本轮 UNKNOWN 完整归档含187份证据及库存，SHA256 `24c756f9f41748234383a03514610f178fe80d05fef681b05273573b89033def`。所有命令与外层控制器自有进程组已结束；探针应用仍保留，不声称应用进程已退出。

[Root 产物核验](../../artifacts/p1-c05-ios-s2-probe-sdk-root-artifact-validation-r1/validation.json) · [冻结回执](../../artifacts/p1-c05-ios-s2-probe-sdk-root-freeze-validation.json) · [独立审查](../../artifacts/p1-c05-ios-s2-probe-sdk-root-frozen/sdk-independent/REVIEW.md)

冻结归档 SHA256 `dc44ab0ac31757b1f3c4b9cb51888d55b0313886165e70e103fe00691fcc3144`。实际 SDK app tree 摘要 `7334f2dc7b715d90ac5936442cc3617ced4be1bc4329e5fc9112ebeb1169d5ae`；摘要算法绑定 path/bytes/mode/SHA，不是签名或运行证明。
