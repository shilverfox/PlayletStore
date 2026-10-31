# Storage V3：V2 文件接管约定

状态：Android／iOS 原生 owner、受保护 manifest 和负向旧资源接管均已实现，独立原生系统探针通过；完整真实 Session／SDK 启动链、故障切点及升级矩阵尚未验收。沿用 [V3 集成约定](b15b-session-v3-integration-audit.md)及[有界回执约定](session-lifecycle-v3-operation-retention.md)。这里只接管旧资源，不从未受保护的 V2 JSON 签发身份、业务生产或退役区间证明。

## 输入与锁

- 旧根为 NativeFiles 已有 `foundation/pointers/storage-accounts/<accountHash>.json` 和 `foundation/pointers/storage/<scopeHash>.json`；同目录旧 atomic-write 的 `<scopeHash>.json.<UUID>.tmp` 必须登记或明确拒绝，不能当已提交数据。
- 实际 appId、installation、当前环境／generation、保留 identity 引用来自 native ENROLLMENT scope。源文件的 account/scope/identityTargets、hash、epoch、索引对应关系、大小、类型、UID、链接及目录均严格校验。
- 旧 completed/cleanupReceipts 只是输入信息；不能直接转成新 completed 或提高水位。未知格式、未索引实体、缺失／歧义映射及超预算保持原数据并拒绝接管。
- 在同一个 Storage 全局锁内观察源并发布目标。现有 Generic Files 的实际旧根 IO 已受该锁和 sticky barrier 约束。不要在全局锁内再等旧 account flock：旧 JS 持 account flock 后等待全局锁，会产生逆序死锁。
- preflight 未通过时不创建保护密钥、不修改旧源。若源处在未完成索引／写入之间，不能猜测成功；已有调用结束或真正重启后重新观察。

## 目标 head

- 只有当前 native 环境建立 coverage，E 为当前 native generation；旧环境记录只作为 legacy mapping，不能从历史 generation 造 coverage。
- 旧 AccountState2 的准确 identityTargets.expectedEpoch 关联真实 ScopeEnvelope1.epoch。一个实际文件不能同时归给两个 identity；歧义阻塞。body 的固定 app/environment/account/module 及其哈希路径必须一致。
- 保留有实际资源的旧 target，以及实际 native retainedPins 引用的准确旧 target。无 native 引用且经过实际 inventory 证明为空的旧历史可以移出支持窗口；不能仅因为 JSON 声称 completed 而删掉。
- legacy payload 的 scopes/writes 允许固定旧根路径；live 仍只允许新 native-derived V3 scope/WAL 路径。legacy sourceDigest 绑定实际 account 源字节、准确 target 以及对应文件名／SHA 清单。
- 对 native 已知旧 identity，若全量校验过的 inventory 证明其没有旧资源，可登记带空 inventory 证据的 legacy 空记录。它的占位 epoch 只作负向记录，不是 producer lease；不得用当前实际 epoch 补一个非空且缺失的历史映射。
- 旧 scope 的精确空 tombstone（原清理器产生的 revision0／schema1／空 data／准确摘要／无 backup）可作为物理空证据；任意空对象或 completed 字段不具备这种意义。清理这些无数据文件仍须检查原路径／SHA／UID，不能顺带删未知实体。

## 发布与后续调用

- 完整目标先预检预算，再密封 head、推进保护 floor、读回；之后才发布 Session enrollment。部分发布依已有受保护 WAL 恢复，不重置密钥或旧数据。
- 固定私有 `legacy/manifest.enc` 保存受保护 plan：`{formatVersion:1,appId,installation,revision,enrollment:{environment,startGeneration,coverageId},entries:[{identity,oldEpoch,account:{path,digest}|null,files:[{moduleId,path,digest,kind}],mapping}]}`。kind 为 scope／temp／empty-tombstone；mapping 为 retained／empty-unpinned，选择由首次实际 Scope 引用与物理空检查确定。先密封／读回 manifest，再发布 head；无 head 时恢复原计划和 coverage seed，不重扫覆盖。head 只从 retained entries 重建，empty-unpinned 不生成旧 completed／退役证书。
- 普通 row 已 durable retiring 后才能将已登记文件缺失视为本次清理可继续；仍存在文件按 manifest 原 SHA 校验。先去除 head 的已完成无引用映射，再更新 manifest；不可反序。无引用空 tombstone 的物理 GC 在 head 发布后执行，最后再移除其 manifest entry；可保留小的空 manifest/floor。
- legacy 记录不授予 current producer。SDK 正常启动经 ensure→restore/begin，使用 native pending 的准确旧 identity/ticket 完成物理清理及确认，再激活新身份／新随机 epoch；这保持旧协调器 restore 会清旧 KV 的行为。
- 物理清理只操作该 legacy payload 已登记且重新验证的旧路径，完成 fsync／耐久 completed 后才生成 native confirmation。账户旧索引仅在没有其他实际资源引用时清理，不能删掉另一 epoch 的文件。
- V3 新数据、lease、CAS、WAL 与旧文件根隔离。旧 Generic Files 不能通过省略 host 配置或删除 head 绕过 sticky 密钥／状态检查。
- 迁移后历史查询不虚构 UUID 记录；缺失 UUID 为 unknown。已移出旧 mapping 支持窗口的资源请求可明确 history-pruned，不能把它当成账号／事务曾成功的证明。

## 验收

- [ ] 有数据、准确 identityTargets 的旧账户，走真实 SDK 启动清理后可用新 V3 scope。
- [ ] pending cleanup、256 条历史、空 tombstone、多个环境与真实 native pins 均不丢必要映射。
- [ ] 缺／错／重复 epoch、未索引／未知文件、越权路径、源变化、超预算均不改旧源、不 mint。
- [ ] 受保护 head 发布的崩溃切点可恢复；旧接口被封，旧源清理失败不能提前确认。

## 当前复现边界

- Android 原生系统探针：`python3 packages/foundation-native-storage/tests/android-v3-runtime.py --serial <在线设备> --output <新的输出目录>`。只操作独立 `org.foundation.storage.v3probe.r1`，复用共享 Gradle 缓存，保留应用数据；第一次安装覆盖非空旧资源接管，之后同安装验证新代际及冷启动，不把重复运行冒充首次接管。
- 原生 codec／预算用例：`JAVA_HOME=/path/to/jdk17 FOUNDATION_NATIVE_STORAGE_ANDROID_TESTS=1 tools/with-node24.sh node --test packages/foundation-native-storage/tests/*.test.mjs`。Android 用例执行实际 Kotlin；iOS 用例在具备 Xcode 的 macOS 上编译执行实际实现，其他环境按各用例条件跳过。
- 系统探针的 authority 是编译测试实现；实际 Session provider、桥接、业务 App 保留数据升级与上列验收清单仍需完成，不能用探针通过替代。
