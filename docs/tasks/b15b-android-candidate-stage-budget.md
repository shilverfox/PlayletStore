# Android inactive C staging 与 phase budget

新增 `FoundationSessionCandidateCompositeStageV1`、`FoundationSessionCandidateEnrollmentBudgetV1`，仍是 native-private primitives。没有生产消费者、没有实际 OS BOUND/P/R/full-source proof胶水、没有Boot/attach前恢复或业务授权。Android Os 两个实际adapter仅SDK编译；执行的是实际Kotlin/JCA与host NIO文件adapter，不能将其称为Android普通AppUID或正式设备验收。

## Staging

仅接受既有真实engine `PreparedEnvelope` 所解析的准确Craw，不重新编码/seal，也不分配新tx。固定 `candidate-key-composite.enc` 在active engine目录之外，普通recover看不到它；唯一 temp 为 `.candidate-key-composite.enc.part`。存在记录只能准确重放，partial/不同bytes/多副本均保留blocked。`pendingRaw`只返回未授权的私有raw，不当INTENT、first-window或成功发布receipt。

`stage` 必填 readonly native stable-source/fullfloor admission 和真实phase preflight；`promote` 必填 native BOUND/P/R/possession/prefix admission，调用者持Boot→Session→provider锁。test中的授权是明确模型，未实现的caller不得传noop。

真实adapter检查native固定root、root0700/file0600、owner/nlink、canonical/nosymlink、同dev、rename前后inode与准确raw；同FS rename将stage变成active `network-legacy-v3/outer.prepare`，不是复制再删。stage/temp/active未知结果重试都重新file+parent同步；promotion重过两个父目录门禁。异常不删除唯一耐久副本、不覆盖猜测。readonly `pendingRaw`不做sync。

## Full-root byte planner

从实际inventory全部文件计算，**不按固定名字直接扣减**。当前state必须匹配C.source或target hash；C只允许stage/temp/active准确一处且hash/bytes匹配；asset实际hash/bytes匹配已认证C的reference。P/R/inner要mandatory native auxiliary verifier返回与当前文件准确bytes/hash绑定的proof，否则blocked；接口不替代P/R AEAD、R possession或actual strict inner验证。P/R双副本、未知private前缀/engine私有文件拒绝。其它已允许owned临时文件全部计O，不sweep。

`A` 当前source实际文件、`T` target cipher、`C`原outer raw、`S`asset cipher全部由真实产物计量，`W=2MiB`、`PR=147456B`、`Q=4096B`不变。source阶段：

```text
O+PR+Q+max(A+C, A+C+2*S, A+T+C+S+2*W, T+C+S+W)
```

A和target atomic temp T在2W之外独立计费；C rename只一份。实际target已经active时，过去的source/temp阶段不重预约，剩余 `O+PR+Q+T+C+S+W`。每个现存准确角色只扣一次，其它实物计O。要求peak≤16MiB且available≥peak。whole-byte逻辑预算不声称filesystem物理块或KeyStore DB受此上限控制。

实际Android inventory nofollow/owner/nlink/permissions逐项读回，完整UTF8/AEAD后各raw实际size/hash，不从文本字符估计；遍历≤1024节点、深度≤8，零长度仅固定state.lock，异常保持failclosed。nativeaux不得重入已持上游锁或create key；它是未接好的native proof契约，不能交给JS。

## 验证

actual **25/25、0skip** +全部相关production helper Android SDK编译。测试执行真实host文件、fsync、同inode rename及JCA；source/BOUND及P/R验证是明确native模型，AndroidFiles/AndroidInventory不称device运行。

包括staging不污染active、原inode/raw/nonce/tx保持、唯一temp/rename/父目录未知切点、新instance重试、shortwrite/不同/符号/双副本、source/BOUND/budget拒绝零写，实际FS16MiB exact与+1、1MiB source/target+12000 hashes大C边界、C不双计、available不足、未认证P/R不扣减、target后剩余phase。未知切点为throw+新JVM，非电源损坏；不依靠用户App或真实系统key。

```sh
FOUNDATION_NATIVE_CANDIDATE_STAGE_TESTS=1 \
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node --test \
 packages/foundation-native-debug/android-candidate-composite-stage.test.mjs
```

## 下一层仍需做

- 实际Store/P/R/provider mandatory proof与这两个primitives消费接线；当前只是host harness消费。
- FINAL且出现staged C：blocked保留，不能重新publish/adopt/删除。
- FINAL+C/WAL均GC后新进程：P/R重建finalBindingHash+OS marker，再真实stable/asset/完整floor/合法successor，不依赖旧C。
- 新private GC：inner/outer unlink成功但parent sync未知，重试“已缺失”也重过准确父目录sync；readonly读保持零写。当前已验收WAL旧private cleanup尚未补此新glue门禁，不能将其称为断电完整恢复。
- App-fixed discovery在Boot任何新key/installation创建前、Session同次attach bump前恢复；默认关闭，不开启生产capabilities。

证据与SHA在 `artifacts/p1-batch15b-android-candidate-stage-budget`。未操作设备/App/服务/实际Keystore。
