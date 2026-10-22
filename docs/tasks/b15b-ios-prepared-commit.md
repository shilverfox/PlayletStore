# B15b iOS prepared-commit 私有原语

状态：**本最小片已实现，待 Root 独立验收；尚未接入生产 Session/自动迁移/Host。** 这是复用已预分配事务 ID 与原始候选字节的私有提交入口，不是完整 Network composite 迁移，不改变公共 v2 或开放 v3 capability。

上位合同：[lifecycle core wire](session-lifecycle-v3-wire.md)、[iOS 实施计划](b15b-ios-identity-lifecycle-plan.md)。B15a 普通 WAL 仍为2MiB、Session候选仍为1MiB；独立 composite 的4MiB/64KiB/16MiB预算没有用来扩大普通原语。

## API 与调用权威

`FoundationRecoverableMetadataCommit.h` 仅追加私有方法与结果枚举，既有 `FMCCommit/FMCRecover/FMCDecode` 行为不改：

```cpp
FMCPreparedCommitResult FMCCommitPrepared(
    FMCConfig &config,
    NSDictionary *expectedInnerWAL1,
    void (^validateDurablePreparedAuthority)(NSDictionary *));
// COMMITTED: 新建或重建同一 inner WAL，再前向完成。
// RECOVERED: 已有 ordinary WAL，完整计划匹配后前向完成/GC。
// ALREADY_COMMITTED: 无 inner WAL，精确目标已稳定，仅验证，零写/GC。
```

expected 是外层原生认证且仍耐久的 prepare 导出的**完整原 WAL1 inner body**：formatVersion/预分配transactionId/domain/appId/installation/beforeCipherHash/candidateHash/原始candidateCipher/fixed before→after rows；不是 JS 传入的布尔授权或新公共 wire。入口防御复制，先按真实编码产物检查原有容量、hash、上下文、固定 floor 顺序及合法 version transition。首 protected before 非null时 digest还必须等于 beforeCipherHash。所有合法分支都必须调用 required native validator，缺失拒绝，无默认成功。

validator 必须从固定原生外层 prepare **重新读取并 AEAD 认证**，比较整个计划（包括事务ID与准确source）；不能只看当前 all-after 或传一个“已经验证”标志。尤其 Android旧 floor 无tx，不能从 all-after 推断这笔事务的ID；两端统一要求外层proof仍存在。外层已删且无innerWAL时，本入口拒绝无证幂等，不新增永久receipt。

## iOS 完整原生 floor 校验

新增 `FoundationSessionPreparedCommitV3.h` 提供：

```cpp
FMCPreparedCommitResult FSPCommitPrepared(
    NSString *nativeRoot, NSData *nativeInstallationKey,
    NSDictionary *expectedInnerWAL1, NSDictionary *expectedFullSourceFloors,
    void (^validateDurablePreparedAuthority)(NSDictionary *, NSDictionary *));
```

它只供未来 Session native TU在私有FS helpers之后引入；本片**没有 import 到现有 FoundationSession.mm**。callback必须重新认证、比较 plan 与 fullSource 两份完整值；随后生产 helper自动调用 `FSPValidatePreparedSourceFloors`，不让未来caller忘记完整iOS绑定。

- source exact `platform:'ios',sessionProtected,sessionFileAnchor`。protected完整format/version/digest/transactionId；file anchor完整payload/tag，先用真实安装key执行原 `FSValidateAnchor`，要求源phase committed。
- source floors与inner before bindings/源cipher hash一致；真实当前protected只可等于准确source或本计划派生的after（format1/version/digest/预分配tx）；真实当前anchor只可等于准确committed source，或按当前key和本计划version/digest派生的pending/committed after。
- 无innerWAL且active已是candidate时，还必须是准确目标protectedtx及**真实committed** anchor。只有pending anchor不能冒充完成；原 `validateStable` 后零写返回。
- 此wrapper目前只支持已有source cipher及非null committed sourceAnchor，允许旧合法source尚无protectedcommitfloor；**不支持fresh无anchor初始化**。不同安装key/应用、错误HMAC/phase/tx、未知floor状态均拒绝并保留。

锁前提仍为调用方既有 Boot→Session OS lock；没有Session→Image/Module反向锁。不会在validator中调用FSLoad或自动恢复foreign状态。它不会检查业务认证，也不会实施candidate credential commitment或四域清理。

## WAL 顺序与恢复表

外层proof必须在本入口返回后，验证资产/Session一致时才由未来composite owner清理，本方法不清外层proof。

| 当前盘面 | 本入口行为 |
| --- | --- |
| 有 ordinary WAL，AEAD/完整inner与 expected不同 | 先做shape/context/hash认证并拒绝；零外层callback、零candidate semantic callback、零恢复/GC/floor写；foreign原字节不变 |
| 有 ordinary WAL，完整计划相同 | 再认证外层proof、验证真实fullsource/target/candidate/合法前缀，调用原FMCRecover完成同一tx，返回RECOVERED |
| 无 ordinary WAL，active=before、floors全before | 认证外层与完整source/stable state；耐久写同一预分配tx的ordinary WAL并读回，原恢复路径前向；COMMITTED |
| 无 ordinary WAL，active=before、floors合法after前缀+before后缀 | 外层proof提供完整耐久candidate；验证source/target完整绑定后重建**同一tx** ordinary WAL再前向；COMMITTED |
| 无 ordinary WAL，active=exactcandidate、所有floors=准确after且稳定 | 认证外层proof、真实targettx/fullcommittedanchor+stable state；ALREADY_COMMITTED，零finalize/GC/写floor |
| active=candidate但floors不全after，active第三值，错tx/source或非法floor组合 | 拒绝且零副作用，保留既有证据，不先运行普通recover |
| 外层proof缺失/坏/不匹配 | 每个合法before/pending/after分支均拒绝，不把同cipher/all-after当proof |

`FMCDecodePreparedShape` 只在新入口临时config中推迟candidate语义校验：原WAL envelope仍真正AEAD认证，所有固定plan/hash/transition/容量仍校验。只有确认这是本计划之后才执行 mandatory native outer validator与原candidate语义；任何floor推进前两者都已成功。它不是生产无验证fallback，原 `FMCDecode` 默认行为未改。

## 验证与边界

新回归命令：

```sh
FOUNDATION_IOS_PREPARED_COMMIT_TESTS=1 /Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node --test packages/foundation-native-metadata/ios-prepared-commit.test.mjs
```

六组实际新header/原生产FSLoad/FSSave/Swift CryptoKit/真实host文件系统回归：

1. exactcandidate/预分配tx提交；完成态重复调用无文件写入，受控metadata temp也不GC。
2. foreign普通WAL保持原bytes与mtime，且semantic/outervalidator调用计数均为0。
3. before/prefix/sameinner/after缺proof、错tx/source/before、等价对象重加密、缺validator、1MiB+1候选、首before floor与beforeHash不符均拒绝且盘面不变。
4. 缺inner但外层完整认证时，合法1项/2项after前缀恢复同tx；非前缀、提前publish与第三份active拒绝。
5. 完整protectedtx、fileanchor phase/HMAC与投影version/digest有区别，错误真实native值拒绝；pending anchor+target且无WAL不假完成。
6. prepared、两项floor、published、finalized、verified六个耐久截点真实SIGKILL，独立新进程RECOVERED，原tx和candidate原字节hash保留。

该harness原样提取当前生产FS helpers，测试用自己的私有目录映射SecItem；外层为明确test-only AEAD adapter，**不是完整生产composite codec**。实际Swift CryptoKit和OS文件/进程/锁被执行；它不代表真实Keychain、Boot/Host接线、设备或完整迁移通过。另用真实iOS SDK编译这组原生helpers/headers的arm64对象。原B15a16组生产入口/FS测试及原完整Session/Image SDK编译独立复跑；旧B15a、I1policy证据不覆盖，依赖新header的结果另记新snapshot。

本轮新6组与原16组均通过，分别保存独立执行日志；最终指纹、执行前后依赖一致性与边界见 [prepared source manifest](../../artifacts/p1-batch15b-ios-prepared-commit-source.json)。原B15a helper的13781字节原文前缀SHA仍为 `106ec26e33c0fab84ec70b164e0cd67b172d160070b1c56cc9ccbe15359b5297`；新入口追加在其后。

## Checklist

- [x] 新私有prepared入口、mandatory durable expected-plan validator、三结果语义。
- [x] iOS完整source/target protected tx与anchor payload/tag校验wrapper。
- [x] foreign零callback/恢复、合法prefix重建、stable完成零写、SIGKILL反例。
- [ ] Root独立复跑和新source冻结确认。
- [ ] 生产composite codec/预算/fault矩阵、受控FSLoad迁移入口及真正v3 provider后续开发。
