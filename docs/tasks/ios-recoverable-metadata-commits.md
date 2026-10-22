# B15a iOS 可恢复元数据提交原语

状态：源码第一版与本机生产函数/真实文件系统测试完成，待 Root 独立审查和新 B15 完整构建/设备验收。此证据不属于 B14，不代表长期身份压缩、Storage v3 或 C05 inbox 已实现。

- [x] 新增 `FoundationRecoverableMetadataCommit.h`，由原生现有 OS lock 持有者调用，不增加反向锁或 public wire。
- [x] `FoundationSession.mm` 的所有 FSLoad/FSSave，包括普通 Session、Debug registry、Network retirements，均先 reconcile，提交相同已封候选。
- [x] `FoundationImage.mm` 的 FIReadIndex/FIWriteIndex 接入相同原语；有效旧 v2 HMAC 索引验证后可迁移到新的私有 AES-GCM envelope，索引明文 body schema 仍为原 formatVersion2。
- [x] Public SessionFence、credentials、operation receipts、Debug/Image bridge I/O 与当前容量合同保持原样。
- [x] 16/16 独立本机测试通过；实际生产 Session/Image 对象使用 iOS Simulator SDK、React 和 Yoga public headers 编译通过。
- [ ] Root 独立 review 后修正/冻结；完整 B15 A/I binary 与设备 Keychain 切点另行验收。

## 私有协议与切点

与 Android owner 对齐 WAL1 exact 结构：

```
{formatVersion:1,transactionId,domain,appId,installation,
 beforeCipherHash:null|hex,candidateHash,candidateCipher:base64,
 floors:[{name,before:null|{version,digest},after:{version,digest}}]}
```

固定文件 `metadata-prepare.enc` 的 envelope 为 `{formatVersion:1,transactionId,cipher}`；完整 prepare 经原 `FSSessionCrypto` AES-GCM 加密，AAD 绑定 purpose/appId/installation/domain/transactionId。candidateHash 是将要发布的**原始 active 字节** SHA-256；恢复不重新加密候选、不猜等价明文。Session active 仍为原 AES-GCM Keychain 字节。Image candidate 是持有 AES-GCM cipher 的私有 formatVersion3 envelope，其内部仍按完整 v2 index schema 验证。

Session 固定 floor 顺序为 `session-protected` → `session-file-anchor`。前者是新 Keychain `commit-v3` 记录 `{formatVersion:1,version,digest,transactionId}`，每次普通/元数据提交 version 必须严格+1。后者保留原 HMAC FSAnchor 的 public revision/installation/digest/phase，revision 只允许原值或+1（首次为1），digest 必须对应 candidate，先 pending 后原 Keychain candidate 发布再 committed。公有 revision 没有因本原语额外增加。原 Debug/Network 数据仍完全进入同一 Session 密文与 protected anchor，不另造无限 per-identity floor。

Image 固定顺序 `image-protected` → `image-legacy-floor`。protected anchor 同样绑定 exact candidate/transaction；保留原 Keychain `{version,key}` floor 并要求 version 严格+1，journal digest 精确绑定原始 floor canonical bytes。新 Image cipher/journal key 由既有 Session installation.secret 以独立 purpose/app/install 派生，AAD 区分 active index 与 WAL，不经 JS。

顺序为 candidate/schema/容量 preflight → WAL fsync+rename+directory fsync/重新读取核验 → 固定顺序推进 floors 并逐项重读 → 精确 candidate 发布 → anchor/marker finalize → actual active/all floors 再验证 → 删本 WAL、fsync、清受控旧临时文件。每域仅固定一份 WAL；未知 competing prepare 拒绝。protected floor携带当前 transactionId，不能将另一次提交的合法锚借壳使用。

恢复仅允许当前 floors 是 after 前缀 + before 后缀（相同项跳过）；active 只能匹配 beforeHash 或 candidateHash。active 已是 candidate 但 floors 未全部 after 时拒绝。合法 WAL 即使仍全 before 也统一前向完成同一候选。缺 journal、坏密文、缺候选、错安装域、第三份 cipher、同 version 换 digest、跳版本/非前缀 floor 保持 blocked，保留原证据，不删安全 floor、不 reset。

仅将 NSSearchPathForDirectoriesInDomains 返回的可信 OS App Support base 通过 realpath 规范化，以支持 /var→/private/var 等系统别名；之后才追加 foundation-session/image 受控域名，不对任何已追加 managed path 整体 resolve。规范化后的 managed root 及全部父链继续拒绝 symlink；受控 `metadata-tmp-<native UUID>` 仅允许本 uid、regular、单链接、私有权限、有界大小，stable 验证成功后才清理。已存在但不可信的临时文件/未知 prepare 不会被按时间猜测挑选。首次 bootstrap 若 key/marker 已生成、但 WAL/原 state 均缺，后续仍 blocked；本版不声称任何断电状态都自动可恢复。

Session active 上限 1MiB；Image 新私有 envelope 上限 512KiB、原 index plaintext 250000 bytes。WAL 真实外层序列化上限 2MiB，双 base64/AES-GCM 后大小在推进任何 floor 前检查。最大 1MiB AES-GCM candidate 的实际 WAL 测试通过；超出 active 上限被提前拒绝。

## 可执行证据及限度

```sh
FOUNDATION_IOS_METADATA_TESTS=1 node --test packages/foundation-native-metadata/ios-commit.test.mjs
```

测试从当前生产源码提取未改写的持久化函数，调用真实 `FSLoad/FSSave/FIReadIndex/FIWriteIndex` 与生产 helper；唯一 OS 边界适配是把 SecItemCopyMatching/Add/Update 映射到隔离私有文件，App Support 映射到随机临时目录。原 Swift `FoundationSessionCrypto.swift` 编译动态库，实际使用 CryptoKit AES-GCM。未触碰用户 Keychain、设备、服务、fixtures 或 Root Host。

16项包含：正常 metadata/public 写入及保持 public revision；Session/Image 各 prepare/floor/publish/finalize/verify SIGKILL；candidate hash 精确恢复与重复 load；真实 kill 留下 tempfile 后稳定清理；bootstrap 断点 failclosed；旧合法 WAL/旧 cipher 重放、缺 WAL/候选、坏 digest、第三份 cipher、错安装域、非前缀 floor/提前 publish；1MiB candidate 的真实双 base64 容量和 oversize 零推进；symlink/competing journal；两个真实进程对生产 Session flock 竞争且两笔写都保留；有效旧 v2 Session/Image 盘面迁移；两个真实 iOS SDK 对象编译。

这些证明生产持久化策略、真实 FS/进程锁、实际 AES-GCM 和可编译性。Keychain adapter 不能替代物理 iOS Keychain 中断证据；完整新 runtime/build、保留数据安装和 Host 长循环仍由 Root 后续完成。长期 compaction、v3 enrollment/watermark/native Storage lease、C05 delivery inbox 均保留下一波待开发，不因本原语测试通过打勾。

## 修订 2：可信 OS 容器 base 与受控路径分离

Root 独立审查指出第1版全父链拒绝 symlink 会误伤物理 iOS 返回的 /var 路径，旧测试将 tmp realpath 后未覆盖这一事实。现新增 `FMCCanonicalContainerBase(osBase)`，只接受可信系统路径源，必要时先创建 OS base，再 realpath 该 base；FSRoot/FIRoot 在其返回后才追加固定受控域名。FMCConfig/目录检查从未对 managed root 做 realpath。Image guard 也在捕获异常的区域内取得该路径。

新增两个生产入口测试（含多个子场景）：OS base 本身及其祖先为合法 symlink 别名时，从 fresh Session/Image 初始化到 metadata 写入均成功；同时在相同 OS alias 下，Session root、Image root、Image 读取 Session secret 的 managed parent 若为 symlink，均拒绝且不改变目标字节。16/16测试及两份真实 iOS SDK对象重编译通过。该本机路径用例不冒充物理 iOS 验收。

## 修订 3：FIFO 等特殊输入不阻塞原生 gate

Root review 指出 O_RDONLY 在 fstat 前打开 FIFO 会等待写端，原 regular-file 检查尚未执行就可能挂住持锁读取。现 FMCRead、FSRead 先以 O_NONBLOCK|O_NOFOLLOW 打开，再保持原 fstat S_ISREG 检查；Session/Image lock 同样使用 O_NONBLOCK，Image index.lock 新增打开后 fstat regular 检查。没有去掉 Session 原有 lock 检查。

新增真实 mkfifo 子进程用例，分别替换 Session WAL/anchor/installation.secret/active adapter/lock，以及 Image WAL/anchor/index/lock。每个独立进程必须在1500ms超时前返回 blocked，不能被超时杀死；FIFO 的 inode/mode/type 保持，所有其余外部普通文件 SHA-256 map 完全不变。16/16测试通过，包含 Session/Image iOS SDK重编译。active adapter 一项只证明生产通用读取器在本机私有FS Keychain适配上的行为，不宣称真实 Keychain 存在 FIFO 文件。
