# B15b iOS candidate OS provider r2：既有 R 的 load-only 恢复

状态：r2 源码冻结待 Root 独立验收；仍是未接生产的 private provider，不是入主全链或真实 Keychain 端上验收。除首次两个方法的 typed proof 收口外，[r1 实现说明](b15b-ios-candidate-key-provider.md)的固定定位、签名配置前提、canonical latch、INTENT→BOUND→FINAL、每次 FINAL mint 门禁与 OS 锁边界不变。

r1 header `2446980a0b75c4f5915d66c94b3b8a8201b60f58c2b8bf738b569ce351c8c89e` 的 22 项测试不覆盖“R 已 durable、尚未 BOUND、key 丢失”的 provider 内置拒绝；当时该约束依赖受信 caller/orchestrator 在 callback 前置检查。独立 peer 已复现缺少这项检查时 `ensureFirstKey` 可 Random+Add，新 TAG 与旧 R 不符，之后 BOUND 仍拒绝，不能外推为旧授权绕过。r2 将“不能重建/改签既有 R”直接收进 provider，保留 r1 证据，不改写旧通过范围。

改动前已归档 r1 header/test/doc/manifest/22 日志：`artifacts/p1-batch15b-ios-candidate-key-provider-r1-source.tgz`，SHA256 `ea1538eb72afb9ec581bc763605323f85b88caea94bf03259c2dcebc6a9f6673`。原 r1 manifest 与日志也原样保留。

## 新的 mandatory native evidence

`ensureFirstKey` 的 callback 由 void check 改为 `FSCK1FirstBindingCheck(latch)->NSDictionary*`；`firstPossession` 的 callback 改为 `FSCK1FirstPossessionCheck(latch,exactTarget)->NSDictionary*`。仅接受以下 exact native 对象，拒 caller boolean、nil、未知类型、额外字段：

```text
{ kind: "NoBindingRecord" }
或
{ kind: "ExistingBindingRecord",
  bindingCipherHash: lowerHex64,
  possessionTarget: frozen exact14 possession target,
  tag: native NSData32 }
```

这不是新 JS wire 或 P/R 格式。callback 必须在同次 provider 锁内真实认证 P/R AEAD、source/C、原样 R sealed hash 与初绑窗口，只有可信 R absence 才能返回 NoBindingRecord。R 存在却坏/缺证明不可降为 absence。当前没有真实 orchestrator adapter，主机 harness 的私有 proof 文件仍明确只是 synthetic native proof 模型。

`FSCK1FirstEvidence` 在任何 key 操作之前检查 exact shape/hex/完整 target canonical/32B TAG，并深复制 target、hash 与 TAG。ExistingBindingRecord 的 target 仍须准确属于当前安装/app、INTENT plan hash/enrollment tx。

- `ensureFirstKey` 收到 ExistingBindingRecord 时只 load 当前准确 key 并 `FCKP1Matches(Rtarget,key,Rtag)`；key 缺/短/替换或旧 TAG 不符立即 blocked，**零 Random/Add/Update**。NoBindingRecord 才允许原有首次受控 load/create 分支。
- `firstPossession` 收到 ExistingBindingRecord 时还要求 incoming exact target 与 R target 全字段相等，然后 load-only 核旧 TAG；返回深复制的**原旧 TAG**，不产生另一份可覆盖 R 的新 TAG。缺 key/错误 target/TAG 均 blocked。
- evidence 内的 R hash 由真实 native adapter 对原始 sealed R 认证；provider 既不凭 hash 自造授权，也不从 ordinary 文件直接采纳 R。未来 recordBound 的 mandatory adapter 仍需核同一 R hash，不能把 provider proof 类型误当已接全链。

## 实际验证

```sh
FOUNDATION_IOS_CANDIDATE_PROVIDER_TESTS=1 node --test packages/foundation-native-metadata/ios-candidate-key-provider.test.mjs
```

**30/30**：保留原 22 项并增加 8 组实际新 header 反例。新增覆盖已有 R 正常 load-only/原 TAG 返回与后续 BOUND/FINAL；R 存在 key 缺/换/短；坏旧 TAG；boolean/null/unknown/extra proof；坏 R hash、31/33B TAG、不同 target；provider 自己拒绝 incoming 与已认证 R 的不同 target；R 文件缺坏不转 absence；mutable dictionary/string/NSData evidence 深隔离。拒绝路径实际读取 native 计数并要求 Random/Add/Update 全零，且旧 R/TAG/model Keychain bytes 保留。

同命令还执行原 4 个写后 SIGKILL cut、两进程真实 flock、未知写回复重读与不映射 SecItem 的 arm64 iPhoneOS27.0 SDK 对象编译。日志另存 `artifacts/p1-batch15b-ios-candidate-key-provider-r2-30.log`；r2 另立 source manifest。没有修改旧 Session/Boot/Persistence/composite/codec 或纯 canonical helper，没有操作设备/模拟器、host Keychain 或服务。

仍未完成：真实 Keychain 端上证据、最终签名发行配置、P/R/source/C orchestrator、147456B 峰值预留、Boot 前置发现与 Session/producer 接线。生产默认 unsupported/capability 未开放。
