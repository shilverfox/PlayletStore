# SF-06 / B11 五域清理接线审计与存储事务

状态：共享存储事务已实现；五域宿主接线未完成。未修改原生、BootHost 或当前 B10 诊断。不能以本报告替代端上验收。

## 已冻结接口

`ScopedStorage.accountCleanupTarget()` 返回当前 `{scope, expectedEpoch}`。只允许在身份代次建立期间捕获并持久关联，不能在冷启动清理时读取当前 epoch 充当旧目标。

`ScopedStorage.clearAccountTransaction(options, {transactionId, expectedEpoch})` 返回 `{transactionId,oldEpoch,nextEpoch,status}`。首次在全局原生 OS 锁内将 receipt、旧 epoch、下一 epoch、pendingCleanup 一次写入同一账户账本，然后覆盖索引内文件为不含账户数据的 tombstone，最后将 receipt completed 与 pending=null 一次落盘。失败保持 pending，禁止新 open；同参数重试即恢复。完成后再次调用旧 transaction 不触碰新 epoch 数据。receipt 最多 256 个且不淘汰，达到上限拒绝新事务；尚未实现可证明安全的历史压缩。旧 v2 无 receipt 字段按空集合兼容，不推断历史事务。

`createTransactionalStorageCleanup(resolveDurableTarget)` 只接收与原 cleanupPrevious 的 installation/environment/accountId/generation 一致的持久目标；缺目标 unsupported，绝不退回旧 clearAccount 或仅 resume API。取消后即使磁盘事务已完成也不允许当前调用发 ACK。

## 跨账本门禁

storage 原子 receipt 并没有让 session 与 storage 两个账本自动成为一个事务。首次身份发布前必须持久建立 `(installation,environment,account,generation) -> (scope,expectedEpoch,transactionId)`；冷启动使用原 cleanupPrevious 查找它。transactionId 不能取每次 begin 的新 ticket。缺关联、关联不完整或者 session 已开始但从未安排 storage 目标时必须 blocked，不能重新捕获当前 epoch。当前 native session 合同不含此映射，宿主也尚未建立它，因此生产五域 ACK 接线仍不具备条件。

## 各域真实能力与待接线

| 域 | 实际接口 | ACK 条件 / 缺口 |
|---|---|---|
| Network | ModuleScope.dispose、NativeNetwork.cancelScope(moduleId,sessionId) | 旧身份独占 owner 注册表；所有取消完成。不能取消复用到新身份的 owner。冷 realm 的 native invalidate 保证须单独核验。 |
| Query | QueryClient.cancelQueries、clear | 每代独立 QueryClient；先取消 query 再清缓存。clear 不等于取消 mutation 外部副作用，mutation 必须拥有同代 ResourceScope 和结果代次校验。当前 App 全局 client 尚未完成隔离。 |
| Image | getAccount、clear(account scope + accountGeneration) | 现合同要求当前原生账户代次匹配；冷启动未初始化时无法指定旧代次清盘。禁止临时 setAccount(old) 绕过。需要原生持久目标清理接口后才能 ACK。 |
| Debug | DebugSessionController.close | await namespace 清理；已执行模块 close 可能触发 reload，必须靠持久 ticket 继续，不能提前 ACK。 |
| Storage | 新 clearAccountTransaction | 持久旧目标与原身份匹配、receipt completed 后 ACK；首次目标映射门禁见上。 |

未提供假装上述缺口均已解决的万能五域 factory。Root 后续可单独接入已冻结 storage hook，其他域必须具备真实绑定与持久恢复证据。

## 验证

Node 24 `--test packages/foundation-storage/storage.test.ts`：17/17。新增真实 FS 故障覆盖首次 pending 后文件写失败、完成账本写失败、冷适配器恢复、旧 receipt 重放不删除新数据；真实两个 Node 进程使用 OS flock 竞争同 transaction，得到同一 completed receipt。源码及测试 strict TypeScript 通过。既有 13 项继续覆盖 CAS、备份迁移、损坏、配额、账户隔离、旧版拒绝和 missing-file ABA。

这些是共享代码与真实主机文件系统/OS 锁证据，不是 Android/iOS/Harmony 运行结果。

## B11 后续：持久身份目标注册已实现

新增 `store.prepareSessionIdentity({installation,environment,accountId,generation})`，只能在身份发布前显式调用。同账户账本写入 identityTargets，transactionId 为完整身份 canonical SHA256，expectedEpoch 在持有账户 OS 锁时固定。重复相同未退休身份返回原目标；已清理身份禁止重新注册到新 epoch。允许留下未授权 orphan 目标，不因存在目标而授权身份。目标最多 256，满后阻断，尚无历史压缩。

冷清理使用 `ScopedStorage.lookupSessionIdentity(options, identity)`，不需打开当前 module store，也不读取当前 epoch 来猜目标。缺 legacy 映射返回 `identity-target-missing-migration-required`。跨进程读取原映射后复用原 clearAccountTransaction，begin 新 ticket 不改变 transactionId。

Coordinator 新增 `requireDurableIdentity:true` 和 `preCommitIdentity({accountId,fence,signal})`。生产必须启用 required 模式并绑定真实持久注册；缺 hook 在 create 阶段 unsupported。在线认证成功之后、native commit 之前调用 hook，使用 begin 后的 generation；成功 commit generation 不变。hook 有 scope timeout，失败不提交身份。旧调用方保持历史行为，不获得生产持久恢复保证。refresh 不产生新身份代次，使用既有映射。

宿主须按 fence.environment/accountId 选择正确 ScopedStorage，在 hook 内调用 prepare，并在清理 resolver 内 lookup（使用 previous.fence.installation/environment/generation 与 previous.accountId）。需要 appId 固定可信配置。不能在 resolver 缺目标时调用 prepare。此扩展无需修改 B10 native schema，但 native 原子 begin/commit 与原 cleanupPrevious 保留仍是前置合同；当前未做 App 接线。

新增真实 FS 注册写故障、孤儿注册重试、冷查旧映射、完成后新数据保留、缺映射阻断：storage 19/19；协调器顺序/失败门禁 9/9。strict TypeScript 全部通过。adapter 目前采用 `foundation-session/src/storage-cleanup.ts` 直接模块导入，不是 index export。
