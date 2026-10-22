# Android P/R App UID 探针：实际结果与 canonical existing-root 修复

状态：执行和精确清理完成，源码/产物待 Root 最终只读验收。**限定为生产 P/R 文件实现、真实 AES-GCM、指定 existing-only Store 路径；不启用 Session3 业务或 Host。**

## 真实发现与最小生产修复

首轮 `com.foundation.prprobe.b15b.rdaeec90423dd.cn` 在普通 App UID 10141/PID2068 的首次 persist 失败，P/R 均未写出。没有执行后续 T/F/K，也没有把失败改写为通过。

同一个失败 APK/进程通过获批的有界 JDWP/JDI 取得 `ActivityThread.currentApplication()`，只观察 Context/Store 路径、逐层 lstat 和默认 guardRoot 异常位置：

- Context noBackup 与 `Store.candidateEnrollmentRootExisting` 返回 `/data/user/0/<本包>/no_backup/...`；Java canonical 为 `/data/data/<本包>/no_backup/...`。
- 原生 lstat `/data/user/0` 为系统 symlink；noBackup 为0771、私有 root 为0700，owner与App UID正确。
- 默认 `Sidecars.AndroidFiles.guardRoot` 在源码第122行 canonical equality 处拒绝。未调用 AEAD/inventory、读取 key/tag/cipher/plain payload，未改变字段或文件。
- 诊断结束 resume/dispose，准确 debug forward 已移除；同 PID 继续响应并保存原失败 UI 证据。此诊断不是额外通过用例。

Root批准后只修改 `FoundationSessionPackage.kt` 的 **`candidateEnrollmentRootExisting`**：使用既有 `FoundationCandidateTrustedOsBaseV1(Context)` 捕获并复验实际 OS base，拼固定 canonical existing child；child 必须目录、非 symlink、owner当前 UID、精确0700，dev/ino/uid/gid/fullmode 前后及 finally 保持；材料存在性检查继续 load-only。缺 root 不 mkdir，不创建 marker/key，不放宽 Sidecars/Stage guard，也不改旧 legacy root/composite 或新增 source/业务授权。

作者源冻结：

- `FoundationSessionPackage.kt`：`c38c3d4ed6014dc2ed833069f64e4ed5af03f3900026fe1e2354f7d057e1066e`。
- 新 `android-candidate-existing-root.test.mjs`：`86cc33364fa39ecd067cb637490ac0945f621cc97223789059abf7d3238afdba`。

回归直接抽取该生产方法及完整 TrustedBase helper，在明确的 host Context/Os 元数据模型中执行12个场景：Context alias、旧实现 lexical 对照、missing root、symlink、错 mode/special bits/owner、缺 marker/key、child替换、执行中 mode/base改变。1 suite/12内部场景通过；wrong-owner属于合成metadata，不计端上授权证据。先前模板错误与清理权限失败日志均保留；最终日志为 `p1-batch15b-android-pr-appuid-r1-root-method-host-r3.log`。

执行命令：`FOUNDATION_ANDROID_EXISTING_ROOT_TESTS=1 <bundled-node> --test packages/foundation-native-debug/android-candidate-existing-root.test.mjs`。这是主机模型证据；下面的全新 App UID 才是实际 Android 运行证据。

## 全新 r2 namespace：准确分项统计

首轮失败包已准确卸载后，用新 run `a30c44f51c09`、独立新包重建22个完整未改生产 TU（其中 Store 只有上述批准修订），重新验证。没有复用失败数据声称跨包恢复。

| 包后缀 | 实际UID | 完整passed native阶段 | 这些阶段的命名断言 | 额外事实 |
| --- | ---: | ---: | ---: | --- |
| `.cn` | 10142 | 4 | 11 | seed/cold read/replay/terminal tag tamper |
| `.ct` | 10143 | 3 | 7 | 另1次 driver观察的真实自kill；不计native命名断言 |
| `.cf` | 10144 | 2 | 4 | files阶段失败；此前到达的2个positive row单列，不计整阶段通过 |
| `.ck` | 10145 | 3 | 7 | 安装AES key删除后load-only拒绝且不重建 |
| `.cf2` | 10146 | 3 | 11 | 补充包；hardlink创建EACCES13另记unsupported，不计通过 |
| 合计 | — | **15** | **40** | **1 native失败阶段、2个失败阶段已到达positive row、1 driver kill观察、1 unsupported** |

实际从原方案4包扩为Root另批的5包；不能写“42/42全通过”，不能把F2补测倒填原F的errno或将原F失败抹除。总计17阶段条目，其中15 native完成通过、1 native失败、1 driver kill观察。seed内缺 root/marker/key的3个实际 existing-only检查是重复内部检查，未额外扩充上述命名断言数。

完整包前缀为 `com.foundation.prprobe.b15b.ra30c44f51c09`。所有阶段实际普通 App UID；使用真实 Application Context、系统 JSONObject/Os/KeyStore/Cipher，未使用 ContextWrapper、host KeyStore、Os/React stubs、截取的 Store 或正式包旧内联 class。每个阶段冷启动新 PID。

## 指定生产路径实际执行了什么

完整 TU 经新 artifact Gradle application 编译，实际执行：

`Sidecars.persist/read` → 默认 `AndroidFiles` → 真实 no-follow/read/write/fsync/rename/readback；

`ExistingInstallationCrypto` 只转发 → 真实 `FoundationSessionStore.candidateEnrollmentCryptExisting` → `requireExistingV3Material` → `compositeCrypt` → `key(false)` → AndroidKeyStore AES-GCM。

N验证实际持久化P/R、冷读相同rawHash、formal replay不重新seal、错误app/install/purpose/tx的AAD拒绝、随机IV产生不同cipher、canonical envelope内的GCM tag篡改拒绝且不修复现场。使用了新API返回的可信 canonical root，默认文件守门未替换。

probe native只在自己的首次 bootstrap 明确创建 **synthetic** AES256安装 key和UUID marker；后续生产方法始终load-only。真实 KeyInfo为AES/256/GENERATED/ENCRYPT|DECRYPT/GCM/NoPadding，encoded为空、软件模拟器securityLevel=0。generation spec要求randomized encryption，实际不同IV/cipher对照通过；不把spec字段冒充KeyInfo存在的getter。

P/source/floors/C引用、R tag是编译固定的 synthetic metadata，未建立真实旧 `state.enc`、floors、C/asset/inner或candidate HMAC/OS latch。各报告保留 `realLegacySessionKeyProvenance=false`、`realSourceAuthorization=false`、`realBootAuthority=false`、`actualSessionCommit=false`、`businessReady=false`。有实际成功AEAD调用的phase才将 `actualPRAead=true`；F2纯文件phase为false。**AEAD真实不等于P/R/source入主授权真实。**

caller锁为native boot-order fixture lock → 真实 `Store.locked`；fixture不冒充Boot ledger authority。预算使用真实 `BudgetV1.AndroidInventory`，mandatory测试admission只加不减、保守1MiB上限及真实可用空间检查；没有fake C/auxiliary receipt，没有将其计为完整 `BudgetV1.preflight`/16MiB publication计划通过。

## T：真实进程cut与证据来源分离

T调用正常R persist，仅在publish前使用转发wrapper，其它文件调用全部执行原AndroidFiles。真实temp已由生产流程完成file-fsync、读回及parent-sync；native marker写入public diagnostic后杀死自身PID2637。driver观察准确PID已消失、temp存在/formal无，并force-stop该owned包避免自动重启；没有额外PID出现。

冷PID2685先默认read，准确temp为PRESENT，未隐式提升；随后默认persist原body提升原rawHash，seal=0。PID2731的formal+temp冲突保留并拒绝。没有把这个测试称为电源丢失或断电耐久验收。

- `T/result-cut-native-raw.json`：从App当时保留的marker只读拉出的**精确原始bytes**，SHA `0df24c4b2e6c44447f5523d4b3fc08fce1b2c8cb91145de322c2ecc5ffffca9e`；没有passed/completed/driver字段。
- `T/cut-driver-observations.json`：PID/force-stop观察，以及从当时保存的`cut-filesystem.log`导出的temp/formal事实和日志SHA。
- 原 `T/result-cut.json` 保留原bytes，明确是native字段与driver观察组成的 **composite**，不称native原始输出。

## F/F2：真实平台限制，未伪造hardlink验证

原F的seed及坏temp拒绝通过；files阶段regular读/同步和symlink拒绝完成后，probe自身创建hardlink抛ErrnoException。原报告未记录errno，保留原失败，不倒填后来的值。

Root另批全新F2，只在 **创建hardlink的Os.link调用处** 精确捕获EPERM/EACCES；实际返回EACCES(13)，记录unsupported、`productionReadExecuted=false`、`countedAsPassedAssertion=false`。其它错误不吞；没有chown/提权/放松OS策略或用模型替代。**本片未在端上覆盖nlink2的生产read拒绝。**

F2每种文件fixture都在真实TrustedOsBase的固定canonical base下新建独立目录，并先默认guardRoot正常对照；随后真实验证symlink、FIFO、0644文件、0777根目录、未知private sibling拒绝。这样0777/unknown不能被Context alias的提前拒绝冒充。所有fixture均非业务store，不重置坏P/R继续声称正常恢复。

## 构建、产物与范围限制

- 新artifact工程、私有Gradle用户目录及复制的modules-2副本；未运行Root工程build或写其共享缓存。缓存不归档。Gradle9.0.0、AGP8.12.0、Kotlin2.1.20、SDK35、运行API34。
- N/T/F/K/F2实际Gradle构建分别31s/15s/14s/14s/16s，均成功。保留真实编译警告和Gradle deprecation，不声称warning-free。
- 22个生产完整TU逐源SHA及APK内对应编译产物固定；每包保存其实际生成的BuildConfig.java/class，APPLICATION_ID与本包精确匹配、enrollment=false/policyHash空。应用无React初始化/JS/业务Host；APK仅依赖动态receiver权限，无INTERNET。
- Gradle配置逐步增加F2 flavor；最终累积配置归档，各早期variant的实际生成BuildConfig、精确源码、class/dex/APK与执行结果分别保存。未将最终F2 probe源倒称早期N/T/F/K的原编译输入。
- `resolved-dependencies.json`保留144个compile/runtime artifact条目的版本、类型、bytes、SHA；真实 `react-android:0.84.0` release AAR SHA为 `b4d0698588eb6b05fceddeca83a23810436b0dc72ad5a76a43791f675786c199`。不归档整个依赖缓存。
- 五包各有公开原始结果、截图、UIAutomator XML、activity和widget统计；各完整正常返回阶段准确owned Session文件FD归零。没有全App FD/跨厂商/TEE/物理断电结论。

只修candidate existing-root，不声称其它旧composite/legacy lexical路径已统一或已做真实P/R/C/FINAL/Session attach闭环。schema3业务与Host保持关闭，正常source授权仍需后续真实集成验收。

## 清理与冻结入口

新r2证据根为 `artifacts/p1-batch15b-android-pr-appuid-r2/`；`report.json`是准确分项，`source.json`为显式白名单，包含原始结果、源码/配置、生成BuildConfig、class/dex/APK、命令日志和公开runtime证据。排除private Gradle/Android缓存、签名keystore/密码、运行时P/R cipher/plain payload及任何key材料。源码中的固定synthetic metadata不是从App拉取的私有payload。

五个owned包均准确卸载Success，随后pm path空/run-as拒绝；旧失败N仍缺失；自启5558已关闭，未操作5554/5556、正式App或服务。卸载后未独立枚举已删除UID的Keystore，清理证据不超出实际pm/run-as观察。

首轮失败归档独立保留：`p1-batch15b-android-pr-appuid-r1-failed-N-source-and-evidence.tgz`，SHA `dccb7cc190cd97b2b1164ea662b8f3242f457e2cb6523687789cd504b6219c30`。r2不会覆盖其源码/结果或重标成功。
