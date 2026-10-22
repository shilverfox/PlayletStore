# B13 NativeComboStorage 健康事务兼容修复

## 故障与修复

首次 B13 Android 真实 A+B 运行已由原生接受 healthy，原生 `healthCommit` 为 pending；共享账本仍停在 generation 5 launching，current 为 generation 4。`NativeComboStorage` 的严格字段白名单缺少 `healthCommit`，因此 runtime 写 current + health marker 时抛出 `Invalid combo storage structure`。这不是签名或历史 runtime 校验失败。

`packages/foundation-release-runtime/src/native-storage.ts` 允许可选 healthCommit，并使用正式 `validateHealthCommit` 验证 exact proof。非空 marker 必须匹配当前 scope、current 对应 release 与 record generation，同时不得有 launching 或 policyCancellation。未知字段继续拒绝。legacy 缺字段和显式 null 均兼容，读取不补字段、不重写历史原始文件。

冻结 SDK SHA256：`f869853f36592c1e029da4336402e5849c25d188947e681eece5aa0209e23f1a`。

## 红绿证据

`packages/tooling/replay-release-health-storage.mjs` 读取 `artifacts/p1-batch13-health-initial-failure/android-{boot,combo}.raw.json`，用真实 release/artifact 公钥核验目标组合，然后在独立临时目录以明确的主机测试 HMAC 重封状态，调用生产 NativeComboStorage 与实际文件/OS flock 桥执行同一健康 CAS。不会修改原始设备证据，不导出或声称独立验证设备私钥/HMAC。

- 修复前：`artifacts/p1-batch13-health-storage-replay-red.json`，committed=false，错误为 Invalid combo storage structure。
- 修复后：`artifacts/p1-batch13-health-storage-replay-green.json`，committed=true、sharedMarkerPersisted=true，generation 保持 5。
- 原始 combo SHA256 前后保持 `d7f1285e3240365fd913f2a0681622508aa510439c13e0a5c8c35cae00c82a97`。

## 回归验收

`native-storage.test.ts` 通过生产 NativeComboStorage + NodeModuleStorage 的 fsync/rename + Python flock 桥，使用实际 ECDSA 签名 release/artifact 和实际安装目录 inventory 校验。健康 producer 是显式 FS journal fixture，不能计作设备 Boot/Keychain 运行证据。

- [x] 完整 A+B 正常健康事务从旧 generation 4 升至 5；最终 current/previous、无 candidate/launching/marker、原生保留 exact acknowledged proof。
- [x] native-first、shared-marker、native-ack 三个持久化切点由新 storage/runtime 实例冷恢复，generation 不降、不误失败。
- [x] 保留的原生旧 ACK 不能清除下一次 launch ticket。
- [x] 重新签有测试 HMAC 的错误 scope/release/generation/current、launch 冲突、合法取消证明冲突、无效 kind/status/boot、超安全整数、proof/state 未知字段在 CAS 和 read 均拒绝；拒绝的 CAS 不改原字节、不漏锁。
- [x] legacy 缺 healthCommit 字段读取后原始字节不变；显式 null 能正常 CAS。
- [x] 原有 CAS 竞争、写失败、坏 JSON/seal、scope 隔离、native read/release 错误回归保留。
- [x] NativeComboStorage 11 项 + runtime 21 项合计 32/32 通过，日志 `artifacts/p1-batch13-health-native-storage-tests.log`。
- [ ] Root 新双端 binary 验证真实 pending 健康事实的跨 binary 恢复，并发布新 generation 组合。

本任务没有操作设备、正式诊断服务或当前 fixtures，没有修改 Runtime、ReleaseHost 或原生 Boot 源码。最后一项由 Root 统一运行验收。
