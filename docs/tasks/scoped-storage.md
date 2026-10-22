# B9-03 / C09 普通账户与模块存储

本包独占 `packages/foundation-storage`，没有修改已有安全存储、原生文件实现或宿主配置。普通 JSON KV 与安全存储分开；业务 schema 必须显式声明 `dataClassification: 'non-sensitive'`，敏感数据只能通过 existingSecureStore。递归凭证字段名检查仅为误用检测，不是敏感数据识别器；调用方负责不把密码、token 或个人敏感内容放进普通字符串字段。

## 接线

```ts
const store = await ScopedStorage.open<Preferences>({
  binding: NativeModules.FoundationFiles,
  scope: { appId, environment, accountId, moduleId },
  schema: {
    dataClassification: 'non-sensitive', version: 2,
    validate: validatePreferences,
    migrations: { 1: old => migratePreferences(old) },
  },
  digest: createNativeDigest(NativeModules.FoundationSecurity),
  id: secureUniqueEpochId,
});
await store.set('theme', 'dark');
const { revision, data } = await store.snapshot();
const committed = await store.compareAndSwap(revision, nextPreferences);
```

`get/set/remove` 为泛型 key/value；`snapshot` 返回隔离副本，CAS 冲突返回 false，不能偷偷覆盖。`dispose` 拒绝后续/尚未进入临界区的任务。切换账户应 dispose 旧实例；退出并清理账户调用 `clearAccount()`，同时使该 app/env/account 下所有旧模块实例失效。schema 的 validate 必须是同步、纯校验函数并验证字段含义；迁移也是同步纯函数，不做外部 I/O。

NativeStorageBinding 仅需要 `acquireModuleLock(name,timeoutMs)`, `releaseModuleLock(token)`, `readText`, `writeTextAtomic`, `listChildren`。锁名固定 `foundation-storage`，合法 ASCII、长度低于 63；首版全局串行有明确吞吐代价。必须是跨进程 OS 锁和原子文件替换，绝不提供 JS mutex 降级。Node adapter 复用现有真实文件系统及 Python fcntl 子进程锁，仅 Linux/macOS；不宣称 Windows 等价可用。

文件位于 `pointers/storage/<SHA256(canonical full scope)>.json`；账户 epoch 位于 `pointers/storage-accounts/<SHA256(canonical account scope)>.json`。scope 字段严格校验；读取模块文件完整比对 scope，清理只遍历账户 ledger 内完整校验的 scope 索引与文件名摘要，不能按未验证明文 header 删除其它命名空间。原生这些 pointers 路径只需已有 read/write/list 能力，不请求 removeTree 删除 pointers。

## 事务、迁移、恢复

每个模块单文件包含 formatVersion、完整 scope、epoch、revision、current 和 backup；current/backup 分别保存 schemaVersion、JSON data 和 SHA256 摘要。摘要用于检测损坏，不是防恶意修改的签名。格式或 schema 比当前客户端新时默认拒绝；不能由旧代码读取不兼容的新数据。

迁移持 OS 锁，从当前版本逐步迁到目标并最终验证，然后一次原子写入“新 current + 原 current backup”。迁移函数、验证、配额或写入失败都不覆盖原数据。`restoreBackup()` 或显式 `restoreBackupOnOpen: true` 验证独立 backup 摘要及目标 schema 完全一致后恢复；这是显式有损回退，可能丢弃迁移后的用户修改，不能自动触发。整个 JSON 已损坏/截断或 scope 不可信时不会猜测恢复。备份与新 current 在同一原子文件内，进程中断依赖原生原子写保证 old/new 二选一；原生断电矩阵仍待设备验收。

账户 ledger 使用 formatVersion 2，保存完整 account 归属、epoch、最多4096个 SHA256→完整 scope 索引，以及 `pendingCleanup: {oldEpoch,nextEpoch} | null`。已有 v1 ledger 明确拒绝，需要宿主离线迁移方案，不能猜测全局扫描恢复。

清理账户先原子提交新 epoch 与固定目标旧 epoch 的 pendingCleanup，再仅按本账户索引逐文件覆写无 backup 的空 tombstone，最后清除 pending 标记。任一步失败均保留可重试事务；pending 期间正常 open/读写全部拒绝 `cleanup-pending`，不能先创建新账户数据。使用 `instance.resumeAccountCleanup()` 或进程重启后的 `ScopedStorage.resumeAccountCleanup(options)` 继续既有事务；该方法不产生新 epoch，没有 pending 时直接返回，因此完成后重复 resume 不清掉新数据。旧实例不提前 disposed，普通读写仍由旧 epoch 失效；旧实例不能发起新一轮 clear。其它账户损坏文件不会被读取或阻断本账户清理。已校验索引内缺失/损坏目标也可覆写为空 tombstone。

模块首次创建先持锁原子 reserve 索引，再提交文件；创建中断后的缺文件、已有索引模块文件丢失均报 `storage-file-missing`，不会重建 revision 0 导致 CAS ABA。此类数据损坏须明确清理账户事务后重新初始化，不能自动猜测恢复。revision 达 MAX_SAFE_INTEGER 时所有递增路径报 `revision-exhausted` 并保留原字节；OS锁超时配置最大60000ms，与Android合同一致。tombstone 保留旧 epoch，新打开模块按自身 schema 创建空默认值。文件系统物理安全擦除与历史 OS 备份删除不在保证范围内。

默认每模块完整文件（含 backup）256 KiB，最多256个顶层键；可配置至1MiB/4096键。JSON深度16、节点10000、单字符串256KiB；循环、函数、非有限数、访问器与非普通对象拒绝。达到限制报错而不静默清理。平台卸载、系统备份、锁屏可用性继承现有原生私有文件目录行为，需三端宿主实测，不能由 Node 测试推导。

## 验证

`node --test packages/foundation-storage/*.test.ts`：真实临时目录、Node重建读取、两个独立 adapter 与两个独立 Node进程的 OS锁/CAS 单胜者；迁移备份、旧版拒绝新schema、显式恢复、损坏 current/整文件拒绝、迁移异常与磁盘写失败保留原字节；账户范围清理、清理中断 epoch 防旧回写、其它模块schema重置和其它账户保留；配额、敏感字段误用、循环、访问器、非法namespace拒绝。

完整 src/tests 使用 Node24 与 app TypeScript strict/noEmit/nodenext 检查。证据属于真实主机文件系统/进程测试，不是 Android/iOS/Harmony 原生运行。Root 后续负责 binding 接线、三端重启/账户切换/存储异常与系统备份验收；C09 不在本包交付时整项结项。


## 主审修复回归（2026-10-14）

新增回归先在旧实现执行：11项中9绿2红（cleanup-pending 未阻止 reopen；缺文件 CAS 未拒绝）。修复后13/13通过，包括清理目标写失败、最后 ledger 提交失败、独立 adapter 并发 resume、重启恢复、完成后的重复 resume 不擦新写入、无关账户坏JSON隔离、文件丢失、索引 reserve 后创建失败、revision overflow 原字节保留与60001ms配置拒绝。旧测试相应改为显式 resume，而不是危险的 reopen+clear。

验证命令：`node --test packages/foundation-storage/storage.test.ts`；`node apps/mobile/node_modules/typescript/bin/tsc --noEmit --strict --target es2022 --module nodenext --moduleResolution nodenext --allowImportingTsExtensions --skipLibCheck --types node --typeRoots apps/mobile/node_modules/@types packages/foundation-storage/src/index.ts packages/foundation-storage/src/node.ts packages/foundation-storage/storage.test.ts`。均通过。没有改动原生接口或宿主，仍须 Root 完成三端接线和设备故障验收。

## Root 第九批原生绑定验收

已通过真实A/I FoundationFiles OS锁/原子文件绑定执行两模块/账户同key隔离、CAS一胜、schema迁移/旧版拒绝/备份恢复、旧账户epoch拒绝、幂等resume不清新账户及其它账户保留。新进程counter0→1，非JS内存保留。每端core22项中含上述实际存储检查；13项主机FS/独立进程回归另计，不称设备用例。账户格式v2拒绝旧v1，不通过删除文件或重置revision解决兼容。kill迁移/坏盘/全部平台故障仍待，见[第九批主验收](../development-progress.md#第九批分工与验收)。

## B11 增量：会话清理幂等 receipt

新增 accountCleanupTarget / clearAccountTransaction：同账户账本原子记录 expectedEpoch、pendingCleanup、transaction receipt；相同旧事务完成后重放不删除新 epoch。17 项真实 FS/OS 锁测试通过，包含两个独立进程。同账本 receipt 上限 256，满后 fail closed，不静默淘汰。会话身份到旧 epoch 的持久映射仍必须由宿主/native 协同建立，详情见 `session-cleanup-adapters.md`；不能把当前 epoch 当冷恢复目标。


B11 Root独立验收：17/17真实FS/OS锁/独立进程回归、strictTS通过，证据artifacts/p1-batch11-storage-root-{test,tsc}.log。新事务方法属于B11共享源码，未包含在已验收的B10 A/I二进制中；跨session账本持久旧目标、真正五域和receipt压缩仍待，见session-cleanup-adapters.md。
