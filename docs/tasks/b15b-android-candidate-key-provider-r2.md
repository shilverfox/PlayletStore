# B15b Android candidate key provider r2

状态：修正 r1 的两项具体问题，原生模型/SDK/隔离 ART fd 验证完成，待 Root 独立复验。旧 r1 源码、测试、文档、manifest 和原/Root 两份日志逐字节保存在 `artifacts/p1-batch15b-android-candidate-key-provider-r1-source/`，原 r1 artifacts 不覆盖。r1 不能被追溯改称通过这两项验证。

## 两项修复

`ExistingBindingRecord` 必须先在原始 native JSONObject 上调用冻结 possession canonical 验证，随后才 stringify/clone，并核新 canonical 与原 message 字节相等。hash 先严格 64lowerhex、tag 先准确 32B，再保留 target/tag 副本。原 BigDecimal `1.000000000000000000001` 不能先被 JSON 重解析舍入为 1 再接受。既有 R 仍只核 exact target +原 TAG；不创建 key、不改签。这是尚未接真实 R 的 strict evidence gap 修复，不冒充 P/R/source 认证已经实现。

Android 的 public `FileOutputStream(FileDescriptor)` 以 non-owning 语义包装传入 fd；其 stream/channel close 不负责关闭 `Os.open` 的 fd。r1 的 `streamOwned=true` 判断错误，常规路径和 stream 内异常都会漏 fd。r2 由 native `Os.open` caller 在 `finally` 中始终 `Os.close(fd)`，stream/锁先释放；未采用 hidden owning 构造器。此处不能套用主机 JDK 的同名构造器所有权语义。

相关实现仍只有新 `FoundationSessionCandidateKeyProviderV1.kt`，不改 Store/composite/旧纯 helper/codec/policy。固定 alias、add-only marker、native proof 阶段、FINAL-only credential 和应用范围均沿原批准合同。

## 同源验证

- 原 55 项 native JVM KeyStore/KeyInfo 模型用例保留；原 31B R TAG 用例按更严格构造期拒绝验证。
- 新增 8 项：两个版本字段各两个高精度反例、坏 R hash、33B R TAG、准确原生 decimal 1.0000 正例、原 target/tag 外部修改不影响 evidence 的隔离正例。合计 **63 项**。
- 同一测试还跑两个独立 JVM 对同一真实 OS FileLock 的竞争，只产生一条相同 INTENT。
- 实际新 Kotlin 源码与冻结纯 helper 执行 Android SDK 编译。测试 **2/2、0 skip**。
- 格式与 Node syntax 通过；冻结输入哈希前后不变，主机测试自身临时目录精确清理。

命令：

```sh
FOUNDATION_ANDROID_CANDIDATE_KEY_PROVIDER_TESTS=1 \
  /Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node \
  --test packages/foundation-native-debug/android-candidate-key-provider.test.mjs
```

## 真正 Android 流/fd 所有权对照

Root 明确授权后，仅在已知 `emulator-5556` API34 上以外部 `app_process`、shell UID2000 运行。独立 ContextWrapper 将 noBackup 定到新 UUID 的 0700 私有临时目录；通过本程序自己的 private class reflection 调用真实生产 AndroidLock，未替换其源码，未调用平台 hidden API。backend 为明确 empty/throwing native 模型，系统 key/proof 操作数为 0。

两个版本各先 warmup 成功/异常 20 次，然后成功 200 次、锁内异常 200 次。分别记录 `/proc/self/fd` 总数和 readlink 精确指向自有 `provider.lock` 的 fd：

| 版本                                | 200 成功 owned fd 增量 | 200 异常 owned fd 增量 | 总 fd 增量 |
| ----------------------------------- | ---------------------: | ---------------------: | ---------: |
| 原 r1，归档 source 原样编译         |                   +200 |                   +200 |       +400 |
| r2，当前 production source 原样编译 |                      0 |                      0 |          0 |

r2 最终 owned lock fd 数为 0。r1 control 进程退出后其 fd 由 OS 释放；唯一测试目录已精确删除，前后 dex/input/source SHA 核同。SDK→classes→dex 的源码与二进制 SHA、两个版本 stdout/stderr 与 run/build 工具在 `artifacts/p1-batch15b-android-key-provider-fd-art/`；没有安装 APK、读改正式 App/data、访问系统密钥或操作服务。

这只证明该 API34/UID2000 实际 AndroidLock 与 public FOS(fd) 行为和本修复；不外推 API24、普通 App UID、硬件 Keystore、KeyInfo 端上行为、P/R/C/source 授权或整个 provider 入主成功。生产 `NativeProofValidator`、Boot early discovery、Store 暂存/发布和 Session/Host 集成仍待开发。

源码冻结清单：`packages/foundation-native-debug/test-cases/android-candidate-key-provider-source-r2.json`。R2 日志和模型结果：`artifacts/p1-batch15b-android-candidate-key-provider-r2/`。后续 P/R 接线计划单列；不得为修复重开旧 producer/能力开关。
