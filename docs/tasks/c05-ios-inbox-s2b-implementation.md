# iOS C05 Inbox S2b：专用初始化与 genesis head

本片已于 2026-10-20 经 Root 独立源码、207 项完整主机回归及 P1 红→绿验收后选择性合入，并补齐 PBX Sources/framework；实际 iOS Main SDK 已通过 arm64/x86_64 编译、链接及最终 Mach-O 独验；真实 Keychain/设备验收仍待，见[Root SDK 验收](../../artifacts/p1-c05-ios-inbox-main-sdk-root-freeze-validation.json)。它在冻结 S2a source1049 之上实际实现首次初始化、准确前缀恢复和 existing-only genesis seed，不登记 Host/Ingress/Store/capability。S3 ordinary head writer/prepared/WAL/current Store 与唯一 Session 来源仍未实现。macOS 主机证据不等于 iOS SDK、应用沙箱或真实 Keychain 运行。

## 封闭 native API

`FDIBS2::Bootstrap::ForCurrentApp()->initializeOrResume()` 无业务参数。默认来源固定 NSBundle.mainBundle.bundleIdentifier、NSHomeDirectory 和 Foundation/Security 的真实平台实现。返回私有构造的 BootstrapComplete，仅表示本次精确 empty initial facts，不能作 Current/Stable/Received/Grant。`HeadBootstrap::ForCurrentApp()->seedInitialOrResume()` 只读打开已有协调目录和 Inbox，验证 COMPLETE、真正初始盘面与 HMAC/AES 后补齐准确 genesis 前缀；返回私有 SeedObservation。

没有 public fresh/durable/valid 布尔参数、validator 回调、调用者路径/app/key/nonce、通用 MAC 或 key getter。测试宏才提供合成 home 和明确 SecItem 端口。Keys/Lease/BindingProof/DurableBinding/DurableInitial/BootstrapComplete/SeedObservation 的构造均封闭，普通调用方不可伪造。BindingProof 的 scope/frame 是防变的捕获数据，不是 live 准入；任何 FS effect 入口仍执行实际 `checkedBytes()`，复验 live owner、独立 OS 快照、真实 HMAC/AES、旧完整 codec 与 exact empty。Durable proof 每次使用都复验当前同线程 owner、实际 inode/bytes、fsync/readback/父目录，lease 失效后先拒绝再 IO。

原 S2a FDII v1、16KiB、descriptor/bootstrap-possession/head-possession purpose、active FDIB/AAD 和 platform=ios 不变。S2b snapshot 直接严格执行同一九 role grammar，比较真实属性和材料，避免在每个底层读取中递归重复五轮 S2a 验证；高层 admission、BOUND、COMPLETE 和 genesis 结束仍实际调用 S2a verifier。初始认证仍对新加载材料进行双 HMAC/AES 与 exact canonical empty 验证，不能由 alias/account 文本代替 possession。

## Keychain 与首次权限

默认私有 creator 实际执行 SecRandomCopyBytes(32) 与 SecItemAdd，固定独立 app-hash service、精确 role account、AfterFirstUnlockThisDeviceOnly、synchronizable=false、Data Protection Keychain。无 Session/Candidate/Boot key、installation.secret 或其它授权复用。只新增，不 Update/Delete/Reset；Add 错误返回 UNKNOWN 并保留，之后须重新完整观察。随机源失败不创建记录。 owned 临时 mutable key 缓冲 finally 尽力清零；不宣称 Foundation、CryptoKit、OS 或 immutable 副本完全擦除。

现有通用 Security TM 固定 service 前缀 `foundation.secure.<bundle>.<namespace>`，本域 `foundation.c05.inbox.keychain.v1.<appHash>` 与其不相交；JS 不能通过该通用 TM 访问本域。公开 API 不提供 Android KeyInfo 风格 origin/算法硬件证明；本片证明默认 creator 路径、真实 OS 属性及密码学配对，不把任意 NSData32 称为 Keychain 来源。

先完整 app-fixed OS 发现，才可创建私有协调材料；锁内再观察。NoInstallationEvidence 不是权限，只有默认 native context、具体 live bootstrap owner、完整 namespace 与实际 Inbox/binding 均不存在，才进入新安装分支。有任何 OS 安装材料时协调目录/lock 必须已存在；不以其丢失授权重建。空 OS + 已有 Inbox 也先拒绝，不创建协调目录。已有 BOUND 后只接受 lock→marker→active-temp→active 的准确前缀；COMPLETE 后任何 key/binding/root/lock/marker/active 缺失或材料错配均保留 blocked。BOUND 物理缺锁仅在 Inbox 目录真正为空时允许补锁，不能凭既有 BOUND 材料重建已有 marker/active/temp/prepare 的缺锁盘面。

## 固定目录、预算和锁

`Library/Application Support/foundation-deeplink-inbox-bootstrap-v1` 只允许 bootstrap.lock、binding.bin、.binding.part，总量65536，binding最多16384。原 Inbox 仍为 `foundation-deeplink-inbox-v1` 固定六 leaf、4MiB，active/temp786432、prepare/temp1572864，marker36B、lock0B，prepare-only RO 不升级。

真实 nofollow/openat/fstatat、UID/GID/mode/dev/ino/nlink、叶与父目录前后身份、独占创建、准确短写、fsync/readback、RENAME_EXCL 与 parent fsync 均实际实现。未知叶、目录/符号/硬链接、模式、partial bytes、formal+temp 双份、第三 cipher 都保留拒绝。只允许准确的完整 temp 重新同步和一次发布，不按 mtime/版本猜测，不删除未知现场，不在重试重新 seal 已持久候选。

首次 INTENT 前按完整 canonical bytes 计算后续 binding+frame+36 峰值，预检当前库存/上限/available>=incoming+65536。iOS 的精确长度为 descriptor=175+A、empty=218+A、frame=256+A、binding=476+2A，代码实际编码计量，不依赖公式估计。每个创建/新增/rename/latch 再检查库存与 headroom；BOUND 前用已认证 binding 明确预检剩余 marker+frame。cap 是逻辑文件长度和观察时可用空间，不是块级磁盘预留或 Keychain 系统空间保证。Keychain 自身 Add 失败仍 UNKNOWN。

顺序 bootstrap.lock flock -> Inbox physical claim -> inbox.lock flock。唯一真实 .mm 中的 ProcessOwner registry 按实际(dev,ino)共享 condition_variable，保留原 Files 同线程 Busy、其它线程等待和同一个3s absolute deadline；不以立即 Busy 替代。Bootstrap 在任何 bootstrap.lock 前拒绝当前线程已持 Inbox owner。旧 Files 全部公开 API、RO、lease/cleanup 行为不改；wrapper 仅加入新 .mm 真链接和 h/mm 输入。Inbox 的物理 claim 在任何第二目标 lockFD open 前取得。0B held lock 不另开读/sync FD，fsync 直接使用 held FD。先逻辑失效，再尝试所有 FD 清理，最后释放 registry；关闭失败返回错误，不宣称已物理关闭，也不危险重试 close。仅正常成功路径有真实关闭证明。

## 持久顺序与恢复

1. 准确空 namespace/盘面，live owner、预算 -> native UUID、INTENT；独立 AES、AUTH 各自 Add/readback，AUTH 不能先于 AES。
2. 无 binding/Inbox 时仅一次真实 S1 seal empty，FDII HMAC；独占 .binding.part、fsync/readback -> exact rename binding.bin、parent sync。
3. 具体 DurableBinding 验证实际 formal bytes/inode/sync -> BOUND/readback。不接受 durable=true 或 caller validator。
4. 已验证 BOUND 才能专用创建 Inbox root/0B lock、精确 UUID marker、准确 active temp -> publish active；不调用旧 RO lease。
5. 具体 DurableInitial 验证 binding/marker/active/held locks/parents/OS+crypto -> COMPLETE/readback。完成后只验证；损坏缺失不补造。
6. Genesis 只走 existing coordinator + existing Inbox；空初始 facts 必须持续成立 -> head-intent(frameHash)、head(version1/frameHash/installation)、head-ready(frameHash)。ready-with-missing-head 从 parser 起拒绝，绝不 reseed。已有后来普通 head 或后来 active 不是 initializer 的初始事实。

## 实际主机验收与限制

最终 opt-in wrapper `ios-deep-link-inbox-bootstrap.test.mjs` 实际编译10个完整 ObjC++ TU+既有 Swift S1，执行39个 core场景、168个精确效果切点：116完整前缀精确恢复、52 partial bytes/keys/tree 保持 blocked。切点完整唯一集合1..168，按固定12组顺序运行，每组独立目录/进程与90s上限，不删失败切点。包括真正两个 exec 子进程分别持 bootstrap/Inbox flock，父流程超时后对方锁仍在，释放后可重新成功；不是 mock 锁。过期及异线程 durable proof 实际拒绝，missing/replace/unknown/mode/symlink/hardlink 与完整峰值门槛有真实主机反例。

九个独立编译反例拒绝私有 proof/creator/Files factory；默认无宏完整生产 TU 实际编译链接，只有真正 SecItemCopyMatching/SecItemAdd/SecRandom imports，无 Synthetic/TestAccess 符号。旧 S2a50+6、S1 392+12 与 Files116+双exec同源主机回归通过。production facade 设内部 autoreleasepool，捕获数据仍由强引用维持，限制无外层 pool 的 native caller 的临时对象。

保留早期编译错误、单大 pool/过高并发的90s测试超时。11组过高并发引发 fsync 争用是作者测试调度错误，均不计通过；owned groups已物理退出。后续顺序执行和最终 fresh wrapper 全部通过，未把超时称为实现编译或设备失败。

本段为原私有候选交付时范围：当时尚待 Root 独审、SDK/Main 接线与运行。当前 Root 独审、PBX 接线和实际 Main SDK 已通过，见本文开头；隔离应用真实 Keychain/沙箱首次与冷恢复仍待。原私有候选交付本身未调用真实 Keychain、完整 iOS SDK、模拟器或设备；cut是注入异常，不是真实进程 kill/断电；不承诺抵抗恶意同 entitlement native code、整域 OS 清空或合法旧 Keychain/整机快照回放。未提供 S3/Store/ingress/唯一 Session 接线或 capability=true。

## R2 精确前缀安全修订

独立 peer 对冻结 R1 的实际类复现了两个 P1：BOUND 尚未 COMPLETE、已有 marker 或 marker+active 时物理删除 inbox.lock，旧 `takeInbox(true)` 会补造锁并新增 COMPLETE。原 R1 source/archive/失败证据保留，Root 尚未合入。R2 仅修改 BootstrapFiles guard、既有 runner、wrapper 计数和本文档四路径，PBX 与其余 native 字节不变。

`takeInbox(true)` 在取得实际 Inbox physical claim 后、任何 inbox.lock open/create 之前观察严格库存：prepare/prepare-temp、active+active-temp 同在立即拒绝；缺 lock 必须其余五 leaf 全空；缺 marker 不能已有 active/temp。于是唯一允许的 BOUND 盘面是空目录、lock、lock+marker、lock+marker+准确 temp、lock+marker+active。未知叶、错误 mode/nlink/长度等由既有 inventory 在同一前置观察拒绝。不更改 create=false 的现有 COMPLETE 打开路径，不改变锁预算、ProcessOwner、旧 Files、Keychain、purpose/预算。这里的观察仍不宣称抵抗恶意同域 native 并发改盘或合法旧完整快照回放。

同一 peer 五例已独立 red(2失败)→green(5通过)，实际 macOS POSIX+明确 SecItem 端口，不是真实 Keychain。新增既有 runner 十例：两个故障、合法空目录、有效有锁 BOUND、COMPLETE 缺锁、temp/prepare/prepare-temp 缺锁、active/temp 缺 marker。所有拒绝实际比较原树身份/内容和 OS rows/add/random 次数不变，锁未补造；合法控制仍可恢复。九个私有构造编译反例与默认无宏完整生产编译链接均复跑，原168效果切点及真实 exec 锁继续覆盖。

首次 R2 wrapper 中新“有效有锁 BOUND”控制误把此前切在 Add 前已消耗的随机候选计入固定总数5，出现测试断言失败；原失败保留。测试改为比较恢复前后的确切 +1 random（既有四个 OS item 不重建），未改生产随机/Keychain 行为；最终完整新轮次证据独立保存。
