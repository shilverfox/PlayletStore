# B15b A1 Android 生命周期授权纯策略

状态：独立原生策略类，**未接正式Session入口**。未新增React方法、完整v3 capability、迁移、Storage lease或四域provider；C10/C23仍不能据此整项完成。B15ar2既有源码包/设备续证结果不覆盖本类。

## 范围与合同

实现 `apps/mobile/android/app/src/main/java/com/boilerplate/FoundationSessionLifecyclePolicyV3.kt`，不改现 `FoundationSessionPackage.kt`、Debug/Image/Network/Storage或Host。对齐types-only core `docs/contracts/session-lifecycle-v3-wire.ts`，已核SHA `8ebda8e2526a1c951882b8f0f7310e3d5ecf09cf9b5e17dab2239e1aeb2e6e9f`。Root批准的最小预算为明确注入、exact `{lifecycleBytes:1..65536}`；未知/缺失/布尔/超限配置拒绝，实际完整lifecycle UTF8序列化超预算拒绝。没有设其它待批准的Session分区默认。

所有authorizer输入必须来自持正确资源→Boot→Session锁后、刚认证读取的native账本；JS request只负责提交待验证目标。该类不读Keystore、猜文件归属或将JSON变成可信native state。future adapter不得把这些纯方法直接作为接受任意before/after/ledger JSON的bridge。

- `current`：完整fresh fence、准确active identity、合法公有状态和认证有效期；不能把transitioning null账户当匿名Current。
- `candidateContext / candidate`：已ACK的准确transition pending，候选同代但不是active；后者还核native authorization槽的exact ticket/identity、同ticket候选pin和admitted coverage。
- `pendingCleanup`：准确native cleanupPrevious旧身份与当前fence/ticket，不能将旧身份套Current，不能对acked/nonpending状态重新授权。
- `validateLifecycle`：exact codec及状态交叉约束；closedThrough严格小于当前代，最多四候选且generation/ticket不重复，三个固定environment，四域coverageId不重复，start不高于当前代。authorization仅允许transitioning/cleanupACK后并有准确pin；confirmation环境与本Session一致。本A1不实现环境切换迁移，enrollment/candidates也必须为当前environment；不支持的快照保留盘面并拒绝，不删除跨环境引用。
- `validateAuthority`：再严格关联native pending owner、ticket、ACK、previous、授权槽及refresh格式；全部正向authorizer及compact调用它。
- `validateRetainedSnapshot`：同样严格的已认证native快照codec允许旧boot/realm pending owner，供冷读与负向关闭。它不授予Current、producer、cleanup、ACK或compact。
- `acknowledge`：只消费native持久四域确认，拒绝JS域数组/receipt/布尔替代；Query仅核关联及settled形状，不声称native能证明JS Query清理。previous必须已producer-closed；非physical basis还必须落在该域覆盖起点以后。旧legacy<E真实physical完成允许确认，但不能借新range/empty成功。
- `closeBefore`：原生begin/fail同提交的纯负向变换。before/after同新boot/realm/environment/install，exact generation+1且revision前进、after cleanupPending；允许已认证旧owner pending，清旧auth/confirmation，保留candidate资源pins。它不生成ACK、不证明物理删除，也不直接写ledger。
- `compact`：native adapter完成完整head/payload/真实引用reconcile后提交typed inventory summary。最多512条live+legacy summary及512条pins；domain coverage必须匹配enrollment。current、pending previous、candidate/auth/confirmation和真实非completed/显式引用阻挡E以后prefix。仅返回元数据计划，**没有资源删除I/O**。
- `inspectRetired`：generation-only历史观察，无account/owner/namespace，不能作为ACK。<E或未覆盖代不成功；旧handoff清理不由此类伪造receipt。

candidate commitment目前只验证新私有格式64lowerhex及槽关联，**未实现生成/比较HMAC或完整credentials目标绑定**。core字段是private string，本类收紧的是将来native producer输出格式，不是已具备prepareCandidate安全实现。任意非null migration明确 `E_LIFECYCLE_UNSUPPORTED`，没有把opaque对象当受信状态。operation cache、永久cross-kind去重、裁剪后查询均未实现。

## Root细化的coverage边界

E以前的legacy row/ref必须保留，不用新R给旧代清理或ACK证明；它不必永远阻止E以后的独立prefix压缩。若旧legacy实际引用E以后的资源，native inventory必须显式pin目标代。producer adapter还必须禁止重用未释放legacy的namespace/epoch；这项实际producer实现不在A1。

## 验证与边界

两端共用 `packages/foundation-native-debug/test-cases/session-lifecycle-v3-policy.json`，82个完整输入/预期。Android测试直接编译并调用本Kotlin类；iOS读取相同cases调用其实际新header，不能另写平行策略模型。

Android `packages/foundation-native-debug/android-lifecycle-v3-policy.test.mjs` 包含共享正反例、10000个无资源策略快照的实际close/compact、实际既有WAL+AES-GCM候选+真实host文件/fsync/flock/原子rename、防旧cipher重放，以及prepare/floor/candidate/verify/GC五切点。压力输入是future adapter提交前后的合法public snapshots；**不是实现另一套Session begin/ACK/auth/commit**，也不是10000次正式Host冷启动。测试封装仅保留state/lifecycle/coverage来测新policy与持久边界，不冒充完整 `AndroidSessionPayloadV3`。

FS使用真实主机IO，crypto用JCE合成测试key，protected anchor为明确的host FS adapter；不声称Android Keystore/设备、安全硬件、跨进程生产provider已验。本片切点通过实际WAL故障注入后recover，不声称是本片实际SIGKILL。所有native四域确认在测试中为标明的已持久native fixture；真实生产确认writer仍待A2–A4。

```sh
FOUNDATION_NATIVE_LIFECYCLE_V3_TESTS=1 PATH=<bundled-node>:$PATH node --test packages/foundation-native-debug/android-lifecycle-v3-policy.test.mjs
# cwd=apps/mobile/android，沿Root固定Java17/SDK环境
PATH=<bundled-node>:$PATH ANDROID_HOME=<android-sdk> JAVA_HOME=<openjdk17-home> ./gradlew :app:compileReleaseKotlin -PfoundationInternalHost=true --offline
```

最终源码运行日志分别为 `artifacts/p1-batch15b-a1-android-policy-tests-final.log` 和 `artifacts/p1-batch15b-a1-android-kotlin-compile-final.log`。无final后缀的旧日志对应环境约束收口前的源码，不能合并计为同一SHA。SDK Kotlin编译已通过；最终策略测试与冻结结果由source artifact记录，不用本说明代替结果。

## 下一门禁

- [x] 独立production纯策略、共同cases及明确预算，不改正式入口。
- [x] codec/当前authority/旧owner负向关闭分离；coverage旧legacy与跨代ref边界。
- [ ] Root独立审查及最终测试/源码快照确认。
- [ ] future adapter在原生锁内绑定真实账本/域头/producer/credentials和确认writer。
- [ ] 真实Session v3入口、受信迁移、四域实际清理与设备长生命周期验收。
