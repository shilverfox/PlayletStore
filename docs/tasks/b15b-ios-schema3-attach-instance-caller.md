# B15b iOS 实例 schema3 attach caller

本片把已批准 typed witness/recovery 接入真实 `FoundationSession.attach`。native attach 只提交新的 boot/realm fence、revision+1、refresh=null，其余 public/secret/receipts/pending/resource/pins/coverage 保留。React 结果仍固定 unavailable；不设置 v2 `_realm/_boot/_environment`、不返回业务 snapshot、不授 Host 或四域 ready，默认签名配置关闭。

## 实现

- `FoundationSession.mm`：新增每实例 `FSAV3NativeAttempt`，在实际原 input 校验→`BootCurrent`→Session OS 锁之后、旧 FSLoad 之前进入私有 schema3 分支；v2 路径不变。
- `FoundationSessionAttachV3.h`：slot 只有一个，reserved 固定 scope/realm；planned 在第一次 witness syscall **之前**固定 exact raw/before/target/tx/candidateHash/完整 target protected tuple；完成后只释放内存 raw，不清 scope/准确完成证据。错误及 reply 丢失不回滚/重分配。
- `FoundationSessionCandidateEnrollmentGateV1.h`：错误 scope 在恢复写之前拒绝；已有 slot 的 durable witness 须等原 bytes，第三 active 或别人的 completed target拒绝。准确旧事务先恢复，随后本次新 Boot最多一笔。

无 slot 且稳定 current 已是同 Boot 的新 bridge 不能从磁盘冒领 realm，也不重新 bump。旧实例在真正新 Boot 下 scope 不匹配而拒绝；新实例可在旧准确事务先完成后创建一次新 Boot attach。旧 attempt 的 target boot 不须等本次 Boot。完成 slot 每次真实正式 P/R、FINAL possession、stable asset/current、准确 candidate/targetFence/protected tx 验证；同 scope 重放零额外 revision/floor。

所有实际授权/写仍在 Boot→Session→provider 下，provider proof 不取上游锁。planned raw 使用原无写 builder 与真实预算；新 helper 不接受 JS before/after/digest/cipher，也未引入普通任意 JSON writer。旧 FMC/FSP/FNC 算法、wire、metadataOnly、原 provider 认证流程没有放宽。

## 新测试与本轮复跑

**106/106、0 skip**，均本轮最终源码：

- 新 caller 9：`FOUNDATION_IOS_SCHEMA3_ATTACH_CALLER_TESTS=1 node --test packages/foundation-native-metadata/ios-schema3-attach-caller.test.mjs`。
- 原关联 39：typed witness22 + gate13 + 完整生产 TU4，实际重跑日志 `artifacts/p1-batch15b-ios-attach-caller-regression-a.log`。
- 原关联 58：provider30 + formal5 + publication18 + bound action5，实际重跑日志 `artifacts/p1-batch15b-ios-attach-caller-regression-b.log`。

精确命令与 SHA 见 `artifacts/p1-batch15b-ios-attach-instance-caller-source.json`。

新 9 项实际调用当前生产 `FoundationSession.attach`，覆盖：一次/重复/同 Boot 新 bridge；planned rename 未知后错误 scope 的 witness hash 保留；reserved/planned/completed 前后异常重入；file/dir/GC 未知；新 Boot拒旧实例/新实例一次；5 个 durable 切点实际 SIGKILL 后新进程旧+新 Boot准确两笔；pending/授权候选 pins/credentials 保留；错误 environment 或非当前 native Boot不恢复合法旧 witness；8 个 native 线程、2 实例在真实 instance/Boot/Session锁下仅一笔。

测试日志仅使用隔离 synthetic 数据。真实 Swift CryptoKit、原 Session/Boot函数与 FS/flock；SecItem 为明确 host 模型，不是设备授权证明。4 个完整生产 TU 是实际 arm64/x86_64 FoundationBoot.mm/FoundationSession.mm + SDK/React/Pods object compile，未链接/安装 App。未操作正式设备/服务/旧 fixtures。

## 四项旧预期的明确变化

旧97归档保持，未将旧结果算作新源码通过。

| 原测试触发 | 原预期 | 本片正确预期 |
|---|---|---|
| gate13：BOUND 入主由 actual attach完成 | 保留整个 source fence | 入主本身保留 source；本次实际 Boot attach再准确 revision+1，generation/安装/环境保持 |
| gate13：无 latch/P、准确 C temp由 actual attach恢复 | 保留整个 source fence | 保留原 secret/bootstrap，入主恢复后当前 Boot attach准确 +1 |
| gate13：入主 prepared 强杀后新进程 attach | source fence不变 | 原入主恢复不另改 fence；新进程实际 Boot attach准确 +1 |
| witness22：旧 ordinary cut后 actual attach | 停在旧 target boot/revision+1 | 先准确旧 ordinary +1，再当前新 Boot attach +1，总 +2；generation不变、当前 boot准确 |

仅这四项标题/预期及 harness 返回实际 Boot ID 变更；原 secret/pins/facts/generation/no-business-ready约束保留并由新 caller 矩阵加强。新 caller 9 与旧关联97是不同结果集。

## 后续仍待

- [ ] schema3 lifecycle ensure 与真正业务 reducer/producer/cleanup authority。
- [ ] 四域真实完成确认、Host capability 与对外业务 attach。
- [ ] 正式签名配置启用、真实端上 Keychain/产品运行验收。

本片 native fence 持久化成功不代表业务 ready；调用仍返回 `E_SESSION_UNAVAILABLE`。
