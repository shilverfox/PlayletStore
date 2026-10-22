# Android P/R records r4：精确 C-temp 共存

r3历史源码、manifest、日志已保存，原验收档案不变。本轮仅在 `Sidecars.AndroidFiles.guardRoot` 的固定私有 sibling 集合加入 `.candidate-key-composite.enc.part`。该槽属于 Stage 既有完整 C 写入窗口；允许目录内存在此名称不代表采纳其内容、不授权 NoBinding、不发布 C。实际 C 的 raw/AEAD/source/tx/candidate 和唯一槽检查仍由 Stage/engine/native admission 执行。任何同前缀变体仍拒绝保留。

实际 Kotlin native harness **107/107**（r3 105+2），SDK 编译通过；新增准确 C-temp sibling 允许只读认证 P、未知变体拒绝并保留。旧正式 R file+parent 重试门禁、两 JVM formal replay 继续通过；独立 Node FINAL 对照不变。报告 `artifacts/p1-batch15b-android-enrollment-records-r4/report.json`。

```sh
FOUNDATION_ANDROID_ENROLLMENT_RECORD_TESTS=1 \
FOUNDATION_ANDROID_ENROLLMENT_RECORD_EVIDENCE_DIR=artifacts/p1-batch15b-android-enrollment-records-r4 \
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node --test \
 packages/foundation-native-debug/android-candidate-enrollment-records.test.mjs
```

JCA AES-GCM 与 host NIO 文件操作是真实执行；Android Os adapter 本片仅 SDK 编译。尚未据此声称真实 Keystore/latch/source proof、完整 native glue、Boot/attach 恢复或业务授权完成。C-temp 与完整认证 P/R 以及 Stage/预算组合证据另列组合 slice。
