# Android candidate key provider r3 action scopes

接续已验收r2，保持旧ensureIntent/initialPossession/ensureBound/verifyBoundPossession/ensureFinal/credentialCommitment默认与wire不变。r2原源码/test/doc/manifest保存在 `artifacts/p1-batch15b-android-candidate-key-provider-r2-source`；新r3不改r2manifest。

新增 `withBoundCompositePublication`：必须已有exact INTENT/BOUND/candidate key，**拒FINAL**，避免FINAL后staged C复活。readonly proof与同步publication action分开，整个action持provider原生FileChannel OS锁；caller先持Boot→Session。新增 `withFinalRecovery`：必须exact FINAL/P/R binding，允许未来native glue实施cleanup或无C stable-successor验证，不能用于初次发布。新增native Stage.PUBLICATION/FINAL_RECOVERY，仅native-private，不改React合同、不自动发布、不开capability。

`ActionScope.checkpoint`每次锁内重读namespace/metadata、精确scope/plan/binding/final、mandatory readonly native proof、R target实际HMAC possession。checkpoint不重入OS锁，不回传key或任意MAC；限创建线程/当前同步action，退出（含异常）立即失效。action之后再checkpoint一次才可返回。外逃scope、跨线程、换同alias key、错误native proof union、FINAL进入publication均拒绝。caller必须checkpoint实际副作用边界，不能把action藏进proof或异步逃逸；NativeAuxiliaryVerifier不得重取上游锁。

proof仍未接真实P/R/C/source/current Store。Stage.FINAL_RECOVERY 的未来native实现必须拒staged C、核永久P/R+OS marker、真实stable当前/asset/完整单调floors及合法successor。C/WAL均GC时不要求旧Craw，不复活已GC的C备份。单是这个scope验证通过不证明以上glue已经存在。

## 实测

`FOUNDATION_ANDROID_CANDIDATE_KEY_PROVIDER_TESTS=1` 实际Kotlin host model **79例**（旧63+新16）、SDK编译及两个独立JVM OS FileLock竞争通过。新增例覆盖缺BOUND/FINAL、FINAL不能出版、proof/action分离、fresh checkpoint、异常失效/私密错误隐藏、外逃零IO、跨线程拒绝、samealias换key真实HMAC拒绝、错误binding/final/decision、原native精度先拒。所有KeyStore/KeyInfo/底层proof是明确模型；实际Crypto使用JCA，未运行新r3 AndroidKeyStore/普通AppUID，没有新增ART设备验证。既有r2锁FD ART证据仅归r2，不以此冒充r3整体验收。

```sh
FOUNDATION_ANDROID_CANDIDATE_KEY_PROVIDER_TESTS=1 \
FOUNDATION_ANDROID_CANDIDATE_KEY_PROVIDER_EVIDENCE_DIR=artifacts/p1-batch15b-android-candidate-key-provider-r3 \
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node --test \
 packages/foundation-native-debug/android-candidate-key-provider.test.mjs
```

证据及新source-r3清单在 `artifacts/p1-batch15b-android-candidate-key-provider-r3`，harness自有目录清理。未操作正式App/设备/keys/services。
