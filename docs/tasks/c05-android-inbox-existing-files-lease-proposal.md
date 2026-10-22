# C05 Android existing-only Inbox Files / lease 提案

状态：2026-10-16，下一独立分片，待 Root 评审。本文只新增文档，不改当前正在独验的 codec/reducer/golden 或其他作者源码，也不运行设备。第一段 pure codec 的有效结构，不等于本提案的文件已持久，更不等于 OS 投递、加密或 Session 授权。

## 建议范围

新增一个完整 production TU `FoundationDeepLinkInboxFilesV1.kt`：固定真实 `Context.applicationContext.noBackupFilesDir` 的 canonical child `foundation-deeplink-inbox-v1`，existing-only 检查、真实 FileChannel OS 锁、不可逃逸 lease、有限 Slot IO、完整有界 inventory 与 quota。新增完整 TU 的主机 FS/锁测试及真实 Android SDK 编译；实际 AndroidFiles/App UID运行由 Root 后续单独授权，不沿用 shell/JVM 模型结论。

本片不提供 mkdir、创建 lock/installation marker、keygen、bootstrap、floor、WAL recovery、Session capture、React package、JS路径接口、token/claim/grant 或 ready。已有材料缺失、损坏或未知 sibling保留现场并拒绝，不调用旧 creating root或自动修复。后续专用 WAL/初始化必须另审，不能拿文件可读/rename成功当作authority。

## 现有实现能复用什么

| 源码                                                                 | 实际作用                                                                                       | 本片取舍                                                                                          |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `FoundationCandidateTrustedOsBaseV1`（现位于 candidate provider TU） | 仅真实Context OS base；处理 `/data/user/0` alias；base0700或0771、uid/gid/fullmode/dev/ino稳定 | **直接引用完整现有class**，不复制predicate、不移动/改旧TU。新Files在App同包编译即可调用           |
| provider私有 `AndroidLock`                                           | 建candidate目录、O_CREAT锁文件、原生FileChannel锁                                              | 不直接调用：purpose/目录不同且会创建材料；只沿已验收的descriptor ownership与限时tryLock写法       |
| `FoundationCommitAndroidFiles.openRegularRead`                       | regular/noFollow/nonblock、owner-closing stream（含channel/repeat close）                      | 可复用其已修复reader，但它没有0600/uid/nlink/parent绑定，外层仍须完整guard；不能把调用它等同lease |
| candidate Sidecars AndroidFiles                                      | P/R固定侧车读写与权限/fsync                                                                    | 目录允许集、size、source语义均P/R专用；不直接将新inbox路径塞进去，不扩旧guard                     |
| CompositeStage AndroidFiles                                          | capture parent身份、rename前后及fsync后核对                                                    | 沿其检查顺序，但新identity必须同时包含gid/fullmode；不调用其创建目录方法/Session路径              |
| candidate Budget                                                     | 全量inventory、按实际文件计费，认证后才能扣角色                                                | 思路可复用，不能复用16MiB/PR reserve/C认证接口；本inbox单独预算且本片**不作任何按文件名的扣除**   |

无需先factor旧helper。若将来要把TrustedOsBase从provider TU抽到独立文件，必须单独revision：原class bytes/API/predicate保持，更新所有完整SDK/harness依赖清单，复跑provider+gate/actual context适配；不能趁当前CI hold移类、降可见性或复制一份不同规则。当前推荐直接引用，最少改动。

## Existing-only盘面与有限 leaf

以下是**拟批准的physical slots**，不是 crypto/WAL body/envelope schema。caller从native固定Context与已知预期inboxInstallation构造，appId强制等于Context实际packageName，platform固定android；没有任意File/String路径参数。expected UUID与marker匹配仅是物理一致性，不证明OS key/安装source合法。

| 名称                  | 字节范围               | 读写权限                                                                          |
| --------------------- | ---------------------- | --------------------------------------------------------------------------------- |
| `inbox.lock`          | 精确0                  | 必须已存在；只OS锁，不向外暴露流/路径，不truncate、不create、不删                 |
| `installation.id`     | 精确36 ASCII lowerUUID | 必须已存在且与native expected UUID一致；本片只读，不创建/改/删；不是MAC或防回滚锚 |
| `inbox.enc`           | 1..786432（768KiB）    | opaque active slot；读/精确replace；本片不解密或称其valid ledger                  |
| `inbox.prepare.enc`   | 1..1572864（1536KiB）  | opaque prepare slot；读/精确publish/显式cleanup；不在此片恢复                     |
| `.inbox-state.part`   | 1..786432              | 固定唯一active temp，不随机UUID无限累计                                           |
| `.inbox-prepare.part` | 1..1572864             | 固定唯一prepare temp                                                              |

根目录最多6项、无子目录。任何其它 leaf（包括看似旧backup、`.tmp`、另一UUID part、硬链接/符号链接、socket/FIFO）都blocked，不忽略或删除。material观察必须区分absent/incomplete/present：不存在private root、缺marker/lock、仅temp而没有formal active或formal prepare属于incomplete，不开放mutation lease。read-only inspect可以报告固定状态码/计数，不能将其自动补齐。formal prepare存在但active不存在仅允许**物理lease读取**以供未来准确恢复，不证明prepare可采纳。

`installation.id`这个名称/36B内容只是本提案要求Root批准的物理格式；未来独立bootstrap若采用其它认证locator，需显式调整本片版本/允许集，不在旧guard外加“any marker”。不借旧Session marker当新inbox anchor。

## 精确私有 API 建议

```kotlin
internal class FoundationDeepLinkInboxFilesV1 private constructor(/* native backend */) {
  companion object {
    fun forExistingNativeContext(
      context: Context, expected: FoundationDeepLinkInboxCodecV1.Scope
    ): FoundationDeepLinkInboxFilesV1
    // 独立测试注入internal backend；不经JS、不替换默认Android实现。
  }
  fun inspectExisting(): ExistingObservation // read-only，无mkdir/key/create/fsync/recover
  fun <T> withExistingLease(work: (ExistingLease) -> T): T
}
internal enum class InboxDataSlot { ACTIVE, PREPARE, ACTIVE_TEMP, PREPARE_TEMP }
internal enum class InboxTemp { ACTIVE, PREPARE }
// 构造仅由withExistingLease，caller不能new；不暴露root、FileDescriptor或raw路径。
internal class ExistingLease private constructor(/* owner/thread/root/lock identities */) {
  fun checkpoint()
  fun installationObserved(): String
  fun inventory(): Inventory // 完整固定允许集，所有实际bytes均计费
  fun read(slot: InboxDataSlot): ByteObservation? // 仅data slot可nullable
  fun preflightTemp(kind: InboxTemp, incomingBytes: Int): CapacityPlan
  fun writeExclusiveTemp(kind: InboxTemp, raw: ByteArray): ByteObservation
  fun publishExact(kind: InboxTemp, expectedTemp: ByteArray, expectedOld: ByteArray?): ByteObservation
  fun syncExact(slot: InboxDataSlot, expected: ByteArray): ByteObservation
  fun removeExact(slot: RemovableSlot, expected: ByteArray) // 只PREPARE/2TEMP，不能删ACTIVE/marker/lock
  fun syncParent()
}
```

`inspectExisting`是不持lock的只读观测，不能证明一致snapshot/材料有效；withExistingLease必须成功取锁后重新检查全部材料和inventory，不采用先前观测作为authority。

`ByteObservation`内部保存精确bytes与身份副本，返回bytes使用copy；toString不含路径/bytes/hash/UUID。公开可见测试摘要只固定Slot名称/计数/errno分类，不输出真实payload。`CapacityPlan`只说明当前physical bytes的预检，无认证角色/减免、预留磁盘或写入权；调用每次仍须锁内fresh inventory。

publish仅允许 `.inbox-state.part→inbox.enc`、`.inbox-prepare.part→inbox.prepare.enc`，同parent/same filesystem。`expectedOld=null`必须目标absent；非null必须目标bytes+身份精确匹配（由同lease新读），才原子replace。两个新Slot枚举不允许caller构造任意相对路径。相同formal replay不重写raw，**但显式durable replay必须重新fsync准确file+parent+readback**，不能把上次rename后dirsync未知当作durable。

`removeExact`只是原生精确文件IO，未实现WAL的删除授权：未来provider必须先验证对应transaction/outcome，再调用。即使caller知道expected字节，也不能把这当作业务authority；本片不接任何consumer。remove返回前sync parent；上次unlink成功而dirsync未知，显式精确cleanup重试看到absent仍需sync已绑定parent再返回。read/inspect不会偷偷sync或GC。

## Root/lease/FD的具体合同

1. 只通过现TrustedOsBase捕获真实Context路径和canonical base；Android系统alias是可信Context特例，不允许任意输入路径canonical化后获准。Context自身可能确保OS base存在，本片不声称能改变Android API这点；绝不mkdir private child、创建材料或调用旧Session root。
2. 私有root必须existing directory、uid=当前app、完整permission bits精确0700、无specialbits、非symlink，canonical child与固定child一致。base0700/0771沿原predicate，0771核Os.getgid。私有0700/文件0600的gid不授访问权，可保留原值但必须前后稳定；不无依据要求gid==uid而误伤multiuser。
3. 身份统一为`{dev,ino,uid,gid,fullMode}`；文件额外nlink=1、size。捕获base/root/lock path与fd身份，在取锁前、成功取锁后、每操作前后、fsync后、callback异常finally均复验；同名目录replace、chmod/chown/chgrp、symlink、lockfile替换均blocked。
4. 锁文件existing O_RDWR|O_NOFOLLOW|O_NONBLOCK，**无O_CREAT**；fstat regular/0600/owner/nlink1/size0并与lstat dev/ino匹配。真实FileChannel tryLock（限时例如3秒elapsed budget）排除合作进程；同线程/同root重入显式拒绝，不等3秒，不把memory mutex当OS锁。并发第二线程/新JVM须实际等待/timeout或在释放后成功。
5. Android public `FileOutputStream(fd)`/`FileInputStream(fd)`为non-owning。若使用其channel/stream，Os.open caller仍在finally **恰一次Os.close**，包括异常、channel-close和repeat-close；不能再次犯stream.close即释放OS fd的旧错误。read可使用现Core owner-closing stream，但所有ownership必须单一明确，不能外层再double-close同fd。
6. Lease捕获native owner token+创建线程+active状态；全部方法checkpoint后才IO，callback退出/异常时invalidate。跨thread、逃逸后、另实例/另一scope复用必须在IO前拒绝，不能返回“默认成功”。锁不跨网络/JS/UI/onReady。
7. 数据read：有限长度lstat→O_RDONLY|O_NOFOLLOW|O_NONBLOCK→fstat regular/0600/owner/nlink1/identity→bounded read→fstat/lstat size/identity核对→parent checkpoint。O_NONBLOCK防lstat后被换FIFO造成open挂起；仅ENOENT是nullable，EACCES/IO等是blocked，不吞成missing。
8. writeTemp：preflight全部参数+inventory/quota后，O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW，0600，native descriptor owner；完整写循环（短写/EINTR）、file fsync、readback、parent fsync。已存在temp不truncate/覆盖/重新seal；返回exact observation或blocked保留现场。任何未知异常不在finally无条件删唯一temp。
9. publish/cleanup：原temp/oldFormal exact bytes与inode、原parent dev/ino/uid/gid/fullmode固定；rename前后+file fsync后+directory fsync后核对同parent；返回前准确readback以及temp消失。没有跨文件原子authority；同FS rename只是文件名原子替换。

上述absolute fixed-path +pre/post/fd检查的保证是发现身份变化后failclosed，不宣称它等于Linux openat/renameat的目录fd相对CAS、也不宣称能阻止同UID非合作进程在一个syscall期间改变namespace。第一实现若沿已审Stage方式，测试与报告必须保留该边界；不能把检测后的IO异常包装成零副作用。若Root要求descriptor-relative所有mutation，应另列公开Android API可用性/实际AppUID验证，不用hidden FileDescriptor整数反射或未经验证的`/proc/self/fd`捷径。

## 独立quota及实际阶段峰值方案

以下为待Root批准的**physical slot/逻辑文件长度**上限，不改变plain codec512KiB，也不冻结未来AEAD/WAL格式：

- active/temp各768KiB；prepare/temp各1536KiB。
- private root payload bytes总计≤4194304（4MiB），包含36B marker和所有已出现formal/temp；lock须0B。未知leaf不是“other可扣除”，直接blocked。
- 另做可用空间检查：每次新增temp至少可用`incomingBytes+65536`（64KiB IO headroom）。这不是OS磁盘预留/准确目录journal物理block计费，其他进程仍可使磁盘满；真实ENOSPC/fsync未知必须保留并拒绝，不假保证断电安全。

完整inventory每次重新lstat/read受限6个slot、原size/内容hash若为private仅native留存，sum在Long有界加法前先检查。**不因名字是active/prepare就从total减掉，再把target漏算**。

用A/T/P/J分别表示实际active、active-temp、formal-prepare、prepare-temp字节，M=marker36/lock0：

| 实际阶段              | 本次peak计费                       | 说明                                                                                  |
| --------------------- | ---------------------------------- | ------------------------------------------------------------------------------------- |
| read/inspect          | `A+T+P+J+M`                        | 全现场计费；无recover/GC                                                              |
| 写新prepare temp Jnew | `A+T+P+J+M+Jnew`                   | J必须原本absent；若已存在J，不重写/扣费。formal P是否可共存由未来WAL判，Files不假认证 |
| J rename到formal P    | 原inventory `A+T+P+J+M`            | 同FS rename不复制J，但rename前P与J真实同时存在；不预先扣P                             |
| 写新active temp Tnew  | `A+T+P+J+M+Tnew`                   | T须absent；**A原文件与T新候选单独计费**                                               |
| T replace active A    | 原inventory `A+T+P+J+M`            | rename不是复制；返回后fresh inventory才可观察减少                                     |
| unlink/cleanup后      | 返回前sync parent并fresh inventory | unknown不能提前当作已减数                                                             |

通常有A/P/T的阶段最大`768KiB+1536KiB+768KiB+36=3145764B`；不是“2W已包含A/T”。四data槽都满为4718592B+36，超过4MiB总额，明确blocked而不任选文件删。需要未来WAL证明谁是可恢复临时角色，不能单凭这些长度/名字自动恢复。

exact/+1用例分两层：每leaf真实bytes≤limit/+1；总quota用不同固定slot、各自未超cap的**物理synthetic现场**构造恰4MiB和+1，包含marker36，展示independent cap生效。它们不冒充合法WAL盘面。磁盘可用incoming+64KiB exact/+1由显式availableBytes模型/ENOSPC seam分别测试，不说真的保留了这些空间。未来完整bootstrap/WAL需要按真实encoded envelope+candidate+所有temp重新给阶段预算，不把这份IO预算当已批准crypto格式。

## 测试与源码交付

新文件建议仅 `FoundationDeepLinkInboxFilesV1.kt`（production默认Android backend+closedlease+纯quota policy）与独立 `android-deep-link-inbox-files.test.mjs`、实际完整Kotlin runner及schema补充doc。完整新TU在主机编译运行可注入JVM FS/OS FileLock backend；不得抽取方法/替换默认实现，然后称实际Android backend已执行。SDK编译引用现完整TrustedOsBase所在provider TU及其确切只读依赖，不剪类或重写旧helper当证据。

必须覆盖：missing root/lock/marker零private创建；仅temp/incomplete拒mutation；Context alias与任意caller path区分；wrong uid/gid变化/fullmode/specialbits、hardlink/symlink/FIFO、未知leaf、父目录替换、lock inode替换；bounded read与short write/EINTR；file/dir sync/rename/ENOSPC/reply未知并保留temp；explicit durable replay重fsync；absent cleanup仍syncparent；全部leaf/total quota exact/+1；无truncate/自动GC；同进程跨thread与两个新JVM OS锁；scope逃逸/重入/跨owner零IO；每个错误无private cause/path/payload；正常/异常FD关闭模型及真实Android边界分列。

host模型中的Context/Os/permissions/availableBytes/cuts明确不算AppUID或OS callback。实际AndroidFiles将只SDK编译，后续Root可安排隔离真实AppUID IO/FD/namespace/权限回归。不得因为hardlink fixture在OS中建不出就改生产guard计通过。

## 需要Root决定的最小项

- [ ] 批准上述existing-only接口、6leaf允许集、installation.id物理metadata格式、无create lock/root/marker及lease退出/异常规则。
- [ ] 批准768KiB active、1536KiB prepare、4MiB root逻辑bytes、64KiB可用空间headroom；这是opaque IO cap，不是WAL/crypto body格式或OS预留保证。
- [ ] 确认第一实现沿已审完整parent+fd pre/post guard，并明确非合作同UID namespace瞬间竞争边界；若要dirfd-relative mutation，先另审实际public API/设备探针。

未来专用WAL domain、independent OS key/locator/init-plan/floor、crypto envelope/AAD、Session epoch与首次restore authority均未批准/未接线。本Files实现即使通过，也只证明受限文件IO与合作进程lease，不使C05自动打开或schema3业务ready。
