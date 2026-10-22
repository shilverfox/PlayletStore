# C05 iOS existing-only Files / lease r1

2026-10-16。独立 candidate 实现，Root 尚未合入，未接入口/工程/Host/bridge。对应批准的 [只读提案](/private/tmp/foundation-c05-ios-files-proposal-7d11daa2/docs/tasks/c05-ios-inbox-existing-files-lease-proposal.md) SHA `858a5efa038c21d6d08f93b65e857ab66fa7a830bf52dfdf424ab8156de713d9` 保持原 bytes；本文单独记录实施 delta，未改旧 Session/Boot/Debug、纯 codec/reducer/golden、Root 设备/依赖/服务。

## 范围与文件

新增完整 `FoundationDeepLinkInboxFilesV1.h/.mm`、完整 macOS caller `DeepLinkInboxFilesIOSRunner.mm`、独立 TU `DeepLinkInboxFilesCrossTU.mm`、Node wrapper `ios-deep-link-inbox-files.test.mjs` 和本文，共6个作者路径。既有 `FoundationDeepLinkInboxCodecV1.h` 仅只读支持输入，SHA `080eacfaa4227ed36e6f634539a4fdee0e83f0573cb8ed6780545ba6088bae2f`；不改其 schema 或 parser。

本片只做 native-private physical IO：真实 bundle/container 工厂、existing-only 目录/六 leaf 检查、合作锁、有限 opaque bytes、单文件 publish/cleanup。无 mkdir/bootstrap/创建 lock 或 marker、key/MAC/解密/floor/WAL/Session、OS callback/React/provider、token/claim/grant、Store/ready。physical marker 相等只是安装材料一致，不证明安装来源或授权。

## 生产上下文和固定盘面

`Files::ForCurrentAppExisting(expectedScope)` 没有 path/root 参数。Scope 必须为 ios；appId 精确匹配非空真实 `NSBundle.mainBundle.bundleIdentifier`，缺真实 bundleID 即固定拒绝，不用测试 ID 兜底。只读取 OS `NSHomeDirectory` 与 ApplicationSupport 列表。AppSupport 必须是 Home 下精确 `Library/Application Support`，不猜 AppGroup/扩展/其他容器。

只对 OS-returned Home canonicalize，并在工厂通过真实 FD 捕获 dev/ino/uid/gid/fullmode 后关闭该 FD；后续不能悄悄把同路径新 Home 当原容器。每次操作重核 OS 路径、canonical Home 及 lease 的父目录 FD。Library/support/root 从 Home 逐层 `openat(O_DIRECTORY|O_NOFOLLOW|O_NONBLOCK|O_CLOEXEC)`，`fstatat(AT_SYMLINK_NOFOLLOW)` 与 FD 身份对照，不能用 whole-support realpath 隐藏 symlink。Home/Library/support 要当前 euid、无特殊位或 group/other write；root 精确目录0700，同一设备。gid 不要求等于 uid，但捕获后稳定。

固定 root `foundation-deeplink-inbox-v1`；六 leaf：`inbox.lock` 0B、`installation.id` 36B lower UUID、`inbox.enc` 和 `.inbox-state.part` 1..786432B、`inbox.prepare.enc` 和 `.inbox-prepare.part` 1..1572864B。全部 regular0600/nlink1/euid/same-device；fullmode 包括特殊位。仅忽略目录结构 `.`/`..`，其他文件、目录、大小写变体、symlink/hardlink/FIFO/socket 均 blocked，不自动删除。marker 绑定 inode/完整身份及实际36B，防同 inode 内容改变或同 bytes 换 inode。只有 ENOENT 可算 absence。

无锁 `inspectExisting` 只读状态观察，非 snapshot/授权：Absent、Incomplete、Blocked、ReadablePrepareOnly、ReadableActive。错误状态不会创建材料。开 lease 后重新锁内盘点；prepare-only 固定只读，所有 preflight/write/publish/sync/remove/parent-sync 拒绝。已初始化的每次 checkpoint 用轻量 formal presence/type 检查保持访问类别：RW 必须仍有 active；RO 必须有 prepare 且不能出现 active。不会在新 temp 正处0B/部分写时递归完整 inventory。RW 可正常原子替换 active，也可明确删除 prepare。

## lease 和 observation 生命期

`withExistingLease(std::function<void(std::shared_ptr<Lease>)>)` 使用私有构造、不可复制的封闭 Lease。State 的 atomic active、创建线程和 callback TLS 必须匹配。callback 结束/抛 C++ 或 ObjC 异常均尝试复验已绑定 parent/lock，保留主错误；随后 invalidate，再准确释放全部 FD、OS 锁和 registry。外部 retained shared_ptr 本身仍是合法对象；失效后的**全部方法**在任何 IO 前固定 E_CLOSED，跨线程为 E_OWNER，不会解引用已析构的栈对象。生产不返回 fd/path/stream。

唯一进程 registry 定义在完整 `.mm`，不是每 header/TU 各一份，按真实 root dev/ino 而非 expected UUID 分锁。同线程同 root 跨实例/跨 TU 重入立即 E_BUSY；其他线程与独立进程按 monotonic 3秒预算等待。reservation 后只 open 已有0B lock（无 O_CREAT），使用 `flock(LOCK_EX|LOCK_NB)`，不混用 fcntl record locks，不持 registry mutex 等 OS 锁。只支持合作进程；不支持 fork 后继承 lease。所有 FD 为 CLOEXEC，真实独立 exec 检查不继承 inbox 父目录/root/lock。

Observation 私有构造，绑定本 lease 的 weak owner、固定 slot、present/absence、完整 inode 身份和准确 bytes。bytes 返回 defensive copy。新 lease 即使 scope 相同也先在 IO 前拒绝旧 observation；caller 不能自填 inode 或断言 absent。

跨 lease durable replay：未来 native owner 必须在新 lease `observe(Active)`，先把其 bytes 与自己已认证的 expected candidate 比对，再 `syncExact(fresh)`；本层不验证该 candidate 业务含义。跨 lease cleanup retry 同理 `observe(Prepare/Temp)` 取得当前新 observation；若前次 unlink 已成、dirsync 未知，新 observation 是 fresh absence，`removeExact(freshAbsent)` 仍做绑定 parent fsync。不能把旧 observation 或 caller 提供的 nil 当事实。prepare-only 即使 retry 也不获写权。

## 操作、预算及失败边界

读为 lstatat→限长/type/owner→nofollow/nonblock open→fstat绑定→bounded EOF读→FD/path身份和 size 核验→close/checkpoint。只 ENOENT absent；FIFO 替换不会挂住。写先 copy input、fresh inventory 和 available 预算，再 O_CREAT|O_EXCL 创建固定 temp；不 truncate 遗留 temp，不 chmod 修复。完整写循环处理短写/EINTR，准确 file fsync、readback、dir fsync。readback 必须仍与**本次创建/写完 FD 的 complete inode 身份**相同，不能只同 bytes 就接受另一个 inode。失败保留0B/部分/完整 temp，可能使后续盘面 blocked，不 promise 自动恢复。

两种 temp 只能发布到各自 formal。目标 fresh present 用 renameat；fresh absent 用真实 `renameatx_np(RENAME_EXCL)`，不支持则拒绝，没有 overwrite fallback。读回要求准确原 temp inode+bytes、temp absent、file+parent fsync 和 fresh inventory。same bytes replay 显式 `syncExact`，不是任意 publish 成功捷径。cleanup 仅 prepare/两 temp（绝不 active/marker/lock），要求同 lease 观察，unlinkat 后 dirsync+fresh absence/inventory；absent retry 也 sync。

4MiB 总额含 marker36/lock0、所有 formal/temp 的当前真实长度；不按文件名扣除旧数据。写前 peak=current+incoming，available 必须≥incoming+65536；使用实际 root-FD `fstatfs` 的非负可表达乘积，不是 quota 预留或 ENOSPC 保证。每 leaf/total/available 精确边界分别检查；四 data 满额会超总额，不自动 GC。

每个 FD 单一 RAII owner，close 只尝试一次，不在 EINTR/未知结果后重试同整数。`fdopendir` 消费独立的 `openat(root, ".")` 描述符；成功后仅 closedir 负责，失败由 RAII close；不用 dup(root)（dup 会共享 readdir offset，导致下一 inventory 从 EOF 开始）。callback finally 即使最终检查失败也必清理并释放 registry；清理错误不会被报告为成功。

目录 fd 相对 API 约束 parent 解析，但 existing-target rename/unlink **不是内核 bytes/inode CAS**。同 UID 非合作者仍能在检查与 syscall 之间换 leaf；前后检查失败可能已有写入/删除/rename副作用，不能说所有失败零写。RENAME_EXCL 只防 absent 的覆盖。file/dir fsync 只证明内核调用返回及准确读回，不证明硬件掉电耐久；没有自动 F_FULLFSYNC 降级。强耐久、并发非合作威胁、认证 WAL 决策均另片。

## 实际验证和未验边界

显式 opt-in：

```sh
FOUNDATION_IOS_INBOX_FILES_TESTS=1 node --test packages/foundation-native-debug/ios-deep-link-inbox-files.test.mjs
```

最终同源 Node4/4，0skip；完整新 `.mm` 的 macOS Foundation/真实临时 POSIX caller116项通过。包括：缺 root/lock/marker零创建、prepare-only mutation拒绝、safe-retain关闭/跨线程/跨lease零IO、跨TU registry、线程竞争、权限fullmode/gid变化/unknown/type/symlink/hardlink/FIFO/socket、scope与marker变化、实际FIFO竞态、准确输入copy、temp同bytes换inode、访问类别变化、同/异目标发布、真实RENAME_EXCL最后 syscall 前竞态无覆盖、cleanup/replay/fresh absence重sync、per-leaf/total/headroom边界、正常/异常/多轮FD计数与异常主错误保留、独立exec无FD继承。另Node通过两个独立 exec 进程真实 flock holder/contender/release/reacquire，并非只两个同进程对象。

短写/EINTR、ENOSPC/EDQUOT/EIO、file/dir sync、rename unsupported、unlink 错误和 cut 使用显式编译宏 `FOUNDATION_INBOX_FILES_TEST_BACKEND` 下的 syscall-boundary模型；真实文件、真实权限、真实 rename/fsync/flock 其余路径正常执行。未真实耗尽磁盘、设置用户quota或制造硬件IO错误；不把模型当 OS 实际报错。wrong-UID分支有生产检查，但本机未提权制造其他 UID 所有文件；不冒称该运行用例通过。gid测试使用 getgroups 返回的实际所属替代 group，不假定 gid==uid。

三个SDK target：Simulator arm64/x86_64 与 device arm64，部署15.1、SDK27。每target对**完整生产 `.mm` 无测试宏**和独立默认接口 probe 各编一个真实 object，共6对象；使用公开 Darwin API、availability 编译检查，无替换函数/mock。完整 caller 仅 macOS 执行，测试 path/bundle/context/故障 seam 显式 synthetic，生产工厂仍缺真实 BundleID 就拒绝。编译命令显式启用 C++/ObjC exception 与 ARC exception cleanup；未来工程接线需保留完整异常清理配置。

默认 Node1pass/3skip，原生运行和SDK编译都明确 opt-in，没有把 skipped 算真实验收。独立证据目录在 candidate 同级 `evidence`；final-build 保存实际 macOS binary/native报告、六 SDK raw object、完整命令/结果与 source-freeze。历史首轮编译缺 include/字面量空格、大小写FS/非所属group的setgid夹具差异日志保留；修正夹具而非降级生产 predicate。

**未验**：实际 iOS App默认工厂/AppUID/container与DataProtection、完整App链接/启动、真机、跨重启/掉电、bootstrap/backup/key/AEAD/MAC/floor/WAL/Session/provider/bridge/OS入口/ready。未加 pbxproj、不启动任何 simulator，不沿用历史完整App证据。C05仍未整项完成。

- [x] 独立 candidate 完整 existing-only Files/lease
- [x] safe-retain handle、owner-bound observations、fresh replay/cleanup
- [x] macOS真实FS/TU/线程/独立进程锁、故障模型、三target生产SDK编译
- [ ] Root独立验收/合入
- [ ] iOS实际默认工厂/AppUID/工程/入口及后续认证WAL（另批）
