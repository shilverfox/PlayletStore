# B15b Android 精确候选提交原语

状态：新增私有原语，等待Root独立审查。**不是计划A2，不接自动迁移或正式Session入口**；不提供React方法、完整v3 capability或完成回执假实现。A1类/共同cases/tests、B15a/A1/r2旧证据保持冻结。本片只新增WAL受控入口与独立测试，原普通commit/recover行为及账本/WAL上限保留。

## API 与调用边界

`FoundationRecoverableCommit.kt` 新增：

```kotlin
fun commitPrepared(
  expectedPlan: JSONObject,
  validateDurablePreparedAuthority: (JSONObject) -> Unit
): FoundationPreparedCommitResult
```

三个私有结果两端统一：新建/重建内层WAL为 `COMMITTED`；已有同一内层WAL恢复为 `RECOVERED`；无内层且exact target已经完成为 `ALREADY_COMMITTED`。它们不是Session/域cleanup receipt，也不作为业务准入。

expectedPlan为完整原WAL1 inner对象，exact字段：`formatVersion/transactionId/domain/appId/installation/beforeCipherHash/candidateHash/candidateCipher/floors`。tx由native预分配，Android为canonical lower UUID；候选为原始精确密文的canonical base64，不能重新加密等价plaintext。floors必须按该helper实例固定顺序；正式Session为network→debug→commit，其before/after相等或严格+1，commit.after绑定candidateHash。非空commit.before还必须绑定beforeCipherHash。普通commit仍自行生成UUID，不改其既有格式接受范围。

**mandatory verifier没有默认值，也不是JS callback或operator ACK**。每次允许的before/pending/after分支，都必须从固定且仍耐久的外层prepare重新读取/AEAD认证，校验完整source cipher hash、安装/app/domain、真实完整source floor记录和精确派生after，再逐字段核对整个expected inner（包含tx、before、exact candidate及固定floor rows）。Android只有version/digest的Keystore alias不能单独证明tx；不能仅凭allafter返回成功。验证器得到防御性JSON副本，修改它不改变随后提交的计划。

本片没有实现完整生产composite reader；future native caller必须提供真实验证器并在同一原生gate内调用，**不能用空函数占位接入**。现构造器已有的optional `prepared` hook与此mandatory verifier不同，不能混用作授权。外层prepare从nested提交到完成校验期间始终保留；它已经移除或无法验证时，私有入口无证据拒绝，而不是补receipt、reset或重生成tx。完成后的coordinator应走已认证Session/asset的正常最终状态，不在外层GC后盲调本API。

## 状态与副作用

1. 防御性读取完整expectedPlan，按原上限、strict schema/context/hash/fixed floors校验；没有自动recover。
2. 若有普通WAL，先认证解码并比较整个计划；tx、source、candidate或固定rows不同，拒绝且零recover/advance/prune/GC，甚至不调用外国candidate的payload callback。
3. mandatory verifier重新证明仍耐久的外层authority。原active和真实floor必须是exact before/after合法前缀；第三值、非前缀、candidate已active但floors未全after都拒绝。
4. 校验原candidate payload，复用原floor/publication策略。已有same-plan WAL才能finish。没有inner但authouter证明合法prefix且active仍exact source时，允许重建同tx/同candidate/同fixedrows的普通WAL，读回认证后向前完成。
5. 没有inner、active为exact candidate且全部floors精确after时，仅验证后返回ALREADY_COMMITTED；零写入、floor advance、prune和GC。

不得调用普通recover来“先清现场再比较”。future boot/ordinary mutation的外层迁移恢复路由仍是后续任务：本入口不会让现普通loader自动发现外层prepare，也不能据此声称跨文件迁移已完成。普通WAL/candidate仍原限制，新的4MiB composite purpose/64KiB metadata/16MiB磁盘峰值由后续外层实现负责，不在本片偷偷扩容。

## 测试

`packages/foundation-native-debug/android-prepared-commit.test.mjs` 直接编译新原语及现生产metadata/Debug/Network策略，使用真实host FS、fsync、flock、原子rename与AES-GCM。外层为明确的test-native authenticated adapter：它真实从固定文件解密、核整个plan/full source及实际prefix，不是返回true的mock；但它不是完整的生产Network legacy composite或Android Keystore provider。

21项覆盖：exact预分配提交；无inner完成重放零写；七个中断点same-plan恢复；四个合法prefix缺inner从durable outer重建同计划；两个foreign ordinary WAL零恢复/零GC；completed错tx与缺outer拒绝；坏outer及重新认证但错source拒绝；第三cipher、candidate提前、未知/非前缀floors；错scope/hash/tx/rows/schema；持久inner读回损坏在floor前拒绝。新证据不冒充设备断电/SIGKILL。

旧56项相关原生/FS回归全过（含普通commit/recover、NativeStore/Image适配、Debug及A/I Network guard），Host renderer31项全过（含r2 credential16项），实际Java17 Android SDK `compileReleaseKotlin -PfoundationInternalHost=true --offline` 通过。完整命令与最终SHA见新source manifest，不覆盖旧freeze。

```sh
FOUNDATION_NATIVE_PREPARED_COMMIT_TESTS=1 PATH=<bundled-node>:$PATH node --test packages/foundation-native-debug/android-prepared-commit.test.mjs
FOUNDATION_NATIVE_METADATA_COMMIT_TESTS=1 FOUNDATION_NATIVE_DEBUG_IDENTITY_TESTS=1 FOUNDATION_NATIVE_FENCED_TESTS=1 PATH=<bundled-node>:$PATH node --test packages/foundation-native-debug/android-recoverable-commit.test.mjs packages/foundation-native-debug/android-metadata-adapters.test.mjs packages/foundation-native-debug/android-identity.test.mjs apps/mobile/scripts/debug-capacity-lifecycle.test.mjs packages/foundation-native-network/native-fenced.test.mjs
PATH=<bundled-node>:$PATH apps/mobile/node_modules/.bin/jest --config packages/foundation-app-upgrade/jest.config.cjs --runInBand
```

## Checklist

- [x] 与I和Root统一mandatory authouter、三结果、合法prefix重建与无证据拒绝。
- [x] 新private API、真实WAL/FS反例、旧普通行为回归与SDK编译。
- [ ] Root独立源码/证据验收。
- [ ] 生产composite AEAD reader/full source validator、asset字节预算、boot恢复路由与实际迁移。
- [ ] 正式Session v3、四域真实provider/Storage/operationcache及端上生命周期验收。
