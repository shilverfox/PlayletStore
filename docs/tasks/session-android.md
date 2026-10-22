# SF-02 Android session v2

2026-10-14，B10新工作，不覆盖B9证据。新增FoundationSessionPackage/Module/Store；Root负责MainApplication注册与实际共享coordinator诊断。四方法严格对齐fenced-v2：getCapabilities/attach/execute/inspect；inspect直接返回SessionReceipt（不是{receipt}），未知operation拒绝。

## 提交与密钥边界

所有attach/execute写入持有FoundationBootLedger.withSessionGate：Boot进程monitor → Boot真实OS锁 → 当前bootId/恢复阈值验证 → Session真实OS锁 → 加密原子提交。reload/冷boot/健康账本使用同Boot锁，因此不存在先snapshot再无保护写入窗口。同步module monitor保护invalidate；invalidate返回后旧实例不能继续调用。same boot只允许持久owner realm；同实例attach仅一次，新boot转交owner/revision++，旧pending票据仍携带owner不可跨boot完成。

独立 noBackupFilesDir/foundation-session-v2：installation.id、state.lock、state.enc。Keystore非导出AES256-GCM，随机12B nonce和128bit tag，AAD为native包名+安装标记；key alias独立foundation.session.v2.aes.<package>，不向JS导出。严格私有root/NOFOLLOW/长度上限1MiB、OS锁3秒、temp fsync/atomic rename/目录fsync。既有marker缺ledger/key、坏cipher、坏结构不fresh；首次marker创建后进程死在key/ledger前会保守阻断，下次不自动重置，发行无reset后门。此异常需明确产品恢复策略，当前不冒称自动修复。

FoundationSecurity generic read/write/delete禁止foundation-session*/session-v2* namespace，且原generic文件路径及alias本身无法访问独立Session ledger。此为原生SDK边界，不宣称防任意恶意原生代码。

## 状态协议

begin generation/revision递增，先落tombstone、pending cleanupPrevious（优先保留既有pending原始目标）后返回ticket。凭证只在首次begin restore直接响应，不进入receipt；重复同operation/hash返回既有receipt及cleanupPrevious但无secret。清理ACK必须完整5域；commit必须ACK且ticket/boot/realm/fence匹配，logout/expire/revoke只能anonymous。credentials token格式、expiry、所有generation/revision均验证原Number为finite safe整数，不经getLong静默截断。pending/receipt/public/credential形状和一致性验真；越界不写。

receipt256条FIFO，存sortedJSON请求SHA而非原请求/token；窗口内同op异hash拒绝，窗口外旧fence拒绝，不保证无限历史inspect。拒绝receipt不递增公共revision。跨进程CAS比较完整fence；每个成功状态转换递增revision。beginRefresh单票据、单调elapsedRealtime60秒期限，绑定owner；冷attach清refresh票据，保留加密凭证供下一begin restore和在线认证，不直接授权。fail落blocked tombstone并保留原cleanup目标。

内部编译仅development/staging/production，发行仅production；V2 nextEnvironment必须与当前环境相同，跨环境C07另立事务，不在本版静默切换。

## 实际验证与限制

Android compileReleaseKotlin通过，日志/tmp/foundation-session-android.log。实际生产com.boilerplate非debuggable，run-as失败；尝试run-as隔离probe的app_process也因运行环境服务访问失败Killed，没有计通过。

随后生成独立debuggable APK com.boilerplate.sessionprobe，以同源编译的FoundationSessionStore/Probe类和Kotlin标准库运行真实Instrumentation。真实UID10143，非root、非生产宿主UID；使用其独立noBackup session-probe-b10-instrumentation目录和独立`.session-probe.b10-instrumentation` alias。实际Keystore key.encoded==null、AES-GCM读写、坏tag拒绝、缺key拒绝、既有marker缺ledger/key拒绝均通过；小数/超过safeinteger/非法环境/非法pending写入负例通过。探针finally只清理此测试目录/alias，不触生产Boot或Session数据。

隔离APK额外非导出:peer服务，在同应用UID的另一真实进程尝试同一文件锁：主进程持锁时peer失败、释放后peer成功，并验证PID不同。它证明Android内核锁互斥，不等同于完整Session state-machine跨进程CAS/BootGate整合验收。未用Mock KeyStore、没有把主机测试当设备结果。

证据/tmp/foundation-session-probe/instrumentation.log、rebuild.log、probe.apk；复验脚本/tmp/foundation-session-probe/rebuild.py与临时Java instrumentation/peer源码。Root应归档这组证据。FoundationSessionProbe.kt没有JS注册/导出，不提供生产状态reset；只接受独立测试后缀。

待Root注册后的必要门禁：四方法JS strict shape、ACK前commit拒绝、正确登录/logout、重复receipt无secret、restore在线认证、旧owner/boot fence拒绝、refresh超时、reload与写入竞态、冷启动pending cleanupPrevious恢复、实际state-machine双进程CAS。当前isolated crypto/OS-lock通过不能替代这些门禁；设备生产认证服务成功也尚未声明。

## B10 Root 原生宿主与冷启动验收

2026-10-14。Root已完成 Android MainApplication 注册、iOS真实PBX目标注册/Swift链接与双端最终内部Release构建、安装。`SessionDiagnostics`仅在原生内部测试参数显式启用时执行，普通配置诊断不再触发合成会话写入。

- [x] 两端首次真实四方法诊断各22项通过：严格能力、当前boot、同fence唯一胜者、持久tombstone、五域未ACK禁止commit、operation重放不再返回candidate、inspect直接receipt、旧fence拒绝、错误与整数校验、blocked无凭证。
- [x] 两端实际写入合成authenticated测试会话后终止App进程，冷启动初始phase仍authenticated；安装域相同、boot变化、revision递增，随后各23项通过，包含一次性cold restore candidate。最终保留blocked/pendingCleanup，未留下有效测试授权。
- [x] 报告只含公开状态与检查结果；凭证仅存在原生加密账本与短期测试内存，未写入报告。Android隔离Instrumentation的加密/OS锁证据另行归档，不冒充生产宿主跨进程CAS。
- [ ] 这些是**nativeProtocolOnly / operatorACK**诊断：五域ACK由测试操作者提供，未证明真实Network/Query/Image/Debug/Storage已经清理；合成凭证未访问实际业务认证服务。
- [ ] reload旧原生实例竞态、完整跨进程状态机、256条receipt压力、每一提交点kill、iOS锁屏/重装/介质故障、应用级环境事务与生产认证门禁仍待。整项C10未完成。

证据：[Android冷启动](../../artifacts/p1-batch10-android-session-cold/report.json)、[iOS冷启动](../../artifacts/p1-batch10-ios-session-cold/report.json)、[杀进程前记录](../../artifacts/p1-batch10-session-cold-window/)、[Android最终构建](../../artifacts/p1-batch10-android-final-release.log)、[iOS最终构建](../../artifacts/p1-batch10-ios-final-release.log)、[二进制摘要](../../artifacts/p1-batch10-final-build.json)、[397项B10截点回归](../../artifacts/p1-batch10-foundation-verify.log)。诊断可复跑：`node packages/tooling/accept-mobile-diagnostics.mjs --platform android|ios --mode session --output artifacts/<unique-directory>`。

补充实际重启：两端正常诊断落blocked tombstone后再次终止并冷启动，初始phase均blocked，各22项再次通过，旧credentials未成为restore candidate。证据：`artifacts/p1-batch10-{android,ios}-session-blocked-cold/report.json`。
