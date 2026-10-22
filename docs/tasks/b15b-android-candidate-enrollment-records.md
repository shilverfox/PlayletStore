# Android P/R private records v1

本片实现两个新 native-private 文件和实际 native harness；没有接 Store、Session/Boot、OS provider 的 first-window/BOUND/FINAL proof、自动迁移、React 或业务认证。冻结协议见 [private wire](b15b-candidate-enrollment-private-wire.md)，下一接线见 [持久化计划](b15b-android-candidate-enrollment-persistence-plan.md)。

- `FoundationSessionCandidateEnrollmentCodecV1`：P13/R15 exact body、Android full floors、exact3 outer、purpose/scope/AAD、P↔R关联、Android FINAL hash。原 native 数值先 BigDecimal 精确验证，再 canonical clone；strict UTF8/duplicate decoded key/数值词法/非法 surrogate/trailing 全拒。新 JSON 递归 ASCII 排序、无空白、不 slash escape；原 core/C/WAL 不变。
- `FoundationSessionCandidateEnrollmentSidecarsV1`：固定 P/R 与各一 temp；现存安装 crypto load-only 和 native phase budget 均必填。真实原生实现0700 root/0600 regular owner/nlink=1/no symlink、O_NONBLOCK open/readback inode、native owner finally Os.close。调用者必须持 Boot→Session 原生 OS 锁，不能被 JS 当 generic files 使用。
- 新写入只 seal 一次，whole envelope 容量和 AEAD readback 通过才调用 budget、写 exclusive temp、fsync、exact readback、父目录 sync、rename、目录 sync、原 bytes readback。已存在的 exact body 返回原 cipher，不重签、不覆盖不同 record。完整 temp 在异常/丢回执时一直算 present，`read` 仅认证不擅自 promote；相同 `persist` 才恢复准确 rename。短写/坏 temp/双副本/未知同前缀孤儿一律保留 blocked，没有 finally 删除唯一耐久 R。

## 实际验证

```sh
FOUNDATION_ANDROID_ENROLLMENT_RECORD_TESTS=1 \
FOUNDATION_ANDROID_ENROLLMENT_RECORD_EVIDENCE_DIR=artifacts/p1-batch15b-android-enrollment-records \
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node \
  --test packages/foundation-native-debug/android-candidate-enrollment-records.test.mjs
```

同源 Kotlin native runner **102/102**，另 Android SDK 实际编译新 production 文件及冻结 possession helper。实际 JCA AES-GCM、真实 host 文件/目录 fsync/原子 rename；host NIO 是明确的测试文件 adapter，**没有声称 Android Os adapter 在设备上执行，也没有 KeyStore enrollment 或真实 source/四域证明**。

包含原生高精度 version/floor、完整 exact 字段缺失、未知字段/精确 UUID/hex、非法 UTF8/重复 escaped key/surrogate/trailing、canonical base64、whole raw cap+1、P/R/AAD scope/purpose/tx/bitflip拒绝、初次容量拒绝零写、坏输入零读/零预算、原 cipher 重放、R 完整 temp 的 write/目录sync/rename前后/最终readback抛异常恢复、坏 temp 不变 absent、symlink/hardlink/宽权限/未知temp/双副本拒绝。FINAL 合成向量另用 Node SHA256/canonical 独立复算一致。

当前记录的“maximumSyntheticP”仅是本 fixture 把两个 ID 放到256字节后的准确编码体积（source floor 为 null）；不是声称该数等于所有合法 P 的全局最大值。P/R 正常合法值远低于65536/8192上限；没有加未知 padding 冒充合法 exact cap。真实 Sessionroot 16MiB planner、准确 C staging/promote、retained inner/outer 和原生 key/latch/source proof 属后续接线，当前 NativeBudget seam 不能被当已实现的 planner。

所有 harness 自有 host temp 在 after 中清理并验证不存在；未操作设备、正式 App、服务或安装密钥。报告与 source hash 位于 `artifacts/p1-batch15b-android-enrollment-records/report.json`。

## r2 review 修正

读取增加 O_NONBLOCK，防 lstat→open 间被换 FIFO 后阻塞，再沿既有 fstat regular/dev/ino 拒绝。r1 原源码/报告/清单保存在 `artifacts/p1-batch15b-android-enrollment-records-r1-source`；r2 报告在 `artifacts/p1-batch15b-android-enrollment-records-r2`。该时间窗未在真实 Android 执行，本片只 actual SDK 编译 AndroidFiles、实际 host NIO/JCA 执行102例；不以 host model 冒充 Os 运行。

## r3 formal replay durability

Root 发现 rename 已成功但 parent sync 未知后，下一次 `persist` 只读 formal 会跨过耐久门禁。r3 明确：readonly `read` 保持零 sync；显式 `persist` 对已有 formal 重新准确 file fsync→parent fsync→raw readback 才返回，未知异常继续抛错并保留 R。完整 temp 的同计划恢复也重新过 file/parent 门禁，之后才发布并再次同步 formal/parent。实际 Android descriptor 由 native owner finally close，open 仍 nofollow+nonblock。

r3 actual native **105/105**（r2原102 +3），SDK 编译及 Node FINAL 独立向量通过；另使用两个独立 JVM，第一进程模拟 formal rename 后目录同步异常，第二进程从磁盘重新认证原 R，确实重过 file+parent sync，**0 seal/0 write**、原 cipher hash 不变。此测试是异常与新进程，不是断电或实际 Android fsync 结果证明。报告在 `artifacts/p1-batch15b-android-enrollment-records-r3`，原 r2 四源码、报告/清单保存在 `artifacts/p1-batch15b-android-enrollment-records-r2-source`。
