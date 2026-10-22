# Android Boot / Session early enrollment gate 实施计划

只读计划；publication 冻结清单及其全部依赖保持，Root 正在独立251回归和真实 `:app:compileReleaseKotlin --offline`。本计划不启用 schema3 业务、不创建替代 Host、不修改 iOS、App、设备、fixture 或服务。

## 真实切点

`MainApplication.onCreate → FoundationBootLedger.beginHostBoot → locked → read → fresh → write → tag(create=true) → secret(create=true)`。`locked` 先 `foundation-boot.mkdirs/state.lock`；`read` 自身先 `root()`。所以检查不能放在 fresh 之后，也不能只放 MainApplication：应在 Boot OS lock 取得后、work block之前，覆盖 begin/snapshot/attachRealm/reload/retry/withSessionGate 的所有 read/write。此前仅允许无身份的 Boot 目录及锁文件，不允许新 Boot HMAC key、state 或内存 bootId；失败沿既有 recovery UI，保留历史。

`FoundationSessionModule.attach → Boot.withSessionGate → store.locked → store.read` 当前会 `installation()`（可能写新 installation.id），再 `routePersistence()`（ordinary/composite recover+GC），随后 realm/revision bump和write。因此唯一恢复 gate 必须在 store.read 前；`attachedBoot==null` 要提前验证，不能第二次 attach先恢复再报错。

不能只改 attach。Network `withFence/retire`、Debug `FoundationSessionDebugIdentity` 都经 Store.read/write。原生私有 `persistedPayload/writeV3/controlledMigrationV3` 也有 routePersistence。必须在这些旧消费者加载/写入入口之前拦截，尤其 ordinary recover 不能抢先删 retained inner/outer。低层 `key(create=true)` 与缺 installation 的分支补 fresh backstop；不把 guard塞进 key(false)/existing installation 的纯读取，以免 provider proof递归。

## 最小新增 API / source 归属

新增 `FoundationCandidateEnrollmentGateV1.kt`，固定 native配置与 typed `LegacyV2 / Schema3BusinessUnavailable`，无 React export、intent/env/JS开关。配置默认 disabled；具体采用固定 native编译常量或 Root批准的布尔 BuildConfig输入，不能运行时字符串配置，也不把布尔当最终签名或防发行降级的证明。防降级发行 CI 仍单列。

- `preBootCheck(context)`：Boot锁内app-fixed provider discovery →释放provider锁→只读检查可信 native existing Sessionroot/材料；不调用 Boot API，不创建 Sessionroot/install/key，不恢复或修改 Session。
- `beforeSessionLock(context)`：在 `Store.locked` 任何root/file创建前做同样只读观察。真实调用者已持Boot；这里只验证，不持provider锁等待Session，避免逆序。
- `beforeLegacyAccess(context)`：用于所有旧Store load/save/recover入口。enabled时遇任何入主材料/受保护状态拒绝；不自动恢复、不降级、不缓存 absence。disabled保留旧行为，默认不自动首建P/R；已开启发行不得发布无门禁包需最终发行CI证明。
- `beforeFreshMaterial(context)`：missing installation/key创建前backstop，要求本次实际观察为合法无入主旧路径；既有材料读取不回调本gate。
- `recoverBeforeAttach(context,store)`：仅attach在Boot→Session锁内调用，重新完整观察，按 phase使用真实publication完成已有事务，再返回 Schema3BusinessUnavailable，旧bridge固定 `E_SESSION_UNAVAILABLE`。不得调用第二次attach，不bump，不设置attachedBoot或假ready，不开启四域/cleanup ACK。

`FoundationSessionStore` 新增只读 existingRoot/材料观察（不使用创建式 root getter）；actual installation/AES/load函数仍沿现Store，不复制第二套Session。Publication补只读 `observeExisting` / native `resumeExisting` 小factor：复用其精确 P/R/C/source/floors/TAG/proof阶段；初始无P但准确 staged C可从实际旧source构造 retained-only template，必须核target与旧 public/credentials/receipts/Debug/network映射，不从JS补虚构目标，不重封C。

计划改动仅新gate、新测试以及 `FoundationBootLedger.kt`（Root当前owner需明确交接）、`FoundationSessionPackage.kt`、必要Publication小factor；不改MainApplication/MainActivity/Host或冻结wire。Root当前归档结束前不改这些源。

## 只读观察矩阵

existingRoot由 `context.noBackupFilesDir` 的真实 canonical OS base追加固定 `foundation-session-v2`，lstat权限/uid/type/no-symlink；观察不mkdir、不写state.lock。provider使用固定appHash namespace，不依赖 installation 文件是否存在。

| 现场 | preBoot / legacy / attach |
| --- | --- |
| disabled | 保留旧v2；无自动首建入主 |
| enabled，无OS状态、无私有P/R/C，root不存在或合法v2 | 旧路径允许；gate不首建或自动迁移 |
| orphan key、多scope、未知同prefix、OS错误 | 阻断；不把异常当absence |
| OS INTENT/BOUND/FINAL但root、AES、installation、准确P/C/R关联缺失 | 阻断；允许INTENT合法R尚未创建，不允许缺P/C当fresh |
| 无OS latch但准确P+C，或准确C stage/temp尚无P | 只读完整验证旧稳定source/floors/C/target/预算，有P须准确绑定；仅attach可补缺P并继续 |
| INTENT + R temp | 既有TAG/load-only验证；attach显式persist恢复；不能NoBinding或重签 |
| BOUND/FINAL | P/R必须formal，非法temp保留拒绝；当前prefix/target/inner/asset准确核验 |
| FINAL无C/WAL | 永久P/R+OS FINAL+实际stable current/asset/floors；不复活Craw，legacy仍拒绝，attach返回unsupported |
| FINAL有staged/temp C | orphan保留拒绝，不adopt/GC |

合法入主观察允许Boot继续原身份流程但不推进Session；attach在同次Boot→Session scope重新验证并恢复。每次Boot/Session入口重读，不能以早期absence抵抗另一进程变化。provider锁始终最下游；proof不得回调Boot/Session锁。observer不自行重入Session OS锁：preBoot已持有所有合法writer共同的Boot锁，旧read/write调用点已持Boot→Session；只读Store adapter不拿锁或recover。若增加独立existing-lock读取入口，必须是no-O_CREAT且不能从已持Session的legacy屏障调用；不得用RandomAccessFile("rw")冒充无写existingRoot。

## 测试与证据

新增独立 native harness抽取实际 Boot+Store+attach方法（或完整SDK编译），调用真实gate/publication，OS Keystore/KeyInfo/Android系统调用仍明确host模型；额外两个真实JVM锁竞争。不声称是Android设备执行。

1. fresh无Sessionroot可以正常v2；只读 preBoot不创建Sessionroot/installation/AES。
2. INTENT/BOUND/FINAL/orphan-key在whole Sessionroot或Bootroot删除后，不能创建新Boot key/state/install/Session source；同scope第二次观察不缓存absence。
3. 旧Store.read/write/Debug/Network/private route在入主时零 ordinary recover/GC，文件和floors不变。
4. attach准确恢复已存C/P/R，source fence/revision保持、FINAL/精确GC完成后明确unsupported，attachedBoot仍未设置；二次attach不重入恢复。
5. 第一窗口Ctemp无P、Rtemp未知结果、BOUND合法prefix、FINAL无C/metadata successor、formal/temp、坏材料与未知OS结果。
6. enabled/disabled实际native配置选择及配置错误边界；无环境/启动参数覆写。
7. 保留publication251基准，适配harness的静态依赖/循环加载要单独记录，不能用旧SHA冒充新源。Root最终真实Gradle全native compile（只编译不安装）另列。

本片不实现schema3 attach reducer/认证、生命周期4域producer/ACK、可信发行CI或真实AppUID/Keystore全流程。它先保证早恢复和旧入口安全屏障；完成恢复不代表业务ready。
