# C2 新工程双端构建和实际发布：Root 验收

Root 已独立验收新生成工程 `catalog_nova:v1` 的双端真实构建及自部署发布读回。源码来源为 Root CI r10，生成时与其冻结截点一致，不包含随后合入 Root 的 Inbox S1。

- [x] 1430 个归档成员全部与实际源码、生成输入、包、证据逐字节核对，并核 inventory SHA；主归档 SHA `2bcbd75d8dadfa177d67c95d9f0a5b89d5c4924e49e7d697f260d1837fda3d78`。
- [x] 771 个源码、316 个生成输入/context、106 个 module/receipt 文件一致，20 个 manager 生产输入与当前 Root 一致。
- [x] Android 四 ABI Release 和 iOS arm64/x86_64 Simulator Release 完整构建；双端包包含准确 runtime hash、验收入口与 catalog identity。
- [x] Root 验证 Android APK v2/v3 签名和 iOS App deep/strict 签名，iOS 最终 63 文件与冻结 inventory 一致。
- [x] 四轮实际内部 fixture 发布；重复发布、默认 gate 拒绝和同身份重启过程证据保留，最终 generation1、两端 configuration revision4。
- [x] Root 重新获取临时凭证，独立实时验证 resolve envelope、release wrapper、module manifest、configuration 四层 P256 签名；双端共 100 文件 HTTP 长度、SHA 和本地产物一致。
- [x] 当前 inspect 为 published/internalSimulatorFixture=true/productionReady=false；PID68421 的四个监听仅在 127.0.0.1:62326–62329。
- [ ] 新设备首次/冷启、实际 RN module ready 和 native health ACK：按独立 Stage7 计划执行。
- [ ] 实际图片像素、字体样例和持久化观测：随端上运行收证，不能由构建产物代替。

Root 此次 live readback 会产生本 run 的 credential/audit 记录；原 source drift 前后数据库一致结论仅适用于当时的拒绝窗口。验收时 health events=0，不伪造 native health。

首次 Android warm 的 Metaspace lint 失败保留，调整本 run JVM 内存后完整构建通过，没有跳过 lint。依赖与 SDK 使用独立 CoW；own Kotlin daemon 曾写用户 runtime registry 的临时 marker，已自行退出并清除，不声称构建全程没有全局临时状态。

本轮不证明设备启动、AMFI/Keychain、图片/字体渲染、生产签名、部署的 CI runner 或完整 C34。Host main 与独立 catalog remote/chunks 可供下一步验证多 bundle 机制，本工程仅配置一个业务模块。

证据：[Root 复核](../../artifacts/p1-batch15b-root-actual-c-r2-review.json)、[实时 HTTP 核验](../../artifacts/p1-batch15b-root-actual-c-r2-http-readback-r1.json)、[冻结说明](../../artifacts/p1-batch15b-generic-host-actual-c-r2/README.md)、[Stage7 计划](../../artifacts/p1-batch15b-generic-host-c2-stage7-plan/plan.md)。
