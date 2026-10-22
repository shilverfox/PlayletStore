# C05 Android S3b：统一发现、protected head 与既有只读 loader

状态：独立实现 candidate，提交 Root 审核后才能合入；本 agent 未改 Root 或任何设备。设计批准为 `artifacts/p1-c05-s3b-root-design-approval-r1/approval.json`。源码作者范围固定 19 项（5 新生产 TU、4 旧生产 TU 最小接线与必要测试/文档），before/after 与证据以 candidate 的 author-before / author-allowlist / validation / archive-member-manifest 为准。

## 已实现的能力及边界

- [x] 唯一 `FoundationDeepLinkInboxNamespaceV1` grammar，S2a、S2b、head provider、seed、writer、普通 loader 共同使用；所有 role 留在原 app-fixed `foundation.c05.inbox.v1.<appHash>`，没有旧 S2 忽略的新域。
- [x] S2 初始化进入创建私有 sibling/lock 前做完整 OS 观察；锁内重新读。head 材料存在则 S2 initializer 拒绝，不能拿 empty 恢复覆盖已推进状态。空观察不授权初始化。
- [x] `HeadProviderV1` 实际 AndroidKeyStore load-only，完整 metadata、固定 head-purpose 实际 HMAC、新 handle 前后检查；普通 API 不返回 alias/key/KeyInfo/MAC 或 encoded bytes。
- [x] `HeadBootstrapV1` 唯一 genesis writer，已有 bootstrap→Inbox 双锁、实际 binding HMAC/AES/BOUND/COMPLETE、准确初始盘面真实 fsync/readback/parent sync；head-intent→genesis head→head-ready。ready 后零 head 永不 reseed。
- [x] `HeadWriterV1` 只从真实 private held Files lease 的 formal FDIP 推进/GC；不接 caller tuple、raw bytes、alias、自制 lease、durable 布尔或验证 predicate。下一 head 实际创建/metadata/use/readback；candidate active 耐久且 exact WAL 保留后才删精确旧 head；最多 2 heads。
- [x] `ExistingLoaderV1` ordinary load-only，必须完整 ready、单 head、无 prepare/temp、实际 marker/active/root/lock、S1/codec 与 version/raw hash 匹配；只读观察不进行初始化、GC、文件修复或 WAL 恢复。
- [x] `BootstrapFiles.lockedExisting` 只打开已存在的协调目录/lock，不 mkdir/补 lock；保留现 registry 即时 Busy、bootstrap→Inbox 合作锁和 finally 关闭/移除顺序。
- [ ] production ordinary Journal 的 prepare/active 文件发布及恢复是 S3c；本片仅有测试 fixture 制作真实 WAL。
- [ ] S4 Store、真实 native 来源/ingress、claim/Session/唯一 Host/ready 接线仍待开发。
- [ ] Android ART/真实 AndroidKeyStore、iOS/Harmony 对等实现本片未执行或交付。

公开 Android SDK 没有本片所需通用硬件单调 counter 或跨文件事务；本实现的 head 保证以 AndroidKeyStore 状态可信且不随普通应用文件回滚为条件。securityLevel 不充当 counter。默认 backend 为真实 AndroidKeyStore，model 只能由明确 internal testing factory 提供；主机 SecretKeySpec/JCA 不写成 OS key/ART/硬件防回滚。

## 精确 grammar 与配额

令 B 为 88B 原 base、I/T 为 36B 小写 UUID、H 为 64B 小写 SHA256、V 为无前导零十进制安全整数 1..9007199254740991：

| role | 后缀 | 数量/长度上界 |
| --- | --- | --- |
| 原 intent/aes/auth/bound/complete | 沿 S2 五角色格式和 descriptorHash | 各 1，原格式不变 |
| head-intent | `.head-intent.I.genesisActiveH` | 1 / 202B |
| head-ready | `.head-ready.genesisActiveH` | 1 / 164B |
| head | `.head.I.V.activeFrameH.T` | 2 / 每个249B |

本域最多 9 项、alias 总 ASCII 上界1641B；stable 实际8项。全 UID KeyStore最多遍历4096；第4097项、枚举错误、未知同prefix项、重复/多scope、wrong metadata、非相邻或同版本不同head均拒绝。非本域只计数、不保留或加载；SDK内部 Enumeration 的物化行为不是本实现可保证的内存分页上界。

新 fresh 完整平台预算收紧为 `U+5base+2anchors+2heads<=4096`，即 unrelated U≤4087；原 bootstrap U4091 可初始化合同已明确改为 U4087，U4088 在首个私有创建/INTENT前拒绝。旧日志保留，不称277项合同全都原样不变。既有4096/4097完整发现边界仍保持；其他业务后来占额导致 advance N+1不足时拒绝，不删除无关key。

统一状态：原五role合法前缀；COMPLETE无扩展=UNSEEDED；COMPLETE+head-intent无head=SEED_INTENT；加准确v1/tx=I/genesisdigest head无ready=SEED_HEAD；加matching ready+单head=READY_SINGLE；ready+相邻两个head=READY_PAIR。ready零head、没有intent的ready、未COMPLETE的任何扩展、seed期出现v>1均不是可修复前缀。

AUTH 仍仅 bootstrap-possession。仅新增 head-role key 执行 `foundation-deeplink-inbox-head-possession-v1`+NUL+U32(roleLen)+role+U32(aliasLen)+内部精确alias 的固定 HMAC。任意创建/删除都在真实合作锁内；默认 OS mutation backend 还检查本 app、准确role、相邻版本/seed前缀、仅最低前驱可删除，不能删除最高head/永久anchor/五base角色。禁止 key encoded、导入替换和任意 MAC 服务。

## API 与授权来源

- `HeadProvider.forNativeContext(Context).observeExisting()`：只看真实 package app 下 OS material；Observation 私有构造、opaque，不是current。
- `HeadBootstrap.forNativeContext(Context).seedInitialOrResume()`：专用初始 seed；不调用旧 initializer，已有 ready 且准确初始盘面时可幂等观察，advanced/丢失盘面拒绝。
- `ExistingLoader.forNativeContext(Context).loadExisting()`：Files existing lease 内完整验证后，返回封闭 `ExistingCurrentObservation`，canonical/JSONObject 均 defensive copy；仅表示锁内读取时current，离锁后不是永不过期声明，不授业务能力。
- `HeadWriter.forNativeContext(Context).withExistingWritable { context }`：Context 的 private factory 自己取得真实 Files lease，不接受外部 lease；callback同步、thread-bound、返回后失效。`advancePrepared()` 和 `collectPredecessor()` 都无caller参数，从真实formal FDIP导出准确元组。

head mutate前后不仅检查head列表，还校验全namespace精确增/删 delta、计数及保留head-role真实HMAC连续性；AES通过真实S1/FDIP再次认证。未知创建/删除立即 `E_INBOX_HEAD_UNKNOWN`；下次按实际完整OS+FS状态重读，不重新seal、猜修、改tx、删证据或生成第三head。

旧 Files 会把 callback 非Files异常包装为 Files.Blocked。本片没有修改 Files：Writer/Loader 在实际持锁 callback 内保存私有 Result，在真实 lease最后checkpoint/FD关闭成功后再向外抛原 opaque `Unknown/Capacity/RecoveryRequired`。如果关闭/最终checkpoint本身出错，仍 fail-closed。不能通过简化测试把未知提交误报为未发生。

当前 WriterContext 的真实 lease 仍 private，**没有生产固定文件发布接口**。未来 S3c 要在同一 Context/lease 内补齐固定 prepare/active 发布与恢复接口并单独交验；禁止通过回调再取 lease、打开同 lock 的第二个 FD。当前 withExistingWritable 不能直接当作生产 Journal。

## 文件顺序与恢复界线

S3c未来顺序：准确existing current→所有预算→seal candidate一次→seal FDIP→durable formal prepare→S3b advance/readback head→durable publish exact candidate→S3b GC predecessor/readback→最后删prepare+parent sync。S3b只执行其中head步骤。

| OS head / active / formal FDIP | 本片行为 |
| --- | --- |
| before单head / before / exact before→after | advance创建exact after；此后protected commit点已越过 |
| before+after / before / exact | 不再create，等待S3c准确roll forward |
| before+after / after / exact | active实际sync后可GC最低before，WAL保留 |
| after单head / after / exact | GC幂等，S3c后续清WAL；ordinary仍需recovery |
| after单head / restored before / exact | 不降head、不recreate，S3c可准确roll forward |
| before单head / after / exact | 异常顺序，blocked保留 |
| 单current / matching active / 无WAL且无temp | ordinary只读current观察 |
| pair缺WAL、ready缺head、partial/未知temp、缺root/marker/lock | blocked保留，不从文件猜赢家 |
| prepare-only RO | 不升级、不借writer补active |

writer下一步完整candidate temp预检走现 Files真实inventory/free space，必须在新head前通过；existing精确temp仅在已经after head且与candidate一致时有资格保留，未知temp不复用。普通loader遇WAL/temp或pair返回 `E_INBOX_RECOVERY_REQUIRED`，不会执行writer。

## 精确容量与主机验证

旧六leaf及物理caps未改：active/temp786432、prepare/temp1572864、root4194304、available≥incoming+65536。codec最大active524326、FDIP1049114。合法新prepare temp峰1573476；合法candidate temp峰2097802；四合法最大data leaf总和3146916（已含marker36），低于root余1047388；四物理cap同时满4718628大于root，故动态全inventory检查不可省略。

本片已实际完成独立Node reference512个role子集期望、18畸形suffix、HMAC/AES真实JCA、真实POSIX/NIO fsync/rename/删除和多JVM FileChannel。默认backend真实源码完整20TU SDK36编译，不混hostJSON/model。

当前head native回归803唯一项、seed198/advance10/GC14个每一步前后cut；OS create/delete及未知结果由明确KeyStore模型注入，真实host文件效果不模拟。fixture从一次实际S2初始化后的synthetic镜像复制，所有seed各自执行真实durableInitial检查；独立完整旧S2回归另跑，不能把复制fixture当真实OS provisioning。

真实最大另一个JVM使用256B app：v1 empty→v2合法524288B→v3合法524288B；双FDIB524326B、真实FDIP1049114B，持实际lease创建candidate temp后测得inventory2097802B，再发布/GC/ordinary load成功。1049115B real-ledger+1 FDIP准确Capacity拒绝，盘面/namespace保留；没有造padding当合法max。新回归5/5；最终旧回归、S3a回归、portable/discovery及每次command失败/通过日志见validation。

旧回归需单列：S1 444、S2a237、S2b277中的1项full-platform reserve合同调整（原276不变+1调整）、Files127沿此前已批准126原合同+1立即Busy并发语义；新Namespace使旧keyprovider实际SDK输入5TU、bootstrap14TU，S3a16TU，本片20TU。wrapper计数相应更新，不把旧十三/十五的硬编码伪报为当前实际数量。S3a两个codec和golden/reference字节保持Root批准值。

已保留历史失败：首轮测试JS模板插值、旧只读fixture的write=error、SDK结果固定15计数、max+1 callback异常被Files包装的真实反例；历史通过不替代最终字节证据。

## 后续设备、三端与剩余工作

Android ART下一探针需新独立工程/固定suffix/APK和20生产TU SHA先交Root审批；Root指定设备后才install。17现有包与所有设备本片未动。建议分离normal（seed→2次更新→GC→cold ordinary read）、缺head/非法metadata/真实MAC不可用/WAL-pair不匹配等独立fresh后保留包、双进程锁。检查实际KeyInfo和最长249B alias接受性；force-stop只在方法边界验证，不把模型unknown-cut称成真实KeyStore故障。硬件securityLevel如实报，旧hardlink ART nlink guard未通过仍保留，不能改SELinux/root来绕过。每个包最终数据和raw report保留Root验收。

iOS尚缺Inbox专用S2 bootstrap/namespace/key provider与S3a FDIP，不能复用Session service。后续native bundle app-fixed Keychain service、entitlement固定accessGroup、synchronizable=false、WhenUnlockedThisDeviceOnly、独立seed/head/ordinaryloader。Keychain Update无通用CAS或跨File事务；必须合作锁、before校验、exact prepared驱动、fresh readback/unknown恢复。ThisDeviceOnly防迁移不等于防同设备备份整体回滚；对称key数据TU内可用不等于Android非导出SecretKey，不能宣传Secure Enclave通用AES。补齐S2/S3a后才能做iOS head/Journal/Store和真实SDK/Keychain验证。

鸿蒙HUKS官方文档指定alias上界128B且旧NDK删除指南64B，Android249B格式不能直接搬；须按目标SDK核实所有操作共同上界。普通三方app的完整bounded历史发现/受保护locator公开API尚未证实；不能把Preferences/普通KV/加密文件当head或把指定alias查询称完整发现。独立H-S2/H-S3a/H-S3b/H-S3c/H-S4与HUKS实际运行仍待开发。本片未触碰鸿蒙下载/构建进程。

平台依据与设计来源：已批准 `s3b-protected-head-and-existing-loader-design.md` 中的官方Android Keystore/KeyInfo/KeyStore、Apple SecItem/accessibility、Huawei HUKS文档及差异；技术推论和保证边界单独列明，不以Android成绩替代三端交付。
