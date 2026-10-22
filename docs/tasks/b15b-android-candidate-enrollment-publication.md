# Android 原生私有候选密钥入主与持久化发布

本片新增 `FoundationSessionCandidateEnrollmentPublicationV1`，默认构造真实 Store / AndroidKeyStore provider / Sidecars / Stage / Budget adapter；测试使用相同 production glue、`StoreSession` 与真实抽取的 `FoundationSessionStore`，仅 OS Keystore/KeyInfo/系统调用/保护存储由明确 host 模型提供。未接 React Bridge、Host、Boot 或业务认证入口，未启用能力位；不是完整身份 v3 或生产入主验收。

## 实际入口与约束

调用者必须按 Boot → Session 持有原生锁，provider lock 最后获取。`prepareFirst(value)` 首先完整 codec/capacity 纯预检并生成隔离 snapshot，再 app-fixed discovery；随后只读验证真实 source 的完整语义。仅无 P/OS INTENT 的首次窗口可调用旧正规 loader 正规化，再建立新 C；已有 P 或 C 必须核准确原字节/source/floors/target，不重新 seal/换 tx。准确 C 在 engine active 目录之外 stage，P 绑定其整文件 hash、内层 tx、candidate hash 和旧 source/full floors。

`bindFirst()` 显式持久 P（包括 formal replay 的 file+parent fsync），再 OS INTENT → mandatory native first-window evidence → non-exporting HMAC possession → 准确 R 持久化 → BOUND。完整 R-temp 必须作为 ExistingBindingRecord 处理，不能当无 R 再生成 key。授权 proof 要求 P 正式文件；BOUND 及其后阶段还必须有正式 R，完整 temp 不能替代，非法现场保持拒绝。UNKNOWN 不删记录。已有 BOUND 后旧 key 缺失或同 alias 被替换均拒绝，不重新入主。

`publishOrResume()` 在 provider BOUND scope 内准确 rename C、真实 retained engine/WAL 提交。proof 分派当前合法 prefix/target，不在提交后错误要求 source-before；每次 checkpoint 重核 P/R/C、实际当前 floor/active/inner 关系。退出 scope 后另一次锁获取，以真实 retained C+inner/asset/whole-binding 验证 FINAL，禁止 proof 内发布、provider 锁重入或把 C 意图当 OS 保存实际 tx。FINAL 之后单独 scope 执行精确 GC。

## 永久恢复与目录耐久

FINAL 后无 C/WAL 的新进程只使用永久 P/R 重算 finalBindingHash，验证 protected FINAL，以及实际 stable current、真实 asset、完整单调 floors；不接收历史 expected-C fixture，不新增永久 C 备份/完成文件。初始 commit version 必须匹配 R candidate hash；更晚由 Store 合法 metadata write 产生的 successor 仍可验证。任何 FINAL+staged/temp C 保守 blocked、保留，不自动重开或清理。

新 engine `inspectEnrollmentPosition` 只读核真实 prefix/active/inner/asset 关联，不授 BOUND/FINAL。Store 新 `candidateEnrollment*` adapter 只用既有安装/AES material，不创建或 attach，不绕 full codec/asset/whole-floor 验证。旧普通 commit/recover/ALREADY 默认保持原行为。

私有 FINAL cleanup 改为即使 inner/outer 已缺失也重新 fsync 已验证 parent；因此 unlink 成功而目录同步回执未知后，新进程不会跳过门禁。无 C 冷恢复最后也 checkpoint 并同步两个 parent。只读观察仍零同步。旧 retained 两条断言原文另存 `artifacts/p1-batch15b-android-final-gc-r0-test-source`，新语义精确要求 absent inner=1、inner+outer=2 次 fsync；普通 ALREADY=0 不变。

## 验证与边界

新组合覆盖真实 Store 迁移/credentials+公开状态+历史 rows 保留、native AEAD 与 HMAC、P/R/C/inner 实际文件、provider 授权阶段、最终元数据 successor。16 类故障为实际异常切断后新的 JVM 恢复（P/R temp/formal、INTENT/key/BOUND、C promote、asset/WAL、debug/commit floor、candidate、FINAL、inner/outer 目录未知），不是 SIGKILL、断电或真实设备 Keystore。

坏请求覆盖容量/credential/public 修改在已有坏 inner 时不触发恢复；纯坏容量在 discovery 之前拒绝，语义坏请求允许获取 app-fixed 保护锁但不得改变 Session/key/latch。另有 FINAL 坏 R、普通及准确原 C orphan、BOUND 后 key missing/replacement 等保持盘面拒绝反例。

准确源码 SHA、命令、最终真实统计与原失败日志在本片 artifact manifest。旧验收 artifacts/manifests/docs 均保留，不用新截点覆盖历史。实际 Gradle 全 app Kotlin 编译由 Root 后续独立执行；当前抽取 Store + SDK 编译不代替完整 RN Bridge 编译。Android Os adapters、完整 root/key 恢复和 Boot/attach 首次接线仍须下一片实际验收。

## 本截点实际统计

- 旧相关 **224/224**：builder16 + retained-engine13 + legacy-composite71 + Store66 + retained-inner16 + prepared21 + ordinary21。
- 新 publication **27/27**、0 skip、实际 SDK 编译通过；其中一条 formal 守门 case 内分别执行 P/R × BOUND/FINAL 四种现场。最终有效并集 **251**，不把重跑累加。
- `final-tests.log` 是 formal guard 前同源 224+26=250/250；随后仅新增 Publication 的正式记录门禁及其 test，`formal-guard-27-tests.log` 最终 27/27。旧224编译输入未改变，manifest pin 当前相同 SHA。Root 可按 manifest 直接重新跑 251。
- 最初回归命令两文件名写成未匹配别名，真实仅132（130 pass、2条旧 private FINAL sync=0 断言失败），原日志 `regression-subset-132-old-private-sync-assertions.log` 保留；不将缺失的92项算通过。随后准确文件名完整250套件通过。初始 host/SDK 编译、semantic-lock fixture 失败日志均保留，不覆盖成成功。

本次无设备、App、安装数据、真实系统 key 或服务操作；所有临时 JVM 工作目录在 test after hook 删除，失败也清理。Android 默认 provider、Os adapters 实际编译，host 模型运行不算设备执行。
