# Android exact C builder + retaining engine

此片是真实 Store/engine/WAL 的 native-private 接口接线，**不启用生产 enrollment**。新增 C staging、完整16MiB planner、P/R/OS provider proof/glue、Boot app-fixed discovery/Session attach 前恢复均仍待开发；不得将现必填 native proof/budget seams 当已完成实现。

## 改动

- `FoundationSessionStore.buildMigrationPlanExisting`：从原 `controlledMigrationV3` factor 相同 source/asset/target/inner floor plan。新入口只 load 既有 AES，必须有实际 observation/CAS，纯 full-codec/migration preflight 在任何 route 前；不调用 recover、attach、source重写或更改 expected CAS。源必须是已正规化的稳定可信 v2、完整 mapping、无 pending/cleanup。`sealCandidateEnrollmentPlanExisting` 接实际 engine seal，完整 C raw seal 一次，返回防御复制 facts/raw，仍不发布文件。
- 原 `controlledMigrationV3` 保留旧 preflight→source CAS→route→复核流程，随后调用同 builder 和原 `prepareAndCommit`，旧 autoGC/default 未切换。
- engine `sealPreparedEnvelope/inspectPreparedEnvelope` 准确 native decode/source/target/asset/floor，输出 immutable facts/raw，不创造授权或写 outer/inner。
- 独立 `FoundationNetworkCompositeRetainedSession`，实际 Store 映射至新的 retained WAL API；旧 Session adapter 缺此能力拒绝，无普通 commit fallback。
- `recoverRetained` 必须由已持 Boot→Session→provider BOUND scope 的后续 native caller 调用，mandatory readonly proof和真实 phase budget 先于asset/WAL写。每次 durable authority callback 重新 exact raw C/P/source/floors/asset 检查（P/R/OS 部分由后续 native proof负责）。提交后真实 inner 与 outer 都保留。
- `inspectRetainedCompletion` 只读真实 C/inner tx/body/cipher、all-after target、native asset/ref/stable校验。activeAfter 缺inner不能调用旧 ALREADY 冒充 lineage。
- `releaseRetainedAfterFinal` 是独立 protected FINAL scope，先真实target/asset/proof再 exact inner cleanup与C删除，允许授权GC suffix重试，不 sweep 无关temp。mandatory proof不是 JS/noop。

## FINAL 后新进程的明确边界

当前 `releaseRetainedAfterFinal(exactC,...)` 仅用于C仍在、或同调用仍持准确C的GC重试。它**不是**最终 C/WAL均 GC后的永久重启入口。永久P/R只存Craw hash，不能重建Craw或旧candidate cipher。后续glue必须独立处理：有FINAL且无C/WAL，从P/R重建finalBindingHash并核app-fixed protected marker，再真实stable current/asset/完整单调floors和合法metadata successor验证；不publish、不调用要求初始C的方法、不另持久C备份。该glue本片未实现。

## 实际测试

新 retaining engine **13例** + actual Store builder **16例** +旧 composite **71例** +旧 Store persistence **66例**，合计 **166/166、0skip**。新 builder harness 实际 Android SDK 编译抽取的完整真实 Store class及10个实际依赖；React Bridge/完整App不在此次编译范围。

host JCA/真实FS、实际生产Store代码、old AES/alias/Os的显式测试模型。7个新 engine切点是抛异常再新JVM恢复，不称SIGKILL或电源中断；旧composite suite自身既有的process halt测试保持。测试中的 BOUND/FINAL 与 budget 是明确的native模型seam，不是实际OS latch/全rootplanner验收。

新例验证 seal C零耐久写、原native CAS失效、坏请求无recovery、缺observation拒绝、既有AES缺失不create、合法匿名/空negative源、原bytes/defensive copy、C+inner准确保留/只读inspect/重放、asset/WAL/floor/target切点、BOUND/budget拒绝零写、activeAfter缺inner阻断、FINAL缺失证据不删、GC切点不重复提交。

```sh
FOUNDATION_NATIVE_CANDIDATE_BUILDER_TESTS=1 \
FOUNDATION_NATIVE_RETAINED_COMPOSITE_TESTS=1 \
FOUNDATION_NATIVE_NETWORK_COMPOSITE_TESTS=1 \
FOUNDATION_NATIVE_SESSION_V3_PERSISTENCE_TESTS=1 \
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node --test \
  packages/foundation-native-debug/android-candidate-enrollment-builder.test.mjs \
  packages/foundation-native-debug/android-retained-composite.test.mjs \
  packages/foundation-native-debug/android-network-legacy-composite.test.mjs \
  packages/foundation-native-debug/android-session-v3-persistence.test.mjs
```

完整结果及source清单位于 `artifacts/p1-batch15b-android-retained-composite`。不操作设备/App/服务/正式KeyStore，harness自有temp退出时清理。

分项文案 r2：r1 把旧两套137拆写成65+72，没有按file单独测数。Root独立枚举确认是composite71、Store66；验收仍以两套实际执行合计137、新13+16、全166且0skip为准。原文/原source.json保留历史，代码及测试未因纠正计数而改变。
