# C05 iOS Files：独立 UIKit App default factory I-N0..N3 实际结果 r1

2026-10-16。仅执行Root批准的I-N0..I-N3，未执行I-G/I-L。源码、构建、签包、安装、进程、native原始JSON、driver与截图均在新私有工程 `/private/tmp/foundation-c05-ios-appuid-n-lnvkcf_x`；Root参考App/Pods/旧纯组件/设备/服务未改。旧Files r1与43文件归档保持原bytes。

## 实际身份与输入

- 新建唯一Simulator：`E4BCBE59-713E-4325-87DF-66765DC6BF16`，`Foundation C05 Inbox N 20261015T211631Z`，实际available iOS26.5、iPhone17Pro。首次boot前已报Root；没有复用18BF/11FFA/FB872/05D8。最终按授权保持booted供独立验收，未erase/卸载/删除任何旧App。
- 新owned BundleID：`org.foundation.synthetic.c05.inboxprobe.r20261015t211631z.n`。独立UIKit/Foundation App，无RN/Host/Session/bridge/网络入口/Keychain调用/AppGroup/extension/provider；source内Scope.appId来自真实NSBundle，再核编译owned allowlist，platform固定ios，installation是独立public synthetic常量，绝不从marker学习expected identity。
- Xcode27/Simulator SDK27，部署15.1，独立 `.xcodeproj` 和DerivedData；完整App链接单arm64 Mach-O。actual runtime UID/euid501、gid20与宿主用户lee/staff相同；这是UIKit App真实Simulator容器+default factory，**不等同物理iPhone的UID/沙箱隔离保证，也不与Android独立UID10141同义**。
- 完整3生产输入逐字节复制并前后匹配Root已合入版：Files.h SHA `96203b1a2e0ff0442d2eda754bb46af76b1fc06983a4d350509335617bedd696`；Files.mm SHA `c6151004d0302843ebeca36833efc0cfcee18680beaa1f98dc07f70ac2a857d5`；pure Codec.h SHA `080eacfaa4227ed36e6f634539a4fdee0e83f0573cb8ed6780545ba6088bae2f`。未定义TestBackend、不调用TestAccess、不注入OS路径/phase/IO/available模型；完整App nm无TestAccess/TestConfig相关定义。

`evidence/sign-r4/source-freeze-before-install.json` 保存真正首次进入N0前的完整source/project配置；四phase后逐项核SHA无漂移，Root3输入亦一致。新增本文是运行后结果说明，不冒充编译时输入。fixture builder只在本测试App的固定private root写public synthetic opaque bytes，`.enc`不代表加密；无key/MAC/floor/WAL/Session或投递授权。

## 签名失败保留与真正运行版本

初始driver错用simctl `--stdout path` 而非 `--stdout=path`，尚未启动App；修正工具语法，原命令/错误留在 `N0-prelaunch-attempt1`。随后r1/r2/r3签包都能codesign strict通过，但SpringBoard未启动：own bundle/executable定向host unified log实际AMFI -424，说明adhoc signature包含restricted entitlements。r1含application-id/team/get-task，r2加own keychain group/DER，r3去team后仍拒。它们没有进入N0/default factory，没有构造fixture；失败原4文件App和签名/launch日志各自保存，不覆盖成成功。

Root追加批准普通无restricted entitlement模拟器ad-hoc方案。**真正运行的是sign-r4**：普通 `codesign --sign -`、own bundle identifier，不传entitlements，无LOCALTEST受限字段/Team/CMS/生产证书。名为LOCALTEST的历史测试plist最终为空dict且签名命令不消费它；不能称发行签名或Keychain/AppGroup能力通过。r4主Mach-O/full4file准确SHA在 `evidence/sign-r4/app-signature-and-files.json`，完整App在其 `signed-app/InboxProbe.app`。Root旧C包只有静态签名证据，未被当作SpringBoard成功对照。

四phase后实际安装App4文件逐项与sign-r4比对完全相同，strict/deep复验通过，副本在 `evidence/installed-app/InboxProbe.app`。没有为通过改任一生产文件或借Root旧App身份。

## 四phase结果（4 phase，不称400 cases）

| phase | 实际PID | 已完成行为 | 证据 |
| --- | --- | --- | --- |
| I-N0 | 22475 | 真Bundle/Home/Support关系；初始ApplicationSupport和private root缺失；default factory inspectAbsent/lease拒且root仍缺失。**之后**test fixture builder显式创建missing Support/private root及marker/lock/active；再actual ReadableActive | N0/native-raw.json，22次assertion invocation含fixture步骤，screen.png |
| I-N1 | 22552 | 完整default lease、marker/read/inventory；active temp→formal精确bytes/inode，syncExact；prepare temp→formal→remove/syncParent；temp/prepare缺失；FD完整扫描 | N1/native-raw.json，16次assertion invocation，screen.png |
| I-N2 | 22678 | 确切terminate前PID后确认其消失；同安装/同container新PID，不运行fixture builder。fresh Active与编译已知bytes比对后syncExact，fresh Prepare absence cleanup | N2/native-raw.json，12次assertion invocation，screen.png |
| I-N3 | 22774 | 5 warmup；200正常lease/read/sync和200 callback固定sentinel异常，finally清理/primary保留；实际leaf max/+1与root4MiB/+1 | N3/native-raw.json，1243次assertion invocation含重复循环/fixture；screen.png |

N1 active temp/formal实际dev相同、ino36306778；prepare temp/formal ino36306779。N2读回相同public expected bytes SHA，安装data container SHA四phase一致。四phase的22+16+12+1243=1293是assertion调用次数，含循环/fixture，不是1293独立用例；本片只报4个phase及400次FD迭代。driver PID消失/launch与native事实分文件保存，没把driver追加字段冒充native。

三张后续截图与N0截图均目视确认实际显示对应phase/PID/defaultFactory YES、synthetic only、Crypto/WAL/Session NO和Report saved YES。截图仅验证测试展示，不证明DataProtection/密码学/故障恢复。

## FD公开API与范围

Simulator27 SDK不提供 `libproc.h/sys/proc_info.h`；本probe没有反射/私有libproc或/proc替代。实际使用公开getrlimit、fcntl(F_GETFD/F_GETPATH)、fstat。实际soft RLIMIT_NOFILE=2560、hard=9223372036854775807；每次完整扫描fd0..2559。没有setrlimit、提权或只扫小范围后报告全通过。

按dev/ino分类当前本fixture root、Home/Library/support父目录、lock、marker/active等known data，而非只看字符串前缀；F_GETPATH只作辅助且不输出无关路径。算法可识别**已知inode**的alias/已删除FD，不代表执行了G类alias/deleted对抗用例；raw明确 `aliasDeletedAdversarialFixtureExecuted=false`。未知inode的deleted fd不能归因为owned；它会体现在总FD/F_GETPATH失败项，不能隐去。扫描不是系统级原子FD snapshot，也不是零syscall证明。

N1/N2退出后owned root/parents/lock/data全0、total5。N3每轮400份完整measurement均owned四类之和0，F_GETPATH失败max0；baseline total6、循环min5/max6、final5、delta-1。保存全部变化与knownIdentityWithoutPath统计，不把UIKit等进程FD变化说成所有资源数量绝对不变。200+200循环用于lease关闭/异常清理重复性，不算400独立authority cases，也没制造真实EINTR/fsync/ENOSPC错误。

## 真实配额边界与最终保留现场

N3先5warmup+200/200完成并测FD，才由test fixture builder明确改synthetic文件建立quota现场。active786432B合法，786433B被生产inspect blocked；再恢复active上限，建立下列六文件：active786432、prepare1572864、activeTemp786432、prepareTemp1048540、marker36、lock0，真实总4194304合法。仅将prepareTemp增1B，当前总4194305被inspect blocked、lease返回Capacity。每slot仍不超单独cap，所有文件保留。未填满磁盘，真实statfs数字在raw；单leaf max/+1端上仅执行ACTIVE；PREPARE和两TEMP的单项+1未在App执行（各自host边界证据另列）。64KiB精确available边界/ENOSPC/EDQUOT未在端上制造，不借host模型声称端上通过。

最终现场**故意停在quota+1 blocked**，不是普通健康盘面，更不是自动WAL恢复。六leaf实际bytes/SHA/full metadata在 `evidence/final-owned-fixture` 与validation内；保留own App/Simulator供Root只读验收，后续不能直接重跑N0或把N3现场当正常active业务数据。只有Root另授清理后，才可准确卸载这个owned bundle/恢复新sim状态。

## 冻结证据与未验收

统一事实/每phase SHA/安装4文件逐字节对比/生产输入/FD统计/最终fixture：`evidence/n0-n3-validation-r1.json`。每phase独立native原始report、driver-command/result、stdout/stderr、screenshot；原容器report与保存raw逐bytes相同。historical签包r1/r2/r3和launch错误与真正sign-r4严格分列，源码和原始对象/链接输入另存，最终逐文件SHA归档。

只增加指定26.5 Simulator真实UIKit App default factory、container/mode/物理IO、准确发布/冷进程fresh观察、FD/配额证据。**未验/未实现**：I-G/I-L、iOS同时双进程Files锁、真机、DataProtection锁屏/其他iOS、掉电/中途kill cut、namespace非合作CAS、bootstrap/key/AEAD/MAC/floor/WAL/claim/consume/执行/交接/ACK/Session/Host/React/业务ready。无生产密钥创建或Keychain操作。

- [x] 独立默认production链完整App构建/安装/真实4phase
- [x] 三生产SHA保持、400循环和FD完整范围明列
- [x] 冷PID/准确bytes/inode/配额边界、四live截图目视
- [x] 失败签包原始证据保留；真正运行sign-r4明确
- [ ] Root独立验收后决定本owned App/新sim清理
- [ ] G/L及认证/WAL/入口等后续能力另批
