# Android schema3 typed attach：原生私有提交与实例 caller

接续 Root 已接受的 Gate r4（完整292、whole Gradle/本地CI归档保持不变）。本片按 [批准计划](b15b-android-schema3-typed-attach-plan.md) 接真正 native typed witness、Store/WAL、Gate分派和实际 `FoundationSessionModule.attach`。默认 compile-time flag 仍 false；成功只持久新 Boot fence，React仍固定 `E_SESSION_UNAVAILABLE`，不设置 v2 attachedBoot、不返回业务 snapshot、不授 Host/四域 capability。

## 实际接线与证据来源

新 `FoundationSessionAttachV3.kt` 包含严格 private witness codec、真实文件/预算、FINAL-only proof/action、恢复与单实例 NativeAttempt。Store新增 existing-only raw payload/完整floors/真实物理asset binding/AEAD/WAL适配，既有 enrollment stable validator 未放宽。Gate识别 accurate attach witness 时优先 typed read-only检查；FINAL已GC/C不存在时用 typed stable检查。未FINAL或仍有初始 outer 的现场继续既有 enrollment链，不让无outer ordinary WAL冒充其lineage。

实际 bridge实例只有一个 NativeAttempt；原 input/BootCurrent→Session锁之后调用它。scope错在恢复写前拒；旧v2 owner路径和默认 disabled 不变。旧业务 read/write/Network/Debug入口依然被enrolled gate挡住。没有 UI/HostContext/CI/服务/fixture变化。

`FoundationRecoverableCommit` 仅新增 explicit native-only无写preflight/只读position与可选beforeAtomicWrite hook；旧默认 hook为空，ordinary/default/ALREADY算法不改。typed wrapper在调用旧parser之前用真实安装密钥严格解密实际inner，精确匹配完整plan/tx/candidate。preflight使用原JSONObject+AEAD实际长度和原 journalLimit，不借新witness 2MiB放宽旧limit。

## witness与授权顺序

purpose `session-schema3-attach-v1`，formal `session-attach-prepare.enc`，唯一同tx `.foundation-session-attach-<lowerUUID>.part`。exact 3-field envelope和10-field body沿批准计划，AAD绑定实际app/installation/session/tx；newpurpose canonical ASCII keys排序/noSlash/严格UTF8+数字，与原ordinary JSONObject编码分开。

native builder从实际stable source构造一次candidate。typed delta仅 `state.fence.bootId/realmId/revision+1`；generation/installation/environment不变，只有原pending.kind=refresh归null。transition pending/旧owner/cleanupPrevious/ACK、credentials、expiry、两套receipts、candidate pins、coverage/closedThrough、heads/ref全保留。projection只移除state.fence并仅归零refresh-kind pending；原transition绝不能隐藏。target不得新建refresh pending。已验证retiredThrough=-1必须保留，fence/floor仍严格unsigned。

在真实 Boot→Session→provider 顺序中每次 proof重读正式P/R、OS FINAL、实际HMAC possession与真实asset/sourceFloors。当前protected commit version不得低于初始FINAL；相等时精确原candidate。witness的source若就是初始version，也必须精确原digest；tx不得复用入主session tx。Android floor alias只有version/digest，绝不声称存tx；准确tx由AEAD witness+实际inner证明。GC后新bridge不能从磁盘冒领realm，只有原native slot按准确完成事实重放。

完整witness write/fsync→root fsync→rename→root fsync/readback先于ordinary inner/任何floor。合法active-before prefix可补同body/tx/candidate inner（seal nonce不要求相同）；active-candidate/allafter缺inner仅准确stable收尾，不复活WAL。unknown/坏/多temp/foreigninner/第三cipher保留拒绝，不调用旧ordinary garbage扫目录。inner GC→root fsync→witness GC→root fsync；absent重试仍显式sync已验证parent。只读Boot不recover、不GC、不创建身份。

NativeAttempt只有 reserved→planned→completed：realm一次固定，首次witness syscall前保存准确raw/targetFence/tx/candidate/full target floors；未知回复不重新seal/换candidate。completed清raw但保留scope/准确完成事实，fresh验证后零额外revision。错env/boot、他人target/thirdactive恢复前拒。旧pending target Boot先准确完成，再真实当前新Boot最多一笔；同Boot无slot的新bridge拒绝。错误/取消没有给JS新增任意清理权限。

## 实际物理预算与OS边界

完整witness≤2MiB、metadata≤16KiB、rawcandidate≤1MiB/fullcodec各分区不变，root总cap16MiB。原ordinary journal实际 `maxCandidate*4/3+65536` clear及sealed+64上限保持。private Role库存先认证再扣除；所有未知stale bytes计费，不按固定名字减账或删除腾容量。

B为实际库存扣准确P/R、witness、inner、active角色后的其余bytes；P/R reserve147456B，W=准确witness、J=准确普通inner实际编码长度、A=source、T=target。新建最坏阶段 `B+147456+W+J+A+T`，active已替换只计T。原生atomic journal/active创建前再次provider checkpoint+真实inventory计费，保留已存在stale temp开销；不会漏原state.enc+新candidate临时文件。exact/+1测试使用同一已编码计划和真实文件padding，未往wire添加未知padding。

AndroidFiles持有准确Sessionroot dev/ino/uid/gid/fullmode，操作前后复核；原生default调用已有noFollow/regular/owner/nlink/0600 reader/writer，门禁仍复用r4 Context-only OSbase 0700/0771规则。Root先前真实AppUID运行shared OSbase helper已通过，但该证据只证明该helper；本片没有运行完整普通AppUID typed recovery/AndroidKeyStore。

## 验证矩阵与范围

新独立 `android-schema3-attach.test.mjs` 复用实际Gate harness编译生产helper、Store/Boot/原attach方法及真实WAL/codec/P/R/引擎。只有native OS/KeyStore/KeyInfo transport为明确host模型；JCA/真实FS/fsync/FileChannel及SIGKILL子进程是真实执行。新test导入harness只复用工具，不重复注册旧21项；SDK编译用原生产factory，不使用host adapter替换。完整React bridge/Gradle由Root冻结后独立执行。

新47项：6类public/secret/pending（含最大slash/backslash tokens）、实例新Boot、14个same-slot未知结果切点、7个实际子进程SIGKILL+新JVM恢复、12个AEAD正确但非法witness、满库存、16MiB exact/+1无写planner、同一native slot计划先+1拒再exact全流程提交、错env/boot恢复前拒、8线程双实例、shortwrite。最终合并新47+旧Gate21=68，原268及provider/config3另列（合计339）；准确结果见本片manifest/日志，不把前轮重跑累加。

旧Gate21四类原“恢复不bump”预期按已批准语义更新：入主本身保留source；随后本次真实Boot typed attach准确+1，新进程再+1；generation/其它public/secret/pins/heads/no-business-ready约束均保留。旧Gate r4日志和Root归档不改。原268及provider/config在同新source分别重跑，准确计数/命令写manifest。

保留首轮失败：缺host Os.remove声明、投影canonical错误拒合法-1、测试Kotlin局部function排版错误、旧Gate预期revision9而实际正确10。它们与随后新增严格拒target refresh/初始source digest/tx reuse的反例分开，不把测试fixture/编译问题称实际授权漏洞。

```sh
FOUNDATION_NATIVE_SCHEMA3_ATTACH_TESTS=1 FOUNDATION_NATIVE_CANDIDATE_GATE_TESTS=1 \
node --test --test-concurrency=1 \
 packages/foundation-native-debug/android-schema3-attach.test.mjs \
 packages/foundation-native-debug/android-candidate-enrollment-gate.test.mjs
```

仍待：Root独立复跑/wholeGradle，正式签名启用与防降级发行闭环、真实设备完整typed入主/恢复、schema3 lifecycle业务reducer及四域实际producer/ACK。没有token/私密link进入公共日志，全部测试材料synthetic。未碰正式App/设备/keys/services/旧fixture。
