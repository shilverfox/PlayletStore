# Android App UID：完整 production candidate provider 实机探针计划

状态：只读提案，待 Root 审阅后另行实施。本轮仅新增本文；未改 native/prod/既有测试，未构建安装 APK、启动设备或调用其他 agent。目标补齐“完整 provider 默认构造器 + 真实 AndroidKeyStore/KeyInfo/Mac/OS lock”证据；不启用 schema3 Session/Host/business。

## 与已验收证据的准确差异

Root已有 `p1-batch15b-root-osbase-adapter-r1-validation.json`，在独立 API34 App UID 中运行了未改的 OS-base helper，0771/owner/process uid/gid正确，但明确 `fullCandidateProviderExecuted=false`。之前 ART helper/FD 探针分别证明其各自窄片；不把它们改名为完整provider通过。

本片直接复制并逐SHA比对**整个未修改** `FoundationSessionCandidateKeyProviderV1.kt`（含Shared OSbase类），加两个未修改纯native依赖：

- `FoundationSessionCandidateKeyPossessionV1.kt`
- `FoundationSessionCandidateCommitmentV3.kt`

ProbeRunner位于`com.boilerplate`以调用internal类型，Manifest applicationId使用全新 `com.foundation.providerprobe.b15b.r<12lowerhex>.c<case>`（每段合法Android包名且本轮唯一）；provider固定app定位来自实际 `context.applicationContext.packageName`，不是源码package名。只调用 **`FoundationSessionCandidateKeyProviderV1(actualApplicationContext, syntheticNativeValidator)`**，不调用 `forTesting`，不替换KeyBackend/Locking，不抽取AndroidLock，不做ContextWrapper，不注入noBackup路径，不注册host JCA provider/KeyStore模型。

Kotlin编译用真实Android SDK，设备运行使用系统JSONObject/Keystore/KeyInfo/Os；android.jar只作lib，不打包Android/host模型类。D8→签名APK→Root已拥有的独立API34 AVD `emulator-5558`。新目录保存完整源码、编译class、dex、APK、签名验证、源/APK SHA与命令。复用既有Root probe的SDK工具链方式，不改其旧脚本/档案。

## 固定隔离边界

- 新测试App、全新applicationId、没有sharedUserId，`allowBackup=false`、无INTERNET权限、无React/JS/业务Host组件。实际主进程和`:worker`私有Service均是普通App UID，不用shell UID/root/app_process执行provider。
- noBackup只从真实Application Context获取；native Context-only predicate及原AndroidLock完整执行。输出actual package/ApplicationInfo.uid/Os.getuid/getgid/API、OSbase及provider child/lock mode与owner，不能硬编码此前10141。文件/锁在新App沙箱，绝不读写正式App根目录/keys。
- Activity只可接受编译时允许的phase枚举用于Root重启分步，不接受路径、target/P/R JSON、安装身份、token、key alias或授权布尔输入。Service `exported=false`，不使用isolatedProcess，确保跨进程同UID/实际同noBackup/Keystore namespace。
- 只在本probe App native代码中作对抗性删/换**准确本App alias**或chmod本App目录。production provider从不删/重建BOUND/FINAL/key。每个破坏性场景使用不同新applicationId，不能“修好/删掉latch再当正常恢复”。最后卸载准确owned包；不调用通配pm clear/删除全Keystore/修改正式App。
- 未获后续实施授权前，不执行任何安装/AVD/密钥动作。

## 上游 proof 是合成的：保持单独标签

完整默认provider的真实OS机械过程将实际运行；它要求的NativeProofValidator本轮是**明确synthetic fixture validator**，不是P/R/Session/outer/WAL/真实protected source的整合验收。

native编译夹具固定synthetic installation/14-field target/credential目标。fixture私有journal存于本App不同的固定private目录，只有本测试native状态机写；持久化phase、准确expected target、actual初次tag、合成P/R/final引用的hash。fixture的“P/R”“source”“publication completed”只是测试元数据，不伪装为真实production AEAD sidecars/retained inner。

Validator每次在provider OS锁内严格检查actual app/scope/observed phase、当前fixture phase、exact target/expected tag/binding/final/credential/ticket、允许的stage；未知请求默认throw。FIRST_BINDING只有fixture被明确授权的完整synthetic first-window且无R时返回NoBindingRecord；有R就返回原target/tag/hash的ExistingBindingRecord，不把文件absence自动解释成授权。CREDENTIAL必须经过FINAL，另核synthetic current-account/generation/ticket/expiry/准确credentials；错误和未配置phase拒绝。它不是无条件Validated/no-op，但仍不证明真实业务或真实源授权。

报告固定：`upstreamProof='synthetic'`、`actualSessionCommit=false`、`actualPRAead=false`、`actualProtectedSourceFloors=false`、`businessReady=false`。实际OS INTENT/BOUND/FINAL alias是真实Keystore对象；传入finalBindingHash由合成fixture定义，本片不声称已核真实C/Session lineage。

## 推荐最小执行集：5个独立应用namespace

同一小Runner用编译期CASE、不同applicationId生成5个APK。没有设备运行时传入fake Context或替换生产backend。

### M：完整正常链、冷进程与真实action scope

1. 记录actual Context/UID/权限，调用default provider `discover()`，必须empty；只允许其固定private dir/lock被创建，不创建Session source。
2. 调用`ensureIntent`，真实KeyGenerator产生准确appfixed intent latch；独立native observer读取本App准确alias的真实KeyInfo。
3. 首次`initialPossession`：实际AndroidKeyStore生成candidate HMAC256 key，返回32B实际HMAC。将真实tag仅保存private synthetic R fixture，不输出tag/凭据。重复NoR/随后ExistingR准确重放应load-only、不增alias、不换key。
4. 停进程后由Root再次启动同App，fixture+实际Keystore恢复，ExistingR返回同一tag；不靠内存key/tag缓存。可在初次HMAC返回而合成R尚未写入的额外phase检查允许first-window重试；该授权window仍标synthetic。
5. `ensureBound`→`verifyBoundPossession`，实际bound alias新增一次；对same target/tag/hash重放不增alias。
6. `withBoundCompositePublication`的真实同步lease/checkpoint执行native计数动作；action不写Session。检查scope退出后调用、跨线程调用拒绝；不能称作真实C发布。
7. 将fixture切到明确synthetic publication-complete，再`ensureFinal`，实际final alias新增一次。重放不新增；FINAL后BoundPublication拒绝，`withFinalRecovery`只运行native计数/checkpoint，不称作真实Session恢复。
8. `credentialCommitment`在synthetic current证明下运行真实同candidate key HMAC；同目标重放一致，改synthetic ticket/identity/expired/denied-stage必须拒绝且alias不变。这不代表完成真实认证或发放业务凭据。
9. 再次冷进程，`discover` phase=final；`verifyBoundPossession`和FINAL-only动作通过，INTENT/BOUND/FINAL exactalias仍唯一。source key material从未写文件/通过API导出。
10. 所有正例后，才做本namespace终态目录对抗：native将准确provider child从0700改成0777，default provider拒绝；不自行恢复权限继续“正常链”，保留结果后卸载此owned App。

### L：已有BOUND后准确candidate key丢失

创建本App自己的正常INTENT/candidate/R/BOUND，然后仅测试native observer删除其准确candidate alias，保留真实latches与private synthetic R。default `discover`/verify/bound/final尝试必须blocked，准确candidate alias仍absent；不能新建key、删BOUND或回退NoBindingRecord。另可在本flavor独立编译子case覆盖R已存在但尚未BOUND的keymissing；不重复使用被破坏的namespace作正常基线。

### R：same-alias换成另一把同配置真实key

建立BOUND，随后本App测试native代码准确delete+KeyGenerator重建同candidate alias，配置仍GENERATED/HmacSHA256/256/sign|verify/SHA256/no-auth。独立observer必须确认KeyInfo格式完全合法。保留旧R tag；synthetic validator仍接受准确旧R事实，但provider实际Mac possession必须拒绝。`ensureFinal`不能新增FINAL。此case证明keyId/alias/合法KeyInfo不能替代实际possession；不把探针主动重建行为归为production provider会重建。

### K：真实KeyInfo错误配置

先真实`ensureIntent`，然后仅probe native代码在准确candidate alias生成HMAC256、SHA256、无用户认证但PURPOSE_SIGN-only key。真实KeyInfo必须确认为sign-only，default `discover`必须在proof授权前拒绝。若OS不支持这种KeyGenerator组合，case明确failed/unsupported，不改用fake KeyInfo补通过。

imported-origin、错误size/digest可另做新applicationId扩展，非本最小片默认承诺。正例直接确认GENERATED，不误把导入的公开测试key当正常provider key。

### S：真实同prefix未知namespace

在全新App中生成合法配置但alias为准确appfixed latch prefix下的未知phase，default `discover`必须blocked，不能忽略、重置或修复。nativeproof调用应为0。此case只证实际Keystore枚举/namespace守门；主机90例的其它坏alias不因此都算端上通过。

## 实际KeyInfo与HMAC如何独立验证

probe observer只读本App已知准确alias的真实`KeyStore.getInstance('AndroidKeyStore')`及`SecretKeyFactory(...,'AndroidKeyStore').getKeySpec(...,KeyInfo)`，记录alias匹配布尔、algorithm、origin、size、purposes、digests、auth配置；读取`getEncoded()==null`只保留布尔，不尝试导出/重构正常key。provider生产代码自身保持不读取encoded。

对possession与credential输出，用现有test-only Node reference为本次固定synthetic target生成canonical message bytes，APK只嵌已知synthetic metadata/reference消息。reference只写本轮新artifact，不运行冻结generator的覆盖写入模式、不修改golden fixture。独立native `Mac.getInstance('HmacSHA256')`直接使用真实SecretKey handle计算同message，与provider结果constant-time比较；不需要也无法用Node预测随机non-exportable key的tag。另记录实际Mac provider名称与KeyInfo.securityLevel，只作实测值，不要求或宣称模拟器具TEE/StrongBox/物理硬件安全性。

Android官方说明Keystore运算由系统处理，硬件保护等级须另查KeyInfo，二者不能混为同一保证。[Android Keystore](https://developer.android.com/privacy-and-security/keystore)、[KeyInfo API](https://developer.android.com/reference/android/security/keystore/KeyInfo)。

## 真实OS FileChannel锁与FD（M内，不换backend）

M的private`:worker` Service与Activity后台Executor分别构造default provider，记录各自PID/UID。native synthetic INTENT callback持锁约600ms，另一个进程在收到本App私有协调信号后尝试same exactIntent；必须真实等待后成功，actual alias只新增一次。协调文件/计时只用于测试，不充当source授权。provider/action不在UI线程执行，保留deadline失败原始报告，不以重试掩盖失败。[Android service process属性](https://developer.android.com/guide/topics/manifest/service-element)。

正例链完成后warmup真实Keystore/Binder，再100次verify成功+100次synthetic proof拒绝；每次返回后检查`/proc/self/fd`中准确owned provider.lock句柄为0。记录每PID总FD before/after及实际owned-target FD计数；Binder其它FD变化不偷换成provider泄漏/全App无泄漏结论。真实Android public FOS(fd)关闭链完整执行。

## 报告、复跑与清理验收

- 每阶段报告actualapp/package/API/UID/GID/PID、root/file modes、实际alias数量/metadata、fresh/cold phase、MACHMAC比对布尔、proof调用stage计数、expected rejection/action/FD结果；不写tag/rawHMAC/token/private key/私密link。
- `productionFullSourceExecuted=true`、`defaultBackend=true`、`defaultAndroidLock=true`与`syntheticProof=true`同时存在，不能只展示前者。记录源码与class/dex/APK/sourceFixture/reference消息SHA，不能用SDK编译或旧host90替代端上case。
- 原始AndroidResult、异常类别/公开error code、APK安装和重启顺序、每case预期/实测单独保存；不在出现真实KeyInfo不兼容后偷偷改prod校验或换模型。
- Root指定serial5558检查API34及owned AVD；全程不操作5556/formal应用、Root正式服务/设备fixtures。每个owned包运行完卸载，保存pm路径absent；Root自己启动的5558最后停机。只删除本轮UUID artifact/tmp或准确owned package，保留本地源码/报告/APK用于审核。
- wholeclass OS/Keystore证据不等于真实P/R/C/source-floors/Session/typed-attach业务闭环，也不等于API24/厂商机型/物理电源丢失/TEE验收。对上游proof与业务门禁仍明确未完成。

建议先按上述5个native固定case实现；若Root希望缩减，可先M/L/R三个namespace核关键真实链，K/S作为第二修订；不得将未运行case算通过。当前不创建APK或设备动作。
