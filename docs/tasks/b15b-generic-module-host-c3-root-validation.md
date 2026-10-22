# C3 全新模块工程：构建、发布与 Android 运行验收

日期：2026-10-18。新身份 `catalog_aster`，独立生成工程的冻结起点为 r12；后续 Root CI r15 不会追溯改变该构建身份。

- [x] 双端实际 Re.Pack/完整宿主构建、Android v2/v3 签名、iOS plain/localtest 两种完整 App 与全部架构签名已独验。
- [x] 四轮实际发布及同身份重启，Root 实时核验 4 层 P256 和 100 个 HTTP 文件；generation1/config revision4。默认 provision 关闭时拒绝保留，不以内部显式测试发布冒充生产签名。
- [x] Root 独验构建归档 410 个公开文件、现场 679 份生成源码、当前 20 个管理器输入；无凭证/私钥进入公开证据。
- [x] Android 新独立 AVD/API34 实际安装；Root pull 当前安装 APK SHA256 与冻结 83,203,619 字节包一致。
- [x] 首次 PID2518 与 force-stop 后同数据 PID2665 均运行 `catalog_aster` 并 ACK。Root 新只读服务请求核实健康启动 2、安装 1、分组行 1，generation1/config4 仍保持。
- [x] Root 实际查看首次/冷启两张 PNG：不透明白底、深色文字、示例图与自定义字体可见；46 个公开运行文件与冻结归档逐字节一致。
- [x] iOS localtest 新独立 iOS26.5 设备，首次 PID44784 与同数据冷启 PID44933 均执行真实远端模块并 ACK；Root 独立核两张 PNG、当前安装 63 文件及 strict all-architecture 签名、live PID。
- [x] iOS plain 独立对照的 OS launch 成功，随后进入原生 Recovery；实际 App PID45593 日志出现 `NSOSStatusErrorDomain -34018`，当前官方 SDK 对应 `errSecMissingEntitlement`。未 cold/retry/改签名/绕过，具体 Boot 函数未观测，不倒推旧 C2 根因。
- [x] Root 独验 iOS 102 个冻结公开文件，并新只读核服务 Android/iOS 各 2 healthy launches、各 1 installation；plain 无健康增量。
- [ ] iOS 精确 AX 控件树：当前没有可精准指定新 UUID 的工具；截图与服务 ACK 不替代此项。
- [ ] 真机、正式商店签名、网络图片私有缓存、多个远端业务模块组合及业务 Session 全部闭环。

健康接口返回聚合行，不能用行数代表启动次数。配置 GET 会刷新响应 expiresAt 和签名：Root 首次误用完整 envelope 字节比较而失败，已保留并修正为验证当前签名及不含 expiresAt 的已存配置字段一致；没有修改生产服务或重新发布。

[Root 构建验收](../../artifacts/p1-batch15b-root-c3-build-publication-r1/validation.json) · [Android 原始报告](../../artifacts/p1-batch15b-generic-host-c3-android-stage7/report.md) · [Root 当前安装包核验](../../artifacts/p1-batch15b-root-c3-android-stage7-r1/live-device-readback.json) · [Root 实时服务核验](../../artifacts/p1-batch15b-root-c3-android-stage7-r1/live-service-readback.json)。

此阶段为 Host + 一个远端模块，证明两个 bundle，不代表多业务远端组合整体验收。Android 独立环境和数据保留供复核；所有既有设备不操作。

Root 补充核验：[localtest 安装/进程/图像](../../artifacts/p1-batch15b-root-c3-ios-stage7-r1/localtest-live-validation.json)、[plain 实际错误](../../artifacts/p1-batch15b-root-c3-ios-stage7-r1/plain-live-validation.json)、[实时服务读回](../../artifacts/p1-batch15b-root-c3-ios-stage7-r1/live-service-validation.json)、[102 文件冻结核验](../../artifacts/p1-batch15b-root-c3-ios-stage7-r1/archive-validation.json)。两新 iOS 设备和数据保留。

运行结束后的 Root 读回已过配置 TTL：provision GET仍200，双端 current config GET准确返回410/config-expired。没有延长TTL、重发配置或手动补健康。Root仍核验最后冻结revision4响应的真实签名，但不将它说成当前有效激活许可或实时current revision。读回脚本对过期阶段的初始误判和bootstrap history403均已保留并纠正，未修改服务授权。
