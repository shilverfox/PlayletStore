# Android App UID：P/R 真实文件与 AES-GCM 探针提案

状态：**只读提案，待 Root 评审**。本轮仅新增本文与只读输入 SHA 清单。未修改 production/冻结文档/旧 artifacts，未创建密钥、APK，未启动 AVD、安装应用或执行设备命令。前一片 provider 五包结果不计为本片证据。

## 推荐最小片与准确目标

建议下片使用四个独立新 applicationId：N 正常与冷读、T 完整临时文件恢复、F 非法临时文件/文件守门、K 已有侧车后安装 AES key 丢失。只在新 artifacts 工程构建，审批后才使用 Root 自有 API34/5558；不接触正式包、5554/5556、服务、现有 fixture。

优先证实下列真实生产路径：

`SidecarsV1.persist/read` → 完整未改 `AndroidFiles` → Android Os/fstat/fsync/rename/真实沙箱；

`ExistingInstallationCrypto` 转发 → 完整未改 `FoundationSessionStore.candidateEnrollmentCryptExisting` → `requireExistingV3Material` → `compositeCrypt` → `key(false)` → 真实 AndroidKeyStore AES-GCM。

本片**单独在 probe native bootstrap 首次建立 synthetic 安装 AES key 和 installation marker**；随后生产适配器只允许 load-only。它证明“已存在材料的真实 AEAD/文件机械过程”，不证明材料来自某个真实旧 Session，不证明 source/floors/C/P/R 入主授权，不发布 schema3、不创建 candidate HMAC/latch、不执行 Session.attach/read/write/迁移/业务凭据。

## 真实源码追踪与尚缺事实

| 位置 | 当前实际行为 | 本片能验证 | 本片不能据此声称 |
| --- | --- | --- | --- |
| `FoundationSessionCandidateEnrollmentCodecV1.kt` | exact P/R、canonical envelope/body、严格数值/UTF8、purpose/app/install/tx AAD；`verifyBinding` 只核结构/引用 | 使用完整未改源码，实际系统 JSONObject，raw/body 精确读回 | 合法形状不等于真实 source、HMAC possession 或物理清理 |
| `FoundationSessionCandidateEnrollmentSidecarsV1.kt:read` | formal 与 temp 互斥；完整 temp 是 PRESENT；认证但不自动提升/重签 | 冷进程完整 temp 身份、坏 temp failclosed/保留 | `durableTemp` 变量不是断电耐久证明，也不授 OS INTENT/BOUND |
| 同文件 `persist` | 原值预验证；formal replay 同步 file/parent；temp replay 原 raw 提升；新 seal 后先 open 验证，再写/同步/发布/读回 | AndroidFiles 全流程；相同 body 返回原 raw，冷恢复不重新 seal | 没有真实 fault/电源测试时，不声称 fsync 已覆盖电源丢失 |
| 同文件 `AndroidFiles` | owner/private regular/nlink/noFollow/nonblock、文件 dev/ino、固定 private sibling 集、真实 descriptor 关闭 | 在实际 App UID 文件系统运行；权限/类型/临时槽反例 | 这些检查不自动证明 caller 具有 Boot/Session/source 授权 |
| `FoundationSessionCandidateEnrollmentBudgetV1.AndroidInventory` | Stage guard 后完整 no-follow 扫描、真实 bytes/hash/StatFs；不按名称免配额 | 实际 native inventory/available bytes，与单独观测文件一致 | inventory 通过不等于完整预算计划/历史角色认证通过 |
| 同文件 `preflight` | 必须真实 PreparedEnvelope/C 与 active/asset hash、native auxiliary P/R/inner 验证，才能扣除角色/计算四阶段峰值 | 本最小片**不调用或计为通过** | 不用 fake C/floors 或 `Validated` 冒充完整 native planner |
| `FoundationSessionPackage.kt:119–122,46–47` | `candidateEnrollmentCryptExisting` 先 `requireExistingV3Material`，`compositeCrypt` 加解密均 `key(false)`；cipher 是 `2 + IV12 + GCM cipher/tag`，AAD 按入参原 bytes | 真实 production load-only 入口及缺 key 拒绝、不补建 | `requireExistingV3Material` 只查 marker/key，未证明旧 state/source 合法；不能拿存在性当授权 |
| `PublicationV1.StoreSession`/`proof`/`relations` | source/C/完整 floors、P↔R↔C、formal P/R、真实 candidate possession、retained lineage/FINAL 才能授权 | 作为只读依赖关系说明，**不运行合成替身当通过** | 本片无真实旧 state、protected floors、C/asset/inner、OS latches；完整 publication/FINAL 缺口仍在 |

真正旧 Session source 授权还需要：现存准确安装 key/marker、解密且验证现存 v2 `state.enc`、真实 network/debug/commit 单调 floors、预先正规化的旧 WAL、准确 C/target/asset 和预算，随后由生产 Publication proof/保留 inner/OS latch 串起。上一片 provider probe 的 synthetic validator 和本片 synthetic 安装 key 均不能替代这些事实。

## 复用现有 load-only adapter 的具体方式

新 native Runner 位于源码 namespace `com.boilerplate`，Manifest applicationId 使用全新 `com.foundation.prprobe.b15b.r<12hex>.c<n|t|f|k>`。只接收编译允许的 phase，不接收 root、alias、P/R body、安装身份或授权布尔。

1. probe-only 单次 `bootstrapSyntheticInstallation()` 在真实 `applicationContext.noBackupFilesDir` 下创建固定 `foundation-session-v2` 0700；写 synthetic UUID 的 `installation.id` 0600，耐久读回。准确 alias 是生产 Store 使用的 `foundation.session.v2.aes.<实际 packageName>`。使用真实 `KeyGenerator(AES, AndroidKeyStore)`：256bit、ENCRYPT|DECRYPT、GCM、NoPadding、randomized encryption required。alias 或 marker 已存在即不重新创建；正常后续 phase 只有 load-only。不导出/持久化 key bytes。
2. 实例化真正 `FoundationSessionStore(applicationContext)`，调用 `candidateEnrollmentRootExisting/InstallationExisting/CryptExisting`。`ExistingInstallationCrypto.seal/open` 只转发这一个入口，允许记录调用次数；不复制其 Cipher 实现、不注入 SecretKeySpec，不调用私有 key 方法/反射，不新增生产 adapter。
3. 真实 KeyInfo observer 记录 AES/256/GENERATED/GCM/NoPadding/ENCRYPT|DECRYPT/encoded-null/实际 securityLevel 布尔与 metadata。使用 Android SDK `KeyProperties` 常量，不能复用 host 模型数字（已只读核 SDK35：AES ENCRYPT=1、DECRYPT=2；HMAC SIGN=4、VERIFY=8）。KeyInfo 观测不冒充生产 Store 已做全部 metadata 授权验证。
4. 此时 `state.enc`、ordinary/outer WAL、legacy asset、candidate HMAC/latches 均应缺失；报告固定 `syntheticInstallationKeyCreated=true`、`realLegacySessionKeyProvenance=false`、`realSourceAuthorization=false`、`actualSessionCommit=false`、`businessReady=false`。这不是正常业务初始化流程，也不据此打开正式 gate。

调用侧锁：probe native 固定独立 boot-order fixture lock → **真实 `store.locked` Session OS lock** → Sidecars；不使用 JS mutex、不持锁等待网络。fixture lock 只保证本 probe caller 序列，不冒充真实 Boot ledger/bootId authority，报告 `realBootAuthority=false`。本片不需要创建真实 Boot key/ledger。若 Root 要求连真实 Boot 一并验收，应另设 scope，不能偷换这项限制。

## 编译/完整源码门禁

推荐在全新 artifact Gradle application 工程按当前真实 Android/RN compile dependency 构建：复制完整 production 文件并逐 SHA 校验，尤其 **完整 `FoundationSessionPackage.kt`，不截取 Store 类、不写 RN/Context/KeyStore/Os 模型**。必要编译闭包包括 Store 的 Persistence/FullCodec/Lifecycle/Commit/Metadata/Network/Debug 依赖、Gate/Provider/Publication/Stage/Attach、Boot ledger 等完整文件；以实际 compiler 解析闭包为准，全部复制文件逐项列 source manifest。RN 签名使用已安装匹配 `react-android:0.84.0` 等真实 AAR，不能写假的 React classes 补编译；不实例化 React module、不加载 JS/Host。

artifact 工程由 Android Gradle 生成 `com.boilerplate.BuildConfig`，实际 APPLICATION_ID 为新 probe 包；`FOUNDATION_CANDIDATE_KEY_PROVIDER_ENABLED=false`、policy hash 空，internal host false。**不能直接复用正式包已编译 Store/Gate class**：Kotlin/JVM 常量可能内联正式 APPLICATION_ID，移入新包会违反 `configured()` 的实际包绑定。不能通过改生产 gate、stub BuildConfig 或运行时开关来绕过。正式 app 的 Gradle/BuildConfig/源码不改。

若真实 SDK/RN 离线依赖/运行 verifier 不支持这个闭包，保留失败并回报，不以抽取 Store/模型 adapter 宣称已验证完整现有 adapter。仅为缩小 APK 选择未修改 production `.class` 的打包闭包也须先提供源→实际编译类 SHA 与实际 BuildConfig 绑定；不能采用此前正式包 class 快照。

## 四个新包的最小执行顺序

### N：默认文件实现的正常链、冷读与终态篡改

先 N 成功后再跑其它包。native fixture 的 P source hash/fullFloors、C/target 引用为明确 synthetic metadata；R 的 possessionTag 为 synthetic 值，不代表调用 candidate provider 或通过 HMAC 授权。

- phase seed：唯一 synthetic 安装 bootstrap；构造合法 exact P，通过默认 `Sidecars(..., files=AndroidFiles)` persist；从**实际 P encrypted rawHash**派生 R target，persist R；verifyBinding 结构相符。只输出 canonical/rawHash/size/shape 相等布尔，不输出 P/R plaintext 或 tag。
- cold phase read：新 PID 仅 production load-only adapter；P/R body/rawHash/大小匹配 seed，默认 `read` 不写入/rename，bytes/hash/mtime/dev/ino/size/mode 保持；不把内核 atime 更新当篡改。真实 AndroidInventory bytes/hash 与文件观测一致。
- cold phase replay：exact body `persist` 必须返回原 ciphertext rawHash，adapter seal 调用为零。错误 app、installation、outer enrollment tx/purpose 的 AAD 通过实际 load-only crypto/Sidecars 检验拒绝，原文件不改；AAD 负例不能仅让 body codec 提前拒绝后声称 GCM 通过验证。
- terminal tamper：probe native 将 R cipher 的 GCM 密文/tag 改一 bit，并用真实 codec 重建 canonical envelope，保证不是 JSON/base64 语法错误；之后生产 read/persist 均拒绝，不修复/重签、不删原坏现场。该包不再作正常恢复基线。

### T：真实 persist 流程的完整 R temp cut 与冷恢复

使用不同新包，正常建立 synthetic 安装与 P。R 首次 persist 使用**仅转发到原 `AndroidFiles` 的测试 cut wrapper**：`write/read/syncExisting/sync` 全部调用未改 production object，首次 publish 入口在调用 rename **之前**由 native `Process.killProcess(myPid())` 结束自己的进程。这样 temp 来自真正 Sidecars.persist 的 AEAD/readback/file-fsync/parent-sync 流程，不是手工 JSON 伪装的崩溃现场。

wrapper 在杀死前只把实际 temp rawHash/size、PID、cut 标签写到本 App 独立 public diagnostic 文件并 fsync，绝不输出 raw/tag；冷阶段以此比对。Root driver 必须观察该 PID 消失和准确 temp/formal 现场，不能把启动失败或超时算预期 kill 通过。此阶段必须标 `filesFaultWrapper=true`；N 仍使用默认 object。wrapper 不修改返回值、不制造成功、不省略之前的同步。此 cut 是指定 syscall 前的**真实进程杀死**，不是电源丢失，也不验证 kernel durable state。

冷新 PID 在任何恢复前先 default read：R 必须 `durableTemp=true`、rawHash 相同、formal 不存在、没有隐式 promotion。随后 default persist exact body，原 raw 提升 formal、seal 调用零；default read 再核准确原 ciphertext。终态额外创建准确同目的 temp 与 formal 同时存在，default read/persist 必须保留并拒绝，不选一份当成功。不能从 hand-made temp 倒称实际 kill cut。

### F：坏 temp 与实际 AndroidFiles 守门

新包中建立 synthetic 安装与 P；把准确 R temp 写成 canonical envelope、实际 AES-GCM 但破坏 tag 的坏 temp（测试 native fixture 明确标 seeded）。default read 必须拒绝且 formal 不出现；persist 不把坏 temp 当 absent，不 seal/覆盖，不删除现场。与 T 的有效 temp 恢复明确区分。

文件类型/权限辅助反例使用编译期 native 构造的独立 fixture 子目录，不是由 Intent/JS 提供 root：精确 0600 regular leaf、symlink、FIFO、hardlink、0644、root0777、未知 private sibling 等分别在新目录测 production AndroidFiles 的适用方法。每项报告真实 path role/metadata 布尔和拒绝，正常对照必须先完成；不把直接 `read(file)` 的 leaf 检查描述成 `guardRoot` 的全部 parent 保证。保留每项原始 fixture 事实，结束卸载；不修改坏 namespace 再声称恢复成功。若实际 App UID 不允许某类型创建，报告 unsupported，不模型替代。

### K：load-only 安装 AES key 丢失

新包正常持久化 P/R 后冷读一次，再由 probe-only native 删除本包**准确** AES alias，保留 marker/P/R。default read、persist、`candidateEnrollmentCryptExisting` 必须拒绝，alias 持续缺失，侧车 raw 不改；不运行 bootstrap、不新建 key、不补 marker。不把这个测试破坏动作归给 production provider。可选 key replacement 不是本最小片承诺，不用缺 key case 代替换 key 验收。

## 预算 seam：真实 inventory，保守测试 admission，不假完整 planner

Sidecars 的 `NativeBudget` 是 mandatory integration seam；最小片不能 no-op。建议 native probe 使用真实 `BudgetV1.AndroidInventory.scan/available`，每次在锁内完整扫描，按原有全部文件与新增 envelope/temp bytes **只加不减**做严格小上限（例如 1MiB）及可用空间检查。P/R 同时 full envelope 硬上限仍由 production codec 校验。

这是**标注 synthetic 的保守测试 admission**，不是 `BudgetV1.preflight`；不用固定文件名免配额、不伪造 VerifiedAuxiliary/PreparedEnvelope，不计 full phase planner/C/16MiB publication 通过。inventory itself 若拒绝，原样失败；不得写另一个宽松 scanner。预算拒绝必须在 sidecar 首次 write 前，文件原样，单独报告 adapter 的真实 seal/open 与 native FS 结果。无需假造最大 P/R padding 或再跑已验过的主机边界。

## 验收证据与后续边界

每阶段保存 App API/UID/GID/PID、actual applicationId、OSbase/root/file mode、production source/class/dex/APK SHA、原始结果、公开 exception code、AEAD/AAD 对照布尔、seal/open 计数、文件 rawHash/size、实际 inventory/available、owned read/write FD 观测。各阶段结果固定同时标真实 production adapter 与 synthetic key/source/budget/Boot authority，循环不冒充独立 case。

四包分别截图/XML/activity/native widget；新 APK 独立临时 debug 签名，私钥/密码不归档；raw key、R tag/明文不输出。精确卸载四个 owned 包，确认 pm path/run-as；关闭本片自启动 5558，保留先前所有 artifacts 不改。只操作 Root 审批的 owned AVD/包/准确 alias，不操作正式 App/服务。默认 schema3/Host 仍不启用。

最终可以接受的结论是“生产 Sidecars+AndroidFiles、真实系统 JSON/AEAD、生产 Store existing-only crypto 在独立 App UID 的限定场景通过”。**不能**升级成“真实旧 Session 安装密钥/可信 source 已获证明”“完整 P/R/C/FINAL publication 已实机通过”“16MiB 全链 planner 已端上通过”或“schema3 业务已 ready”。

## 提交 Root 评审的最小决策

- 是否批准四包 N/T/F/K 的这一限定片与实际 kill-before-publish wrapper；其余正常阶段保持默认 AndroidFiles。
- 是否接受 probe 首建 synthetic AES/marker、随后真实 Store load-only，以及明确非真实 Boot authority/非完整 planner 的边界。
- 构建采用新 artifact Gradle 工程、实际 RN SDK 依赖和生成的准确 BuildConfig；不直接复用正式 applicationId 内联 class，不触碰正式工程。

获批前只保留方案，不构建/安装/建 key，也不调用其它 agent 或替换 HostSession。
