# C05 Android Inbox S2b：固定初始化与准确前缀恢复候选

日期：2026-10-18。负责人：release_control 子 agent；验收：Root。Root 作者源不直接修改。候选位置见本目录上级的 inputs.json、author-allowlist.json 和 validation.json。

本片新增四个完整 native-private TU：`FoundationDeepLinkInboxBootstrapV1.kt`、`FoundationDeepLinkInboxBootstrapKeysV1.kt`、`FoundationDeepLinkInboxBootstrapFilesV1.kt`、`FoundationDeepLinkInboxProcessOwnerV1.kt`。默认 factory 实际 Context→既有 `FoundationCandidateTrustedOsBaseV1`→Android Os/KeyStore/JCA。实际 load-only 发现器直接走 Root S2a `forNativeContext`；internal testing seam 才使用模型 Backend。旧 S2a/S1/codec/Session/Candidate TU 原字节保持不变。Root 后续明确批准旧 Files 只增加共享进程 owner gate 包裹；原六 leaf/4MiB/prepare-only RO、existing-only无初始化与旧ThreadLocal语义不改。旧 Files 源、runner及wrapper before/after SHA均进allowlist。

## API 与证明边界

- `BootstrapV1.forNativeContext(Context)`：固定 applicationContext.packageName；实际 noBackup base 的捕获、dev/ino/uid/gid/mode 复验，没有 caller path、app、durable、授权布尔值、validator predicate。
- `initializeOrResume()`：无业务参数，唯一结果 `BootstrapComplete` 只表明准确 empty initial disk facts；不表示 Current/Stable/Received、claim/ingress/Session/Host 或 ready/capability。
- BootstrapComplete constructor 私有，内部 verified factory 重新 actual OS+MAC/AES、COMPLETE digest 与真实初始 marker/active/lock/binding sync/readback，不能凭 caller 状态构造。
- 私有 durable proof：DurableBinding/InitialDisk 的构造和每次 checkedBytes 都走 actual fixed IO 的锁内 checkpoint、file fsync/readback、parent fsync；释放 lease 后无效，不能以传 `true`、缓存 proof 或 noop predicate 追加 latch。
- 创建 helper 每次 OS discovery/key effect 都要求实际同一 fixed IO bootstrap owner 仍持锁。INTENT/data keys/首次 seal 额外要求真实无 Inbox child、没有 formal/temp binding；存在任一 binding 后仅 load-only。没有通用 key getter、MAC/seal 任意 payload、delete/reset API。

## 固定 IO 与锁

原 Inbox 六 leaf、4MiB、prepare-only RO 原合同不动。新增 sibling `foundation-deeplink-inbox-bootstrap-v1` 仅 bootstrap.lock、binding.bin、.binding.part。目录0700、leaf0600/当前UID/nlink1；目录/文件 pre/post dev/ino/uid/gid/mode、真实 fd/path identity/readback，未知内容、symlink/FIFO/hardlink/坏 mode 都保留拒绝。binding raw≤16384；sidecar≤65536、Inbox≤4194304、每阶段可用空间必须保留65536。

锁顺序严格是 bootstrap.lock→inbox.lock，FileChannel.tryLock 合作语义，与旧 Files 同 OS lock 类型；等待上限3秒，处理中断保留 interrupt flag，finally关闭真实锁/channel/fd。Android公共 FIS/FOS(fd) 为 non-owning，外层 Os.open 持有唯一 Os.close。主机模型用真正 NIO owner，不拿主机运行证明 Android fd 行为。持锁 inode 不另开/关闭 read/sync FD：0B lock 只核 metadata，fsync 直接通过实际 held fd；另测 durableInitial 后锁仍能阻塞第二 JVM。创建函数返回实际 Node，owner 继续比较到 fsync/readback/lock handoff，不在函数边界重采纳同 bytes 的新 inode。

Bootstrap 不调用旧 Files.withExistingLease，不存在 RO 升级回调。新增进程 owner registry 按 default 两端相同 `appId + ":" + canonicalInboxPath` 原子取得唯一 token，任何线程已有 owner 即立即 Busy，不打开/关闭第二个 lock inode fd。没有 exposed busy getter / check-then-open。旧 Files 在原ThreadLocal active.add后、任何root/preinventory/lock fd前取得；Bootstrap在baseCheckpoint/协调mkdir/任何fd前取得。真实所有fd关闭→registry校验同一token并移除→旧ThreadLocal移除。异常后可重新取得，同线程/跨线程/逆序调用均无第二fd效果；跨JVM仍靠OS锁。上层若需要等待，只能在owner回调外显式重试。

保留真实失败日志：最初 direct-lock 双JVM通过不足以覆盖proof内部另开/关闭lock fd；进一步逆序调用反例证明 tryLock Overlapping 后关闭第二fd也会释放原kernel fcntl锁。`bootstrap-before-process-gate-failure.log` 保留4过1失败现场，不能把此前窄检查当最终通过。旧 Files 原127中一项“same-process second thread waits”按Root批准改成“立即拒绝、未开fd、原owner释放后外部重试成功”；最终说明为126原合同+1并发语义调整，不声称127原样通过。

## 合法前缀与动作

| 实际完整 OS/FS 前缀 | 唯一允许动作 |
| --- | --- |
| 可信 base，bootstrap child absent/空/仅准确0B lock，完整 OS 无安装材料，Inbox child absent | durable 协调 lock 后锁内重新完整发现；N+5≤4096，准确峰值/空间预检；native UUID + exact descriptor INTENT |
| INTENT only | 创建 AES，真实 KeyInfo readback；AUTH 不允许先于 AES |
| INTENT+AES | 创建独立 AUTH，真实 KeyInfo readback |
| INTENT+AES+AUTH，无任何 binding 和 Inbox child | 以旧 S1 一次 seal canonical empty ledger，FDII fixed possession MAC；独占写 .binding.part、fsync/readback |
| 完整 temp binding，formal absent，尚无 BOUND/COMPLETE | actual HMAC/AES/旧完整 empty codec 验证，load-only；显式重 sync→rename→parent sync→formal readback |
| formal binding，temp absent，无 BOUND/COMPLETE | actual 验证、formal file/parent durable proof，再 add/readback exact BOUND |
| BOUND，Inbox absent/空 root/准确0B lock | 专用创建 root/lock并 sync，不经旧 Files RO lease；仍无任何业务授权 |
| BOUND+lock，marker absent | 独占写准确36B installation；完整 marker 之前不能出现 active/temp |
| BOUND+lock+准确 marker，active/temp均 absent | 写准确 binding.activeFrame 的临时文件；不重 seal |
| 上述前缀+完整准确 active temp，formal absent | 显式重 sync→rename→parent sync/readback |
| BOUND+准确初始 formal active，temp absent，COMPLETE absent | actual scope/OS/crypto 与 marker/active/lock/binding 全 durable/readback；add/readback exact COMPLETE |
| COMPLETE | 只验证，缺 Inbox root/lock/marker/active/binding 或 key 绝不补造；只返回准确初始盘面事实 |

所有 partial/畸形 binding、partial marker/active、formal+temp 两份、未知 leaf/role、第三份 ciphertext、BOUND后丢 key/换 AES/AUTH、COMPLETE后材料缺失均 blocked 保留；没有 delete-on-error、猜修、兜底重建、修改原六leaf规则。异常结果未知时保留现场，后续新 owner 锁内重新按 exact OS+FS 前缀判定。模型 cut 是注入异常，不称 SIGKILL/断电。

## 实际预算

独立 Python/Node canonical UTF8 复算：appId 为合法 ASCII，长度 A：descriptor=179+A，empty clear=222+A，FDIB frame=260+A，FDII binding=484+2A。A=1/34/256 时 binding 为486/552/996（实际测试 app 长度以 runner 为准）；从不 padding 制造有效16KiB样本。

初始化第一 protected INTENT 前，以完整真实 inventory 加 binding、36B marker 和准确 active 的后续峰值预检；每次 incoming/create/rename/latch 前再观察库存/可用空间。rename 按移动不是复制；若 formal/temp 同时存在，它们实际字节先计入 inventory，再作为未知前缀拒绝，不减掉可疑内容抵预算。独立目录预算不合并放宽；两个目录 observed+incoming 的 headroom 一并计费。磁盘空间变化可能在任何后续阶段使操作保守失败，已留下证据不可删除。

## 本片测试与不作的声明

- [x] 13 个完整 production 旧/新 TU SDK36 编译，不用抽取默认 backend 或 host model 来替代 SDK 编译。
- [x] 真正主机 POSIX 文件、fsync/atomic rename、JCA AES/HMAC；明确 KeyStore/Android fd metadata 模型。
- [x] 所有效果事件前后与每17B短写 cut；按独立实际完整/partial bytes 分类，合法前缀必须成功重试；partial必须 blocked且字节/keys不变，句柄归零（不能每个cut都随意二选一）。
- [x] 4096完整发现、N+5容量、physical4MiB、可用65536阈值；不拿 padded max 当合法初始记录。
- [x] 完成后丢失/换key、未知/双份记录、hardlink/symlink/FIFO/mode、读取中同 bytes 换inode、proof过期、外部 helper无锁调用、opaque结果。
- [x] 两个真实 JVM 对准确 bootstrap.lock 合作、durableInitial后Inbox kernel锁仍持有；旧Files回调/跨线程与反向调用无第二fd效果，外部JVM不能穿透第一owner。
- [ ] 默认 Android Context/AndroidKeyStore/ART 实际运行与真实 FD closes：尚无本片设备证据。
- [ ] 实际进程 kill/断电持久保证、恶意同UID/OS全wipe/卸载重装抗回滚：不由主机模型声称已证明。
- [ ] S3普通WAL/protected current head、Store、ingress/Session/Host接线、iOS对等与整体C05：不在本片实现。

新增入口仍没有生产 caller/bridge/capability，协议不能因此获授权。未来真实 S3 successor active 不是这里的初始事实，必须由后续真实 protected head loader 分派；本初始化器保守拒绝/保留，不能重置它。
