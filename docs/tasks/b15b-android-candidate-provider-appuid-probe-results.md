# Android App UID candidate-key provider：实际隔离探针结果

状态：实际执行完成，等待 Root 独立验收。本片只新增 `artifacts/p1-batch15b-android-provider-appuid-r1/` 中的探针、构建产物、原始证据和本文；三份 production 源码未修改。没有启用 schema3 Session/Host/business。

## 实际结果

在 Root 专用 `foundation_b15b_ui_probe_api34` / `emulator-5558` 上，五个全新 applicationId、普通 App UID 执行了 **10 个阶段、22 个命名断言，全部通过**。200 次重复验证是一个 FD 断言的循环，不另计 200 个用例。实际 AndroidKeyStore 为软件模拟器，`KeyInfo.securityLevel=0`。

| 包后缀 | 实际 UID | 阶段 | 命名断言 | 实际执行范围 |
| --- | ---: | ---: | ---: | --- |
| `.cm` | 10142 | 6 | 16 | cold race / init / bind / final / observe / terminal permission |
| `.cl` | 10143 | 1 | 1 | BOUND 后删除准确 candidate key，discover/final 拒绝且不重建 |
| `.cr` | 10144 | 1 | 3 | 同 alias 重建合法配置 key，HMAC 不同，possession 和 FINAL 拒绝 |
| `.ck` | 10145 | 1 | 1 | OS 实际接受 SIGN-only key；provider 在 proof 前拒绝 KeyInfo |
| `.cs` | 10146 | 1 | 1 | 实际 appfixed prefix 未知 alias，provider 拒绝且 proof 调用为零 |

完整包前缀为 `com.foundation.providerprobe.b15b.r91ea79303e6c`。M 六阶段使用六个不同 PID；跨进程 worker 与主进程同 UID、不同 PID，实际等待 provider OS 锁 **909ms**。所有包均未声明 INTERNET/sharedUserId，`allowBackup=false`；worker `exported=false`。Activity 仅接受固定 phase，不接受路径、身份或授权输入。

## 哪些是真实生产函数，哪些仍为合成上游

完整复制并逐 SHA 比对以下三个 production 文件；使用默认构造器 `FoundationSessionCandidateKeyProviderV1(context.applicationContext, validator)`：

- `FoundationSessionCandidateKeyProviderV1.kt`，包含真实 Context OS-base helper、Android FileChannel lock、默认 Keystore backend。
- `FoundationSessionCandidateKeyPossessionV1.kt`。
- `FoundationSessionCandidateCommitmentV3.kt`。

没有调用 `forTesting`、注入 backend/lock、包装 Context 或从 JS/shell 提供 root。编译的 Android SDK 仅作库，实际 APK 在 App UID 下使用系统 JSONObject/Os/KeyStore/KeyInfo/Mac；不是 host 模型或 shell `app_process`。

实际 candidate metadata：HmacSHA256、256bit、GENERATED(origin 1)、SIGN|VERIFY(purposes 12)、SHA-256、无需用户认证，`encodedIsNull=true`。正常 provider 未导出密钥；native observer 只记录 encoded 是否为空的布尔。独立 Python stdlib reference 编码器产生本轮固定 synthetic message，原生用真实 SecretKey 的 `Mac` 对照 provider 输出，只报告相等布尔；不输出 raw tag。实际 Mac provider 为 `AndroidKeyStoreBCWorkaround`。

**上游 NativeProofValidator、P/R/source/finalHash 和业务目标仍为明确 synthetic native fixture。** 实际 INTENT/BOUND/FINAL alias、key、HMAC、OS lock、目录权限、action lease/checkpoint 均由生产类执行，但 publication/recovery action 只返回测试计数，不是 Session 写入。报告逐阶段同时保留 `productionFullSourceExecuted=true`、`defaultBackend=true`、`defaultAndroidLock=true`、`syntheticProof=true` 和三个 `actualSessionCommit/actualPRAead/actualProtectedSourceFloors=false`，`businessReady=false`。本片不证明真实 P/R/C/floor 授权闭环。

## 权限、FD 与界面证据

真实 Application Context 的 noBackup 为 **0771**，owner UID/GID 等于进程 UID/GID；provider 私有目录 **0700**、lock **0600**。M 末阶段将本包准确 provider child 改成 0777 后，默认 provider 拒绝；该 namespace 保持终态直到卸载，没有修复后复用。

M observe 完成 100 次正常 verify 和 100 次 synthetic proof 拒绝；每次结束后准确 owned `provider.lock` FD 为零。进程总 FD **96→110**，保留原值，不声称全 App FD 稳定或已定位其余 FD。M 主进程与 worker 使用真实同 UID 跨进程 FileChannel 锁。

五个包各有原生 TextView/ScrollView 截图、UIAutomator XML、activity dumpsys 和 widget 统计；截图均为 1080×2400。M capture 对应 observe 阶段。K 早期 `dumpsys activity top` 因历史后台 activity dump 超时，未包含当前包；原失败日志保留，随后用只读 `dumpsys activity activities` 成功获取 topResumedActivity 及截图/XML。没有重新执行破坏性 K 测试来补界面。

## 保留的失败与未执行范围

1. `failed-build-M-r1/`：probe Kotlin typealias 不能访问 nested 类型的编译错误，修复仅发生在 probe。
2. `failed-runtime-M-r2/`：旧 probe observer 错用 host 模型 purposes=3；真实 Android SDK SIGN=4、VERIFY=8。真实 provider/HMAC 已执行，observer 随后失败。旧 APK、源码、结果保留；准确卸载旧包后使用全新 applicationId，生产校验未放宽，该失败不计为通过。
3. SDK 35.0.0 D8 对 Kotlin2.1 metadata 发出兼容警告，退出码为零，实际 ART 执行成功；L/R/K/S 完整构建日志保留警告。M 原 builder 未保存成功命令 stderr，因此不声称 M 构建 warning-free，也未倒填原日志。Kotlin constructor/copy 编译警告同样保留。

原计划建议但本片**未运行**的内容包括：首次 possession 尚未写 R 前重试、同 credential replay、changed-ticket/expired/denied-credential-stage 负例、L 的独立 verify/bound 尝试、imported origin/size/digest 组合。没有因这些建议扩大终态 M 重建范围。不能把 host/provider 其它模型用例计算为本次端上通过。

不声明 API24、厂商机型、物理设备/电源丢失、TEE/StrongBox、真实业务授权或 Session3 可用。KeyInfo 合法只证明配置，本次 R 实际换钥拒绝进一步证明 alias/KeyInfo 不能替代 possession。

## 证据与清理

本地证据根目录：`artifacts/p1-batch15b-android-provider-appuid-r1/`。

- `report.json`：准确分项、边界、FD 和 cleanup 汇总。
- `M/result-{race,init,bind,final,observe,permission}.json`；`{L,R,K,S}/result-suite.json`：原始 App 报告。
- `run-M-r3.log`、`run-{L,R,K,S}.log`：阶段执行结果；M permission 原始结果在其 JSON 中。
- 每个 case 下 `production/`、probe/fixture/Manifest/Activity、真实 `.class`、`classes.dex`、签名 APK、`build.json`、截图/XML/activity。
- `source.json`：所有归档文件及三份只读 production 输入 SHA；相邻 `.tgz` 和 archive manifest 供 Root 独立复核。
- `cleanup.json`：五个准确 owned 包均 `uninstall Success`，随后 pm path 空且 run-as 拒绝；旧失败包仍缺失；自启动 emulator-5558 已关闭并从 adb inventory 消失。

签名材料只存在构建期间外部 0700 临时目录，finally 删除；不归档 keystore/密码。raw HMAC/tag 只留 App 私有 synthetic fixture，未拉取、写日志或公共报告；卸载时一并移除。卸载后没有独立枚举已删除 UID 的 Keystore，因此清理证据准确限定为包路径缺失与 run-as 拒绝。没有操作 5554/5556、任何正式 App、服务或 runtime fixture。
