# C05 iOS existing-only Inbox Files / lease 精确提案

状态：2026-10-16，独立只读调查/待Root批准。本片只新增本文；未改已freeze纯codec/reducer/golden、旧Session/Boot/Debug/Host/入口/pbx/bridge，不创建inbox根/锁/marker/key，不运行模拟器或App。与 [Android对应提案](c05-android-inbox-existing-files-lease-proposal.md) 对齐六leaf/预算，平台IO可采用不同公开API，但不另造认证/恢复语义。

## 建议最小交付

新增 `FoundationDeepLinkInboxFilesV1.h`（私有声明）和 `FoundationDeepLinkInboxFilesV1.mm`（完整实现、唯一进程内registry/默认Darwin backend），独立完整源码caller/Node测试与说明。选分离.mm是为了同root所有实例/translation unit共用**一个**进程内租约registry，避免header里的internal static变成每TU一份、漏掉跨TU重入。

本片仅 existing-only physical Files/lease：native固定当前bundle/container、完整有界inventory、受限slot IO、单文件publish/cleanup、OS合作锁、权限/身份/容量检查。无mkdir、创建锁/marker、排除备份属性写入、key/bootstrap/floor/WAL/解密/Session capture、自动GC/修复、OS callback、React/provider、token/claim/grant或ready。prepare-only盘面仅可取得**只读lease**，不能因为以后需要恢复而先给写权。

## 实际helper审查：没有可直接调用的完整existing-only层

| 原始完整源码/方法 | 实际行为 | 本片取舍 |
| --- | --- | --- |
| `FoundationRecoverableMetadataCommit.h::FMCCanonicalContainerBase` | 调createDirectory，再realpath OS base | 不调用；会创建且未从canonical NSHome逐级绑定托管parent |
| `FMCCheckDirectory` | lstat路径分量、拒非目录，可容忍missing | 可参照顺序；没有完整uid/gid/mode/ino/dev或目录fd lease，不能当完整guard |
| `FMCRead` | O_RDONLY/NOFOLLOW/NONBLOCK、fd bounded读、finally close | 可沿读循环思路；没有本片0600/uid/gid/nlink/parent前后绑定，不能裸调用后称租约成立 |
| `FMCAtomic/FMCRemove` | 随机metadata temp、rename/fsync，finally unlink temp；absent remove直接返回 | 不调用；不符合固定slot/失败保留唯一temp/absent cleanup仍syncparent |
| `FoundationNetworkLegacyCompositeV3.h::FNCDirectory/FNCWrite/FNCTemps` | 可创建专属engine目录、随机temp，特定purpose、清理规则和预算 | 不把inbox塞进该purpose，不复用其目录/预算/GC |
| `FoundationSessionCandidateKeyProviderV1.h::lockDirectory/locked` | createDirectory/mkdir/O_CREAT；NSRecursiveLock+flock | 不调用；创建材料且递归mutex不满足本片显式重入拒绝 |
| `FoundationSession.mm::FSRoot/FSLocked` 与 `FoundationBoot.mm` | 创建既有域目录/锁，并进入原权威流程 | 不调用，不为读epoch多attach或借旧域锁/root初始化inbox |
| `FoundationSessionCandidateRetainedCommitV1.h::FSCR1CleanupParents` | 原parent dev/ino/uid及0700绑定，准确cleanup重做目录sync | 可参照检查与durable retry顺序；缺gid/fullmode且绑定旧purpose，不改/抽该class |
| `FoundationFiles.m` | JS小文件桥、创建foundation根、任意受限相对路径接口 | 不用于私有inbox；没有本片安装/租约scope和fixed六leaf |

不先factor任何旧helper，不修改旧predicate/visibility/依赖闭包。本片实现自己的完整、受控purpose文件层；所有复用主张只到上述真实方法能力，不把“调用过已有reader”当完整安全证明。

## 真实OS上下文：只信当前bundle与OS-returned container

production唯一工厂 `ForCurrentAppExisting(expectedScope)`；没有NSString/File/URL路径构造参数，没有JS入口。先校验pure Scope为ios、appId精确等于 `NSBundle.mainBundle.bundleIdentifier` 且有效非空；BundleID不可得或不匹配就固定拒绝，不用预置合成ID兜底。installation expected lowerUUID仅来自未来nativeowner；36B marker匹配**不是认证安装来源**。

只读取 `NSHomeDirectory()` 与 `NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory,NSUserDomainMask,YES).firstObject`，不用 `createDirectory`，也不用任何create:YES目录API。

1. 对**OS返回的Home**作canonical capture，保留其原路径/realpath对应及dirfd身份；系统`/var`到`/private/var`等alias只通过OS capture处理，不能把任意caller路径realpath后当可信container。捕获后每次检查同一OS路径/dirfd仍指向原dev/ino/uid/gid/fullmode。
2. OS-returned AppSupport必须是该Home下精确 `Library/Application Support` 的已知结构。自home dirfd逐级 `openat(...O_DIRECTORY|O_NOFOLLOW|O_NONBLOCK|O_CLOEXEC)` 打开Library/AppSupport，核fstat与fstatat(AT_SYMLINK_NOFOLLOW)；不能盲realpath整个AppSupport，隐藏被替换的Library/support symlink。非预期OS布局明确unsupported，不自行猜另一路径。
3. root仅固定AppSupport子项 `foundation-deeplink-inbox-v1`，同样dirfd-relative nofollow打开existing目录；固定私有root fullmode精确S_IFDIR|0700、uid=geteuid、gid保留但前后稳定、与AppSupport同FS。root/Library/support任一缺失不创建；只有ENOENT可标absence/incomplete，EACCES/文件保护未解锁/IO错误都blocked，不吞为fresh。
4. 建议Home/Library/AppSupport为当前有效uid、无group/other写与special permission bits，完整身份前后固定；不臆定这些OS base都必须0700，实际AppUID支持范围必须单独验证。managed root/leaf则严格0700/0600。若真实OS布局不满足base policy，返回unsupported并保留，不能chmod修复。本项待Root审定/后续真实AppUID验证。
5. iOS不同App的UID可能不构成彼此独有的安装身份；uid检查不能替代OS container、bundleID与sandbox绑定。默认不接App Groups/extension/shared container，未来需要新上下文合同。排除备份与DataProtection配置归后续bootstrap；本层不会写属性来“补齐”。

本机只读Foundation探针：NSHome/support均存在、support在Home内、无alias；Home mode040750、support040700、uid501/gid20；CLI主BundleID不可得。仅为**macOS CLI**事实，恰说明不能把该探针当iOS AppUID或默认工厂正例。没有创建/读写任何inbox材料。

## 固定六leaf与物理状态

| leaf | 精确大小 | 权限/角色 |
| --- | --- | --- |
| inbox.lock | 0 | existing regular0600/nlink1；只取锁，永不创建/truncate/unlink |
| installation.id | 36 ASCII lowerUUID | existing regular0600/nlink1，只读，精确expected UUID；无MAC/floor身份含义 |
| inbox.enc | 1..786432 | opaque ACTIVE；有限读/精确单文件replace |
| inbox.prepare.enc | 1..1572864 | opaque PREPARE；有限读/publish/明确cleanup，本片不采纳或恢复 |
| .inbox-state.part | 1..786432 | 固定唯一ACTIVE_TEMP，写时独占创建，不覆盖遗留temp |
| .inbox-prepare.part | 1..1572864 | 固定唯一PREPARE_TEMP |

根最多六项，无子目录。`.`/`..`是目录遍历结构，不计业务leaf；其他任意项（含.DS_Store、旧backup、随机UUID part、case变体、symlink/hardlink/FIFO/socket）均blocked，不忽略或删。每个leaf fullmode=S_IFREG|0600、uid=current、gid/dev/ino/fullmode稳定、nlink=1、受限size；不可只mask0777忽略setuid/setgid/sticky。private root不套用文件nlink=1。

`inspectExisting()`只读无锁观察，报告固定状态/计数，不是稳定snapshot或auth：root缺失→Absent；缺锁/marker、仅temp而无formal active/prepare→Incomplete；坏材料/未知项/错误scope→Blocked；合法formal prepare-only→ReadablePrepareOnly；有formal active→ReadableActive。无锁读并发变化可blocked，不能据旧观察开lease。

`withExistingLease`锁内重读全盘、marker和所有身份：

- ReadablePrepareOnly只发固定只读mode：checkpoint/installationObserved/inventory/read。preflightTemp/write/publish/sync/remove全部拒绝；调用者不能传bool升级，不提供未来恢复权。
- ReadableActive可以发physical-write mode，但这只是受限native文件IO，不证明cipher/prepare或业务操作获准。未来WAL/provider必须先认证精确事务再调用。
- Absent/Incomplete/Blocked不开lease、不创建材料。零长/部分temp失败现场可能使下一次检查blocked，保留待以后明确修复，不在finally随意清除或宣称所有cut都可恢复。

## API建议与scope/FD所有权

```cpp
// 声明在新.h，默认完整Darwin实现与唯一registry在新.mm。
Files ForCurrentAppExisting(const FDIC1::Scope& expected);
Observation inspectExisting();
void withExistingLease(void (^work)(ExistingLease&));
// ExistingLease不可由caller构造/复制，不返回raw路径/fd/stream。
void checkpoint();
NSString* installationObserved();
Inventory inventory();
optional<ByteObservation> read(DataSlot); // 仅4 data slot可nullable
CapacityPlan preflightTemp(TempKind, size_t incoming);
ByteObservation writeExclusiveTemp(TempKind, NSData* raw);
ByteObservation publishExact(TempKind, TempObservation,
                              AbsentOrSameLeaseFormalObservation);
void syncExact(DataObservation);
void removeExact(PrepareOrTempObservation); // 不能ACTIVE/marker/lock
void syncParent();
```

ByteObservation为同lease固定slot/identity/准确bytes的不可伪造native句柄，raw bytes返回copy；expectedOld须同lease fresh observation或精确absence，不接受caller路径/自填inode。read/setup/close不打印payload、hash、UUID或container路径。CapacityPlan只是fresh physical预检，无认证扣除、预留磁盘或之后免检权。

lease状态捕获scope/root tuple、nativeowner token、创建线程、active flag、mode；每方法在IO前核当前callback owner/TLS、线程和registry状态，callback退出前invalidate，逃逸后/跨线程/另一scope调用零IO拒绝。不能只依赖对象生命周期（caller可能留引用）。fd从不交给caller。

默认同root OS锁选 `flock(fd,LOCK_EX|LOCK_NB)`，不与fcntl record-lock混用。新.mm唯一进程registry按app/root path+dev/ino绑定（不能按不同expected installation拆成两个锁）；同线程同root重入立即拒绝，另一线程有限等候，例如3秒monotonic budget；registry仅短时保护owner状态，不持NSLock等待OS锁。取到reservation再open existing锁，无O_CREAT；锁fd需0600/nlink1/size0和path/fd身份精确相同。取锁前后、每操作前后、fsync后及callback异常退出复核全部bound parents/lock。

`flock`只约束合作者，dup/fork可能共享同锁对象；不暴露/复制lock fd，O_CLOEXEC防exec泄漏。应用内不fork，此片不支持fork后继承lease。进程死锁由OS释放不是持久receipt。

所有POSIX fd有单一RAII owner，open成功即归owner；异常、callback退出、短写/IO失败都进入关闭路径。`fdopendir`只消费单独dup的目录fd，成功后closedir唯一负责，失败时原owner关闭；不关闭/转交lease的root fd。close结果未知报blocked，不盲目重试同整数导致关掉重用fd；不把close/finally异常改成成功。cleanup必须即使复验抛错也关闭已持fd并释放registry，避免异常遮蔽造成锁泄漏。

## 实际IO序列与公开Darwin边界

建议采用目录fd相对调用：`openat/fstatat(AT_SYMLINK_NOFOLLOW)/renameat/unlinkat`，所有名称来自固定enum单段leaf；目录fd锚定原parent，操作前后仍核OS路径/parent fd/root tuple。无/proc/self/fd拼路径、隐藏系统调用号、反射fd或私有API。

本机实际 iPhoneOS27 SDK公共头：openat/fstatat/renameat/unlinkat标iOS8+；renameatx_np/RENAME_EXCL标iOS10+；fdopendir/O_NOFOLLOW/O_NONBLOCK/O_CLOEXEC/F_FULLFSYNC有公开声明。此次只读声明/本机man调查，不把宏存在当runtime或filesystem特性通过。

1. read：fstatat限长/type/owner→openat(O_RDONLY|NOFOLLOW|NONBLOCK|CLOEXEC)→fstat比对→bounded读循环/EOF核验→fstat/fstatat size/tuple核验→parent checkpoint。只ENOENT返回null；NOFOLLOW+NONBLOCK避免lstat后换FIFO导致挂住。下游持有的NSData只copy，不给fd。
2. temp write：先复制输入、验证1..slotcap与fresh inventory/可用空间，再openat(O_WRONLY|CREAT|EXCL|NOFOLLOW|NONBLOCK|CLOEXEC,0600)；完整写/EINTR/短写循环、fstat权限/tuple/size、file fsync、准确readback、parent fsync/checkpoint。umask导致不符即blocked，不fchmod补救。遗留temp不truncate/reseal；失败保留现场，可能是0长/部分temp，不假返回observation。
3. publish：只两固定映射TEMP→对应FORMAL。先核同leasetemp observation、expectedOld bytes+tuple/absence、同parent与完整quota；existingOld用renameat，absent建议renameatx_np(...RENAME_EXCL)原子拒覆盖。其filesystem不支持时unsupported/blocked，**不偷偷fallback成会覆盖的rename**。准确文件fsync、目录fsync、final readback、temp确实消失后才返回physical结果。
4. 正式目标已经精确等于此次candidate的显式durable replay，也须重新准确file+parent fsync/readback；只返回“same bytes”不能补足上次rename后dirsync未知。
5. cleanup只PREPARE/两TEMP exact observation；验证futurecaller先授权不归Files证明。unlinkat后parent fsync/checkpoint+fresh inventory。前次unlink完成但dirsync未知，再试发现absent仍sync已绑定parent；read/inspect不自动sync/GC。prepare-only lease不能调用cleanup。

目录fd-relative解决parent路径重新解析的一部分问题，但**不是按旧bytes/inode的内核CAS**：同UID非合作者仍可能在验证与renameat之间改leaf；existingOld replace只是合作锁+精确pre/post检查。namespace变动后检测到失败可能已对原目录产生side effect，不能声称零写入或阻止所有同UID攻击。RENAME_EXCL只保证absent不覆盖，不能替代expectedOld CAS；不使用RENAME_SWAP拼一套未审rollback。

本片durability仅检查file/dir fsync返回及准确读回。Darwin本机fsync手册明确其不等于硬件掉电保证；F_FULLFSYNC公开常量不证明iOS真实介质可用。此片不加入无声fullsync降级、不宣称断电耐久，后续WAL须另审平台强持久合同。EIO/EINTR/ENOSPC/EDQUOT/目录sync失败都保持unknown/blocked，绝不伪造durable ACK。旧helper使用过fsync也不能补本片实际AppUID证据。

## 相同预算，准确计真实共存文件

与Android一致：active/temp各786432、prepare/temp各1572864；root逻辑长度总额4194304，含marker36/lock0/全部formal与temp，无按文件名减免；单次temp要求fresh可用≥incoming+65536，64KiB不是预留空间。

采用绑定root fd的公开fstatvfs/fstatfs可用空间观测，units/非负/乘法溢出先核；不把系统容量等同用户quota/可回收空间/保证不会ENOSPC。实际API/OS支持及AppUID下返回需实施后单独验证，不能用模型填真值。

令A/T/P/J为四data slot实际长度，M=36：inventory=A+T+P+J+M；写新T/J前在现有全部长度基础加incoming，不能先扣formal。rename不复制，但preflight必须计原formal和temp同时存在，rename之后fresh inventory才观察减少；unlink/dirsync未知不能先记容量已释放。

常见A/P/T上限合计3145764；四data满额4718592+36超过4MiB，必须拒绝而非自动删文件。真实按不同受限slot构造total恰4MiB/+1（含marker），仅为物理synthetic测试，不称合法WAL。准确slot±1/总额±1与available incoming+64KiB边界分别验证；后续AEAD/prepare最终格式需重新预算，不把本片IO cap当密码学格式已定稿。

## 拟定验收与Root待裁定项

完整新.mm+header进行macOS Foundation/POSIX真实临时FS/子进程锁测试；必要private backend注入的OS container/bundleID/permissions/available/cuts全部标synthetic，默认production工厂仍只当前真实NSBundle/OS paths，测试backend不进JS、不成为生产flag/path bypass。只读probe已经确认CLI无bundleID，不能把test-path注入冒充production AppUID正例。

必须覆盖：缺root/lock/marker零创建；仅temp不lease/prepare-only全部mutation拒绝；parent/leaf symlink、hardlink/FIFO/socket、坏uid/gid变化/fullmode/specialbits、根替换/lock inode换、未知项、scope/platform/BID不符；nofollow/nonblock读无挂起；短写/EINTR/file+dir fsync/rename/unlink/ENOSPC未知保留；expectedAbsent不覆盖/existingOld变更拒；durable replay及absent cleanup重sync；leaf/total/available exact±1；同thread跨实例/跨TU重入立即拒、线程竞争/两个独立进程flock、owner/线程/逃逸零IO；正常/异常/重复关闭与fdopendir ownership；错误日志固定无private字段。

真实iPhoneSimulator双arch和iphoneos arm64 SDK完整TU对象编译另列；macOS真实FS不是iOS sandbox/DataProtection/runtime，SDK对象不是App链接。后续Root可另授隔离App实际默认工厂与AppUID/容器/文件权限/FD/锁验证；不沿用旧证据或启动现有设备来补此提案。

需要Root决定：

- [ ] 批准新.h+.mm独立完整Files、当前bundle/home/support capture及建议base目录policy、六leaf/两lease mode、无创建/认证/恢复。
- [ ] 批准Darwin目录fd-relative默认实现及absent RENAME_EXCL failclosed；明确existingOld非合作同UID竞争不是内核CAS。
- [ ] 确认4MiB/768KiB/1536KiB/64KiB物理预算与fsync acknowledgment边界，强持久/WAL/初始化另片。

当前没有实施Files，也没有取得OS/key/floor/Session/received或ready。纯codec/r1证据保持原freeze；C05整项继续待开发。
