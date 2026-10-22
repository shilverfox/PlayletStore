# Android native retained inner WAL

新增 private 模式，不改普通 WAL1 格式、普通 commit/recover/commitPrepared 默认行为或原 ALREADY_COMMITTED 零写语义。production Session/Boot 尚未调用此模式；下一个 engine/Store 必须用真实 P/R/C/source/floor/asset 与 OS provider proof 接线，测试内 AES FINAL receipt 只是 native proof 模型，不是 OS FINAL。

`commitPreparedRetainingInner` 与原 prepared handoff 共用准确 plan/完整 floor/CAS 验证，但 verified 后保留真实 inner WAL，不 prune/GC。activeBefore 合法 prefix 缺 inner 可在准确耐久 outer authority 下 seal 同 body/tx/Session candidate；不声称丢失旧 inner nonce 可复原。activeAfter 缺 inner 直接拒绝，不能调用原 ALREADY 分支冒充真实 lineage。

`inspectRetainedInner` 只读，必填 fresh native proof，核准确 inner transaction/body/candidate、target与所有 after floor，返回实际 journalCipherHash 等 immutable facts。它不创建 key、执行普通 recover 或授权 credential。

`releaseRetainedInnerAfterFinal` 另需 native protected FINAL/P/R/稳定 target proof；精确匹配后只删除该 inner、目录 fsync 与 prune 对应受保护 anchors。不 sweep 无关 ordinary temp。仅此 FINAL cleanup 允许 inner 已删除后幂等收尾。调用者须持原生 Boot→Session gate；不得将 JS callback/noop 当 proof。当前验证方法的 old WAL parser 格式保持；未来实际 engine 必须继续先用已有 strict `decodeInnerWithoutRecovery` 核实际 journal，不能跳过现 C 入口检查。

新增16个实际 Kotlin/FS/JCA 测试，覆盖6切点、实际inner原bytes重放、activeBefore补缺与activeAfter缺失阻断、FINAL缺失零写、FINAL GC切点幂等、错误source、原native精度、精确cleanup保留无关temp。旧 prepared21和ordinary21同时全开 **58/58，0 skip**，新源码实际 Android SDK 编译。

```sh
FOUNDATION_NATIVE_RETAINED_COMMIT_TESTS=1 \
FOUNDATION_NATIVE_PREPARED_COMMIT_TESTS=1 \
FOUNDATION_NATIVE_METADATA_COMMIT_TESTS=1 \
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node --test \
  packages/foundation-native-debug/android-retained-commit.test.mjs \
  packages/foundation-native-debug/android-prepared-commit.test.mjs \
  packages/foundation-native-debug/android-recoverable-commit.test.mjs
```

准确旧源保存在 `artifacts/p1-batch15b-android-candidate-retention-r0-source`。本片只 host native/真实FS/JCA/SDK，不含设备、Keystore、Store/engine生产调用或整个Session3入主验收。冻结清单与实测日志位于 `artifacts/p1-batch15b-android-retained-inner`。
