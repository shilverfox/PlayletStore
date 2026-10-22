# B15b iOS P/R sidecars 与 no-write C builder 窄片

本片仅实现 native-private 格式与持久化准备，不接生产 Session/Boot，不创建 candidate OS key，不授 credential/Host 权限。沿 [冻结私有格式](b15b-candidate-enrollment-private-wire.md) 和 [整体实施计划](b15b-ios-candidate-enrollment-persistence-plan.md)，retaining inner/outer、provider 锁内 publication、OS FINAL 与准确 GC 尚未实现；不能将本片称为首次入主完成。

## 源码与 API

- `FoundationSessionCandidateKeyEnrollmentV1.h`：真实 CryptoKit 安装 key load-only AEAD、P exact13/R exact15、strict canonical raw envelope、source anchor HMAC、P/C/R 准确关联、私有 formal/temp、staged C、whole-root 峰值计费。
- `FoundationSessionPersistenceV3.h`：把原 controlledMigration 构建段提取为同一 private builder；新增 `prepareControlledMigrationExact(template) -> NSData*`，只返回一次 seal 的原 C envelope，不调用 route/recover，不写 source/floor/engine outer。不修改旧默认 controlledMigration/metadata writer 的能力与约束。
- `ios-candidate-key-enrollment.test.mjs`：真实上述 header、原 Session/Image FS 函数、full v2/v3 codec、原 composite/prepared helper 与 Swift CryptoKit；SecItem 明确为 host 文件模型。每轮同时编译 arm64 iPhoneOS SDK 对象，没有执行正式设备或真实端上 Keychain。

`FSCE1Sidecars` 由已有 Sessionroot 与 material 构造，所有操作要求外层已持 Boot→Session OS 锁。`stageComposite`、`writeIntentExact`、`writeBindingExact` 使用已封装的准确字节；P/R seal API 只负责格式，不能替代 OS possession/native full authorization。测试 R TAG 用公开 synthetic key 调用真实 possession helper，仅证明格式与映射，不是 OS key 入主证据。

`validateInitialComposite` 真实核当前 stable schema2 source、精确 source cipher/full floor、旧负向 keys、候选 full schema3 与保守 partial migration 形状。pending/refresh/null registry、public/credentials/receipts/旧资源变动均拒绝。空旧 hash 集仍使用认证空 asset，受信 legacy null protected floor沿旧规则保留；不据缺少安装材料重建。

## 文件与错误语义

P/R whole envelope 分别≤65536/8192B，独立 purpose/AAD 绑定 app/install/enrollment tx，body tx 必须一致。递归 ASCII sorted/noSlash JSON；raw 需要 strict UTF8/noBOM/decoded duplicate 拒绝和完整 canonical byte roundtrip，原 native number 在 clone 前检查。合法固定字段组合达不到 cap 时不添加 padding；测试 raw cap+1 拒绝。

C/P/R formal 分别为 `candidate-key-composite.enc`、`candidate-key-intent.enc`、`candidate-key-binding.enc`。temp 为 `.foundation-candidate-enrollment-{c|p|r}-<lowerUUID>.part`，每类最多一个；不与旧 metadata/FNC temp 混用。root/parent/regular/owner/permissions/nlink/NOFOLLOW/NONBLOCK 检查沿实际 FS 路径执行。

完整写入后：file fsync→关闭→temp 父目录 fsync→rename→目录 fsync→原 bytes 读回。完整 R 即使 fsync 返回未知也保留；完整耐久 C/P 在 rename/目录错误后保留。未知调用仍抛错，不把 readback 等价为成功。`bindingBytes` 将唯一合法 R temp 视为存在并认证，绝不当 NoBindingRecord。`recoverExactTemp` 必须给原准确 expected bytes，并重新核 source/C/P/R、重新 fsync、再准确 rename；不按时间、文件名或 JSON 等价猜测候选。R AEAD 成功并不证明 OS possession，后续 native orchestrator 必须校验真实 TAG。

本片保守地对 formal+temp 双现场、多个 temp 或 foreign bytes 阻断；没有自动清除安全 floor/key/marker/temp。

## 峰值计费

whole Sessionroot 实际文件 bytes 起算；只有已认证为本事务准确 C/P/R、asset、inner WAL、source/target anchor 与固定 marker 的角色才能去重。坏/foreign role 先拒绝。每种准确 temp只扣一次；其它文件与旧普通 temp始终计入。

设 B 为其余实际文件、C/A 为本次 raw envelope/asset 实际长度、W=原普通 WAL 2MiB cap：

```text
stage   = B + 2*C + 147456 + 4096
publish = B + C + 2*A + 2*W + 147456 + 4096
required = max(stage,publish) <= 16MiB
```

147456B 预留完整 P/R formal+各一份 temp；对应阶段已有准确文件不重复计费。4096B 不是名称豁免：先证明本次 source/pending/committed anchor 的 formal+temp 两个配对与 marker formal+temp 的实际编码总和≤4096B，才扣除实际已存在项。

iOS active/candidate raw cipher在 Keychain 系统 DB，不在 Sessionroot 计费；本片不宣称控制系统 DB 物理占用。没有增加 C/asset/Session/WAL 的原上限。现阶段 planner 仅服务本片 source-before staging；后续 retaining publication 仍须沿准确角色验证接线，不可直接套旧 FNCPeak 双计 staged C。

## 可复跑验收

```sh
FOUNDATION_IOS_CANDIDATE_ENROLLMENT_TESTS=1 node --test packages/foundation-native-metadata/ios-candidate-key-enrollment.test.mjs
FOUNDATION_IOS_SESSION_V3_PERSISTENCE_TESTS=1 node --test packages/foundation-native-metadata/ios-session-v3-persistence.test.mjs
```

新套件覆盖真实 source anonymous/authenticated/empty/12000 keys+最大转义 token、no-write source/floor不变、P/R原 bytes、原 tx 大小写、null protected floor、nativeDecimal/boolean/unknown字段、AAD跨域、outer与AEAD内部重复键/rounded数值、bad new request不恢复现有合法 WAL。12个独立子进程 SIGKILL覆盖 C/P/R temp fsync、temp目录fsync、rename、最终目录fsync；普通 R fsync错误/rename前错误/rename后未知/目录未知保留原R且准确恢复。whole-root 16MiB exact/+1、角色认证、partial write/ENOSPC、weak permission/symlink/FIFO/load-only缺 key 均有反例。旧 FSP3 15项单独回归；不把这些 host测试称作完整端到端或真实 Keychain 设备验收。

冻结 hash、命令、测试结果与依赖快照见 `artifacts/p1-batch15b-ios-candidate-enrollment-pr-source.json`。旧 FSP3/FMC/FNC/provider 的修改前归档单列，既有历史证据不重写。
