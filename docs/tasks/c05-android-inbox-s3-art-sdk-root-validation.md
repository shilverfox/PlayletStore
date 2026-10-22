# Android Inbox S3：真实 ART 专项的 SDK 预验收

最新结论（2026-10-20）：owned-lock R2实际11项原生断言、后续454次只读采集、完整服务终态与旧24包保护已独验归档，见[专项范围](c05-android-owned-lock-r2-root-validation.md)。下方“晚采集补验继续”为历史截点；原驱动UNKNOWN及20秒门禁未通过、旧N11/FD01/FD02结论保留。

最新 owned-lock 截点（2026-10-20）：R2 修复 WorkerClient 构造失败后的清理，Root 实际同类旧红→新10绿；APK 以十条 SDK 命令构建并经 Root DEX/签名/源码独验。新 UID10165 单次执行 OL00/OL01，OL01 实际原生报告 PASS/2160ms/11项断言；原驱动因正常 single-top 警告停止 UNKNOWN，20秒采集窗口与完整驱动流程不标通过。Root 随后只读取得报告，没有重发指令。独立 owned handle 证明、外部服务和旧24包保护补验继续；旧 N11/FD01/FD02 结论保留。[APK独验](../../artifacts/p1-c05-owned-lock-r2-root-apk-validation-r2/validation.json) · [实际原生报告摘要](../../artifacts/p1-c05-owned-lock-r2-readonly-result-root-r1/native-summary.json)。


2026-10-20 增量：FD02 新 UID10164/PID6368、实际591调用/17.165s，单安装/单诊断，旧23包及旧控制数据三轮不变。`Os.stat(/proc/self/fd/4)` 与直接 POSIX `fstat(4)` 均返回13/EACCES；在 DIRECT_FD4 阶段保留 UNKNOWN，没有 held/released 快照或1→0证明。不能忽略其它FD错误或把 -1 改成0。下一轮仅观测实际 Files 所有的锁句柄，结合同类 FileChannel 记录锁的独立进程竞争，关闭证明与服务终态分开；原 N11 FAIL/stopped 与 N12 未派发保持。[Root 独验](../../artifacts/p1-c05-fd02-actual-root-validation-r1/validation.json)，[完整归档](../../artifacts/p1-c05-fd02-actual-root-source-and-evidence.tgz)。


当前 R6（2026-10-18）：新独立 `com.foundation.c05.s3.probe.r3.normal` UID10162，N00 和暖 N01 均已 Root 独立验收；实际同 PID12475/procStart710193，N01 的249字节诊断 HMAC 别名创建/使用/删除通过，securityLevel0，无硬件安全声明。控制状态 next2/stoppedfalse，N02 初始化与 N03 冷恢复已 Root 独验：默认5→8真实密钥，新PID15732/procStart817987、同UID，文件与密钥持有证明连续；控制状态已next4。

- [x] R5 新 r2 UID10161 的 N00 通过，N01 仍无完整报告。只读日志没有观察到 NEW_INTENT_ENTER；此未知结果保留，无旧阶段重试或密钥清理。
- [x] 对同 r2 仅做两次 INVALID（不属于24项真实操作）入口对照：无 flag 不见回调；single-top 实际进入 onNewIntent 后在顺序检查拒绝，未到 execute，旧控制原字节和元数据一致。官方 AOSP Android14 源码解释了标准启动模式复用根任务时 extras 不保证交付。
- [x] R6 仅四作者：三个 AppID r2→r3，驱动唯一 am start 增加显式 single-top；生产21 TU 和其余31输入保持。新三APK实际构建，Root 独立 Manifest/签名/DEX/资源对齐检查通过，仅 Normal 安装。
- [x] Root 独验681份证据、604次ADB的精确新安装1/N00一次/N01一次；独立新鲜只读核对22个包UID/APK、旧r2 PID9373与控制数据、当前新r3控制报告全部一致。没有旧UID重试、停止或密钥导出。
- [x] [N02/N03 Root独验](../../artifacts/p1-c05-s3-art-r6-seed-cold-root-validation-r1/validation.json)：661证据/569ADB，精确N02一次、自身force-stop一次、N03一次；实际报告/控制快照与22包新鲜守卫通过。
- [x] [N04/N05/N06及当前逐项看板](c05-android-inbox-s3-art-r6-runtime-root-validation.md)：合成WAL默认恢复、真实Journal提交与同UID新PID19213冷current均独验通过。
- [ ] N07及后续异常Journal/WAL/跨进程恢复等剩余阶段；不能把 N01 通过当成完整 S3 ART 或 Store/Ingress/Session 完成。

[R6 Root设备独验](../../artifacts/p1-c05-s3-art-r6-device-root-validation-r1/validation.json) · [R6 APK独验](../../artifacts/p1-c05-s3-art-r6-single-top-root-validation-r1/validation.json) · [D0/D1与AOSP证据](../../artifacts/p1-c05-s3-art-r5-entry-control-root-r1/root-validation.json)。旧 r1/r2 超时、R4数据保留更新、各次纯主机解析失败均按原范围保留在下方历史及原始归档中。

以下为历史记录，保留各自截点：

当前 R4 诊断包：精确两处仅日志改动已通过 Root 独立 source35/生产21、签名、DEX、Manifest、resources 与对齐检查。Normal 已保留数据更新，Root 重新实读20包UID/APK、Normal实际APK与两控制文件原字节，全部通过；UID10158不变，应用/worker仍停止。原暖进程4182已明确结束，不能据此解释旧N01。旧N00通过；第一次N01仍INCONCLUSIVE，N02/N03未执行。正在新独立r2测试AppID构建上重现流程，旧r1证据/数据全保留，未在旧UID重试。

[R4更新总控独验](../../artifacts/p1-c05-s3-art-r4-update-root-validation-r1/validation.json) · [原打包/安装独验](../../artifacts/p1-c05-s3-art-packaging-root-validation-r3-final/root-installed-apk-readback-validation.json) · [N00结果](../../artifacts/p1-c05-s3-art-N00-root-validation-r1/validation.json)。R4更新前首次守卫脚本误把Queries中的User0与精确包状态混算，73次只读后拒绝、无stop/install；新副本窄解析13项回归后完成更新。原失败和下方早期范围均保留。

实际安装失败补充（2026-10-18）：恢复同一 owned5584 并逐一核验旧17 UID/APK与 Main 当前缺席后，首次 Normal 安装被 PackageManager -124 拒绝：target R+ 要求 resources.arsc 不压缩且4字节对齐。Root 独立读取三个原APK确认该项均为DEFLATE，之前签名/二进制Manifest/DEX验证未覆盖此项。原构建与失败记录保留；没有新App安装成功，旧17/Main/boot后验一致。正在仅修private打包脚本并生成新revision；实际 ART/KeyStore 专项仍未开始。

[Root原APK ZIP实读](../../artifacts/p1-c05-s3-art-packaging-failure-root-r1/actual-old-apk-zip-readback.json)。

日期：2026-10-18。此片仅确认三个独立测试 APK 已由实际 SDK 构建并通过 Root 的离线复核；尚未安装、运行或使用真实 OS KeyStore，不关闭 ART 门禁。

- [x] 12 个私有作者与 21 个未改生产 TU，范围固定为三个新 App、24 个操作。第一轮 Kotlin 两处语法失败保留，下一独立 revision 仅将两处局部函数改为等价类型 lambda。
- [x] 新源码 22 项静态/假驱动测试通过；SDK 实际 19 个命令全部成功，生成三个签名 APK，各 877,081 字节。
- [x] Root 直接用 SDK 读回三个实际二进制 Manifest 与签名，独立解析 DEX：1,279 类、正式 Journal 定义及 source identity 一致，未打包替代系统 org.json 类。
- [x] 三个独立 applicationId、min28/target34、debuggable、禁备份/明文流量；仅主 Activity 与非导出同 UID worker，无 permission/provider/sharedUID。生产 21 TU SHA 与 Root 一致。
- [ ] 设备 fresh 安装、UID/实际包字节、ART/KeyInfo、冷启动、恢复、真实锁与文件回滚。旧17包、Main及全部旧密钥/数据不在修改范围。
- [ ] 真实生产 WAL 捕获最多三次；没有命中必须记 inconclusive，不能用 fixture 替代。驱动退出0也可能包含 FAIL/INCONCLUSIVE，验收必须检查实际报告状态。

新包名称：`com.foundation.c05.s3.probe.r1.normal`、`headloss`、`headmetadata`。诊断签名私钥仅保留私有构建目录，不进入公开归档。

[Root 实际 APK/Manifest/DEX 复核](../../artifacts/p1-c05-s3-art-sdk-root-validation-r1/validation.json) · [冻结回执](../../artifacts/p1-c05-s3-art-sdk-root-r1-freeze-validation.json)。
