# C05 Android existing-only Inbox Files / lease：候选实现 r1

状态：Root 已批准 `c05-android-inbox-existing-files-lease-proposal.md` 的三个最小项；本 revision 在独立 candidate 实现并提交源码验收，未合入或注册 production。旧提案和旧 codec/reducer/golden 均不修改。本片只证明限定文件 IO，不提供投递、crypto、Session、WAL 或执行授权。

## 作者文件与未修改依赖

新增完整 TU：`apps/mobile/android/app/src/main/java/com/boilerplate/FoundationDeepLinkInboxFilesV1.kt`。

新增独立 wrapper/实际 Kotlin runner：

- `packages/foundation-native-debug/android-deep-link-inbox-files.test.mjs`
- `packages/foundation-native-debug/test-tools/DeepLinkInboxFilesRunner.kt`

SDK 和主机编译均引用另外五份完整 production TU，未抽类、未 stub、未修改：`FoundationSessionCandidateKeyProviderV1.kt`（包含原 `FoundationCandidateTrustedOsBaseV1`）、`FoundationSessionCandidateKeyPossessionV1.kt`、`FoundationSessionCandidateCommitmentV3.kt`、`FoundationCommitAndroidFiles.kt`、`FoundationDeepLinkInboxCodecV1.kt`。具体 SHA 与真实编译依赖列在本片交付 manifest，不能把 candidate 的 `readonly-inputs.json` 或绝对作者 workspace 路径作为测试运行前提。

默认构造只接受 native `Context` 与预期 `Scope`，强制 `appId == Context.packageName`、合法 inboxInstallation、platform android。固定 Context noBackup canonical child 为 `foundation-deeplink-inbox-v1`。internal host backend 是明确的测试 seam，不是 JS API，未注册 React package。

## 已实现的封闭接口

`inspectExisting()` 返回 ABSENT / INCOMPLETE / EXISTING 和物理 access/count，只读、不持锁，不证明一致快照或合法材料。`withExistingLease { ... }` 在真实锁内重新读取 root、marker、inventory 后创建私有 Lease；外部只能获得 `ExistingLease` interface，不能构造实际 Lease。全部操作校验创建线程、有效期、同 root/lock 身份；callback 退出或异常 finally 检查并失效，逃逸/跨线程在 backend IO 前拒绝。同线程同 root 重入直接拒绝，合作线程/进程由 FileChannel OS lock 排他。

Lease 包含 `checkpoint`、`installationObserved`、`inventory`、四 DataSlot 的 `read`、两 Temp 的 `preflightTemp/writeExclusiveTemp/publishExact`、`syncExact`、三 Removable 的 `removeExact`、`syncParent`。不返回 File、路径、fd 或 key。ByteObservation 持有 bytes 私有副本，读取再次 copy，toString 不含 payload/path/UUID。

| 固定 leaf           |            完整文件长度 | 允许操作                                      |
| ------------------- | ----------------------: | --------------------------------------------- |
| inbox.lock          |                       0 | existing-only 锁，无 create/truncate/delete   |
| installation.id     | 36 ASCII lowercase UUID | 只读并匹配 expected scope，不代表认证 locator |
| inbox.enc           |               1..786432 | active 只读/精确替换，不直接删除              |
| inbox.prepare.enc   |              1..1572864 | prepare 只读/精确替换/显式删除                |
| .inbox-state.part   |               1..786432 | 固定唯一 active temp，O_EXCL 创建             |
| .inbox-prepare.part |              1..1572864 | 固定唯一 prepare temp，O_EXCL 创建            |

缺 private root 不 mkdir；缺 lock/marker、无 active/formal prepare、仅 temp 为 incomplete，不能获得 lease。formal prepare-only 只授 READ_ONLY 物理 lease；其 preflight/create/publish/sync/remove/syncParent 六入口全部在 backend IO 前拒绝。RW 失去 active、RO 出现 active 均不能借盘面变化继续或升级。

总文件长度含 marker、lock、全部四 data slots，必须 <=4194304。每次新增 temp 还检查可用字节 >= incoming+65536。它们是逻辑文件长度预检与 headroom，不是磁盘预留、真实块/journal 计费或可恢复事务证明。未知 sibling、子目录、symlink、hardlink、FIFO、权限或身份异常保留现场拒绝；不按文件名扣除已有角色。

## 身份与耐久边界

复用原 TrustedOsBase 的可信 Context base 规则：0700 或精确0771，后者 uid/gid 对应当前进程；private child 必须0700、regular leaf0600、owner UID 当前、nlink1。前后身份包含 dev/ino/uid/gid/fullMode；文件还包含 size/nlink。固定 child 的 canonical 身份与 base/root/lock fd/path 连续复验。只有 Context 系统 base 可用既有 alias 规则，不能用任意 caller 路径 canonical 化获得访问。

Android lock 使用 existing `O_RDWR|O_NOFOLLOW|O_NONBLOCK`，无 O_CREAT，限时 tryLock。Android public FOS(fd) 的流/channel不拥有 Os.open fd：外层 finally 单一 Os.close；Core reader 则使用原 owner-closing stream，不双重关闭。read 有 noFollow/nonblock 与 fstat/lstat 前后检查、有限 buffer；只有 ENOENT 是 nullable。真实 Android 的 EINTR/短写循环、descriptor fstat/close 路径本轮仅 SDK 编译，未运行 ART。

writeTemp 独占新 fd 写完整 bytes、file fsync，返回该 fd 对应原 Node；Lease 首次 readback 必须仍是此 Node，并绑定它跨 parent fsync。未知错误不删除 sole temp。

publish 在本次操作首次准确读取得到 temp 和 old formal 的 Node；之后每次 sync/rename 前后都绑定同一 Node+bytes，backend syscall 接收并重新校验这些 expected Node，不重新捕获一个同 bytes 新 inode 当作原对象。rename 后 formal 必须为**原 temp inode**、temp absent；formal/file+parent fsync 后再次 readback。temp absent 的物理 formal replay 同样绑定首次 formal inode并重新 file+parent fsync，不证明过去的 WAL 已完成。

syncExact 绑定首次 Node+bytes；removeExact 绑定首次 Node+bytes后删除，随后保持 absent并 sync parent。上次 unlink 成功而 dirsync 未知，显式缺失重试仍 sync 原已验证 parent。read/inspect 不暗中 fsync/GC。任何未知返回不能称零副作用。

这是一组绝对固定路径的 pre/post/fd 检测，并非 dirfd-relative renameat/unlinkat CAS。测试覆盖在检查点间同 bytes 换 inode和不同 bytes 替换；**不宣称阻止非合作同 UID 在单 syscall 间恶意 namespace/ABA 竞争**，也不证明外部 floor、MAC、防回滚、OS callback 或 unlink 的业务授权。

## 同源验证与证据分类

实际测试命令（从 candidate 或合入后的 checkout 根执行）：

```sh
FOUNDATION_ANDROID_INBOX_FILES_TESTS=1 node --test packages/foundation-native-debug/android-deep-link-inbox-files.test.mjs
```

默认没有该开关时三个独立 native suites 明确 skip，不把 skip 算 pass。Wrapper 仅对自身 ROOT 的六完整 TU+runner 捕获前后 SHA。交付前另在**不含 readonly-inputs.json** 的独立 copy 跑默认3 skip与 opt-in3/3。

本 revision 最终实际运行：

- 127 个命名 Kotlin cases：82 首轮基础与故障例、43 个首次 Node 连续性反例、2 个新建 temp fd→首次读回反例。主机运行的是完整新 TU 与真实 JDK NIO 文件/权限/硬链接/symlink/FIFO/rename/fsync/FileChannel lock；Context、UID/fd关联、可用空间和异常注入是显式模型。org.json 是主机20180813实现，非系统 ART JSONObject。
- 另一个 suite 将六份完整 production TU 对真实 Android SDK36编译，未执行 AndroidBackend。
- 另一个 suite 启动两个新 JVM，实际同根 OS lock 互斥，holder/contender PID和等待结果入公开日志；不是 Android App UID 测试，也不是 SIGKILL/断电恢复。
- 私有测试树在 after 清理；不创建/操作任何 App、设备、Keystore、服务、Session 材料或 Root 源码。

保留早期日志：第一次 public SDK `Os.unlink`/nested typealias编译错误；第二次主机 fixture `/var` alias 与 canonical 路径不一致（只修 fixture）；第三次82用例首绿；第四次 Unit 返回值编译错误；第五次125用例；第六次127用例；最终 portable 日志单列。早期失败未覆盖成通过。

## 后续仍未实现

Files 没有 bootstrap/key/floor/locator/认证 envelope/WAL domain、Session capture、native URL ingress、claim/consume/execution/handoff/ACK、React/Host 或业务 ready。未来适配需要独立审批的初始化与授权证明、encoded envelope真实阶段预算、独立 durable WAL/floor 和准确清理授权。本片不能使 C05 或 schema3业务状态变 ready。实际 AndroidFiles App UID IO/权限/fd/namespace验收也仍需 Root另行授权；本轮不运行设备。
