# S2b 独立 Android App UID probe（交 Root 审阅，尚未执行）

日期：2026-10-18。先取得 Root 对具体 probe 的审阅/设备调度，不擅自复用旧 S1/S2a 探针或其他 agent 的 adb/Gradle/cache 状态。本文件不请求人类重复批准。

1. 创建独立 probe 工程与输出目录，仅采用本候选最终批准的精确 production TU 字节、独立原生 Activity、真实 Context/AndroidKeyStore/系统JSON/默认固定IO。appId 固定 `com.foundation.c05.s2b.probe.r1`，各异常组采用不同受控 suffix/applicationId 以隔离 appHash/namespace。Debug-only probe 无 React/Session/URL 入口，不触发业务。记录源码/APK/package/signature/UID/目标设备与实际类清单；独立 Gradle/cache 由 Root 调度，不能动既有 C3 冻结 cache。
2. Normal：默认 factory 首次 initializeOrResume，验证 actual五role alias、AES/Hmac KeyInfo、origin/generated/size256/purposes/mode/padding/digest/auth policy，实际 HMAC/AES 与 formal bytes、installation36B/empty ledger version1/seq1/time0；输出只有断言/摘要/长度/计数，不输出 alias全串、private bytes/key/URL。
3. Cold：真实不同PID冷启动，只加载既有五key，不再生成，formal binding/active raw hash不变，actual BootstrapComplete；同一次进程内 nonce 不重复不能当随机性证明。记录 FileChannel/fd 功能正常与结束前后自身 FD计数；软件 Keystore 按软件报告，不声称 StrongBox/硬件防回滚。
4. Cooperative lock：两个真实 App UID进程/同一固定lock，默认FileChannel语义，一方持锁另一方等待/达到3秒拒绝，释放后准确同inode可取得；使用 probe-only控制，不向默认factory注入始终true的validator。
5. 异常组：只在该probe自己的固定目录做准确丢失/partial/错误mode/hardlink/symlink，以及自身appHash namespace下的缺key/换key。故障生成器与默认被测TU分开，明确破坏的是自己fixture；被测初始化必须默认actual backend且无repair/reset。每次验证前后完整盘面/namespace摘要、keygen计数与blocked结果，保留现场。不得操作现用户App/Session/Boot/Candidate keys。
6. 效果切点：主机已穷举的异常不能直接冒充ART。先用未修改默认 production TU 跑 Normal/Cold/拒绝组；如需真实SIGKILL时序控制，另列probe-only instrumentation的确切源码差异和能力边界给Root批准。真实进程kill也不称断电；不把插入hook版本当原字节默认backend运行。
7. 收束：Root核实际App身份后，只卸载本批确切包名，核namespace/包已清理；保留受控源码、编译、日志与摘要证据。未经 Root 审阅不先安装、不碰共享 emulator，不把模型待验内容勾选完成。

验收 gate：本计划通过审阅≠设备运行通过；S2b production入主、C05 ready、S3/Session/Host仍各自待验证，不能凭probe BootstrapComplete越界。
