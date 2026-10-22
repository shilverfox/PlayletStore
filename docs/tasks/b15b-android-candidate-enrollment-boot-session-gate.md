# Android Boot / Session 候选入主早恢复屏障

本片在真实 native 入口接入门禁，默认关闭；不增加 schema3 business reducer/attach、不自动首次入主、不授四域 ACK/业务认证或新 capability。既有 publication r1、251 与 Gradle 证据保持原档，本片为新 revision。

## 实际接线

`FoundationBootLedger.locked` 在 Boot OS lock 已取得、原 work block之前调用新 `FoundationCandidateEnrollmentGateV1.preBootCheck(context)`，因此 begin/snapshot/realm/reload/retry/session-gate 的原 read/fresh/tag/secret(create=true)/write 均在检查之后。允许先建没有身份意义的 Boot 目录和 state.lock；候选异常不创建新 Boot HMAC key/state，不因异常生成新安装身份。

`Store.locked` 在创建式 root/state.lock之前只读观察；`read/write/persistedPayload/writeV3/controlledMigrationV3/routePersistence` 有旧消费者 barrier，不能先执行 ordinary recover/GC 再依赖旧decoder拒绝 schema3。缺 installation 与 AES key(create=true) 的真正创建分支有 fresh backstop，已有 installation/key(false) 不递归回调 gate。Root观察使用 canonical native OS base追加固定root与lstat；observer不mkdir Sessionroot，不创建 source/key，provider lock先释放再读Session，不重入Boot/Session锁。

`FoundationSessionModule.attach` 在实际 Boot→Session scope 先拒绝重复 owner，再调用唯一 `recoverBeforeAttach`，位于任何旧 read、fresh source、realm/revision bump之前。已有事务按准确原 C/P/R/native floors/private key恢复，完成FINAL与GC后返回 Schema3BusinessUnavailable，真实bridge fixed `E_SESSION_UNAVAILABLE`；不设置attachedBoot，不修改原公开 fence/credentials/receipts为新realm，不让旧v2Host把恢复当业务ready。

Publication新增只读 `observeExisting` 及受控 `resumeExisting`，复用原验证/发布实现。没有 C/P/material 时不会自动首建；无P但准确原staged/temp C的恢复模板从真实native candidate中取出，去掉待重建的asset引用，再核旧source/完整floors/公开与credential/历史映射保留，不接受JS虚构目标、不重新seal C。INTENT第一窗口可尚无R；完整R-temp必须load-only核既有TAG并由attach显式persist恢复。所有授权P必须formal，BOUND/FINAL的R也必须formal。FINAL有staged/temp C仍保留拒绝，FINAL无C按永久P/R+实际stable successor验证，不复活旧Craw。

## 固定配置与发行边界

新 Android BuildConfig字段：

- `FOUNDATION_CANDIDATE_KEY_PROVIDER_ENABLED`：默认实际boolean false。
- `FOUNDATION_CANDIDATE_KEY_SIGNING_POLICY_HASH`：默认空字符串；enabled必须64lowerhex，false必须空。

Gradle属性仅是构建输入 `foundationCandidateKeyProviderEnabled` / `foundationCandidateKeySigningPolicyHash`。未提供使用默认；显式空/非法flag、partial hash、false+非空均构建失败。native再核配置和真实 `applicationContext.packageName == BuildConfig.APPLICATION_ID`；没有 Intent/JS/远程/env运行时开关。hash是构建绑定输入，**不是**当前签名证书或最终防降级证明。最终发行CI必须核实际包/signing policy及已启用版本不得降成无门禁构建；当前未实施该发行闭环，默认disabled不代表已保护未来enabled安装的降级。

## 本片证据

新的实际Gate/Boot/Store/原attach方法harness **21/21，0 skip**，完整SDK编译通过。host只替换唯一 native OS adapter constructor；Gate控制逻辑、Boot、Store、attach body、publication、codec/WAL/engine是真实源码。SDK编译使用原始生产factory，不使用host替换。Keystore/KeyInfo/protected-store/Android Os是显式host模型，JCA与NIO/fsync/FileChannel OS lock真实执行；不算Android App UID或真实AndroidKeyStore实测。

覆盖：fresh preBoot不建Sessionroot、正常v2 attach；配置拒绝；INTENT/BOUND/FINAL/orphan-key整root丢失零新Boot身份；旧读写/private persist零普通GC；actual attach恢复后unsupported不bump；Ctemp无P、Rtemp旧TAG、formal R守门；原installation缺失不重建；每Boot scope重读；两个真实JVM的Boot锁竞争；同一实际v2 owner第二次attach在任何read/recovery/bump前拒绝；实际SIGKILL中断durable inner之后的新JVM attach恢复（非仅抛异常）。该SIGKILL是主机JVM进程，不是设备或断电测试。

真实Gradle配置源码块由本机Groovy执行，**13组输入**（1 Node suite），正常default/true/false与空flag、大小写/长度/换行/引号/hash缺失等；不只用正则模仿Groovy分支。Android app完整Gradle native编译由Root后续独立执行，不把抽取+SDK当完整React bridge二进制验收。

旧primitive harness隔离采用明确disabled-only double，每次调用必须编译flag=false，否则throw；它不是真实gate证据、不授权任何enabled路径。新21项与实际SDK才是门禁证据。4份旧harness只适配静态依赖，不放宽原断言。所有原失败（host internal可见性、测试SDK参数排列、orphan appHash漏length frame的fixture错误）保留，修正后从头复跑；未把fixture错误定性生产漏洞。

```sh
FOUNDATION_NATIVE_CANDIDATE_GATE_TESTS=1 node --test \
 packages/foundation-native-debug/android-candidate-enrollment-gate.test.mjs \
 packages/foundation-native-debug/android-candidate-gate-build-policy.test.mjs
```

准确原生/旧基线回归数、源码SHA和重跑命令在本片manifest，不把重跑累加。测试独占临时目录在after hook清理，SIGKILL仅自建JVM，无设备/App/安装数据/真实keys/services操作。

仍待：Root全Gradle编译与独立审阅；真实App UID/Os/Keystore全流程；schema3 attach/reducer/业务认证与四域producer；最终签名发行防降级闭环。当前不是完整Session v3 ready。

## Android OS base 兼容修订与历史证据

冻结前核实 Android `ContextImpl.getNoBackupFilesDir` 使用 0771 建立 no_backup；此前 provider r3 和新 Gate WIP 的 0700-only OS-base 条件会拒绝正常 enabled App。发现前 290 个 Node 窄片（268旧基线、21 Gate、1 Groovy）只证明相应主机/SDK范围，不能证明实际 App 可启用。AOSP 原始实现见 https://android.googlesource.com/platform/frameworks/base/+/refs/heads/main/core/java/android/app/ContextImpl.java 。Root 独立 API34 普通 AppUID 观测 `artifacts/p1-batch15b-root-android-context-probe/result.json` 确认为 mode0771、owner/process uid/gid均10141；该探针没有执行新 predicate（policyEvaluated=false）。

Root批准 provider r4 中的同一 native `FoundationCandidateTrustedOsBaseV1`，Gate与provider复用。只从真实 Context 取 OS base，不接受调用者传路径；必须 directory、owner==Os.getuid、精确0700或0771且无special bits，0771额外gid==Os.getgid。native路径与canonical路径的dev/ino/uid/gid/fullmode须一致；每operation前后保持捕获identity。provider private child、Sessionroot仍0700，files仍0600。11个新增native predicate用例校验wronggid/uid/worldwrite/其它mode/specialbits/symlink/file、replacement inode、gid/fullmode/device变化与正常multiuser UID；这是实际pure predicate+SDK证据，不是Android filesystem race实测。

修订后最终 Gate21 + Groovy1（13输入）重新通过；provider90个模型+SDK与2 JVM锁另见r4。首轮host double缺失st_gid/getgid造成的编译失败完整保留，修正的是测试模型声明，未放宽生产原生判断。真实AppUID完整enabled恢复/Keystore/Os adapter仍待后续Root验收。
