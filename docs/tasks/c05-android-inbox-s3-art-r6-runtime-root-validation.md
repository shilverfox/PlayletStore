# Android Inbox S3：R6 真实 ART 分阶段验收

最新诊断（CI r29 后）：新独立 AppID `com.foundation.c05.s3.fdprobe.r1`，UID10163/PID30879，一次安装、一次 FD01，实际 543 条命令与三轮旧包/控制数据守卫均通过。真实 Files 持锁回调已进入，已知自有 FD 的公开 `Os.fstat` 正控通过；原计数路径在 `Os.stat("/proc/self/fd/4")` 抛出 `ErrnoException(13)`（EACCES），记录为 `HELPER_THROW`。这确认新探针中的计数失败阶段；旧 N11 具体失败原因尚未唯一证明，仍保持 FAIL/stopped，N12 未执行。后续验证直接 POSIX fstat 元数据方案，不能通过忽略权限错误来满足计数断言。

[Root 实际诊断回执](../../artifacts/p1-c05-fd01-r3-device-root-validation-r1/validation.json)。首次 R2 驱动仅预检 47 条命令后因包名子串匹配格式而停止，0 安装/0 FD01；原证据保留，新 R3 精确包名解析经同一真实输出独验后才执行上述新安装。


最新 N11 实际结果为失败，已停止在 next13/stoppedtrue/inFlightN11；累计通过仍为前 13 个阶段。冻结工具完成路径别名与两处截止时间修正后，一次 N11 得到原生 `E_INBOX_STORAGE_BLOCKED`，仅同 UID/不同 worker PID 的断言通过；N12 未派发。成功收证工具随后因额外 unexpected snapshot 不在白名单而停止，这不等于原生失败原因。独立新增只读诊断核对 22 个应用与原 21 个未改控制文件，捕获 state/report/unexpected snapshot，前后字节/元数据一致；没有重放阶段或修改状态。源码表明 Files.guarded 也会包装回调中的 probe 异常，worker 的 FD 计数返回 -1 表示计数 helper 抛异常，不能等同锁失败、0 FD 或存储损坏。正准备新独立 UID 的有界阶段/errno 诊断，原 R3 失败保留；worker 关闭未验证。

2026-10-18。仅验收独立测试 App `com.foundation.c05.s3.probe.r3.normal`，UID10162；生产21个翻译单元未修改。R6 从 R5 仅增加明确 single-top 启动参数及新的 r3 AppID。旧 r1/r2 N01 的未知结果保留，不把新 UID 的成功改记到旧尝试。

- [x] N00：实际 ART/平台 JSONObject、独立空 namespace 检查通过。
- [x] N01：同 PID12475 暖 onNewIntent 实际进入执行，249字节诊断 HMAC alias 创建/使用/删除通过。securityLevel0，未声称硬件安全。
- [x] N02：默认 Bootstrap 初始化得到5个真实基础密钥，HeadBootstrap seed后共8个；默认 loader 通过。
- [x] N03：精确停止自身一次并确认旧PID消失，同UID新PID15732冷启动；8个密钥元数据/持有证明及全部原生文件连续，未 reseed。
- [x] N04：显式合成 WAL，使用实际 OS AES key 与默认 head advance/publish/GC/recover；两 head 的中间态拒绝、精确候选密文及最终稳定态检查通过。此项不计真实生产 WAL 捕获。
- [x] N05：未修改的默认 Journal.commitSuccessor 实际提交通过。
- [x] N06：同UID新PID19213冷启动恢复 current；8个 key 元数据、7个 HMAC 持有摘要、AES active 认证及3个原生文件逐项连续。控制状态 next7/stoppedfalse，共14个控制文件。
- [x] N07P0/P17、N08A0/A17、N09/N10 六项已独立评审通过：空/17字节临时文件恢复、篡改密文与0644权限的预期UNKNOWN保留及显式合成夹具恢复。异常快照保留，当前next13/stoppedfalse，共22控制文件。独立新鲜165条只读守卫通过，未重跑阶段。
- [ ] N11/N12 真实同UID跨进程锁、超时、线程重入与FD关闭检查。
- [ ] N13 真实默认生产 WAL 的实际 worker SIGKILL 窗口捕获，最多3次；若未命中记不确定并停止，不用合成 WAL 代替。
- [ ] N14/N15 的真实 WAL 回滚/终态保留；两个新故障 App 的 K00..K02、M00..M02。
- [ ] Store、真实 OS 收件、Session/Host 授权，以及 iOS/鸿蒙对应实现。

Root 独立验收三片原始库存分别681、661、1040文件。每片均重新只读核对22个包UID/APK，保护旧21个应用、r2 PID9373与其控制数据/元数据、同一AVD/boot/server，以及 Main/未安装fault包缺席。新阶段只允许明确的精确 intent 与 cold 阶段自身 stop，没有安装替换、旧UID重试、密钥字节导出或私有 noBackup 目录读取。

实际 APK SHA256：`8cc4324463bf15cb9e361ed9718e69ff0154b870e8a475b5460ed7af3b635c64`。生产21输入 fingerprint：`824e15bddfe0ae9a83911508c06f2ed705f322506475eccdc250b30b6e02f652`。捕获的控制快照含测试密文与密钥配置/持有证明，不含 OS 私钥字节；测试数据与授权来源均为明确 probe，不能授予业务 received/claim/execute 权限。

证据：[N07..N10独验](../../artifacts/p1-c05-s3-art-r6-torn-unknown-root-validation-r1/validation.json)、[N00/N01](../../artifacts/p1-c05-s3-art-r6-device-root-validation-r1/validation.json)、[N02/N03](../../artifacts/p1-c05-s3-art-r6-seed-cold-root-validation-r1/validation.json)、[N04/N05/N06](../../artifacts/p1-c05-s3-art-r6-journal-cold-root-validation-r1/validation.json)。[历史 SDK 与入口问题](c05-android-inbox-s3-art-sdk-root-validation.md)保留原安装压缩错误、无报告、INVALID对照、AOSP源码解释和各次只读解析失败。

Root 已逐一核验并复制本次失败的 931 份证据和后续只读采集的 1077 份证据，独立校验 286/334 条实际命令的端点、输出摘要与时限，以及 24 个控制文件的双读一致性；原 21 个非状态控制文件与受保护包保持一致。[Root 验收回执](../../artifacts/p1-c05-n11-failure-readonly-root-validation-r1/validation.json)。该验收确认失败现场完整；N11 仍失败，N12 未执行，worker 资源关闭与根因仍未证明。
