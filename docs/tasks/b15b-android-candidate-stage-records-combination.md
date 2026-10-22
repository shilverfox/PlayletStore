# Android C-temp / P-R 最小组合截点

本片不改已接受的 Stage r2、Budget、engine、WAL 或 Store production 源码。依赖 records r4 对唯一 C-temp sibling 的准入。Stage r2 的 manifest/doc 保持历史原文；本片仅新增 native harness 消费真实 P/R、Stage、Budget、engine、possession helper 的组合。

实际 **41/41、0 skip**，包含旧 39 项以及 2 个组合反例：先以 Stage 的已 fsync 完整 C-temp 切点产生真实 C；在同一私有 root 中真实 JCA AES-GCM 写 P/R，P 绑定 C rawhash/source+完整 floors/inner tx/candidate，R 绑定 P rawhash，真实 HMAC 核验 R。实际文件库存预算必须先认证 P/R 才可扣除其空间。随后 Stage 恢复要求同一 C rawhash/inode，P/R rawhash 不变、无 active outer/inner、floor 零提升。篡改认证 R 时，同一步拒绝并保留 C-temp，不生成 staged C。

```sh
FOUNDATION_NATIVE_CANDIDATE_STAGE_TESTS=1 \
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node --test \
 packages/foundation-native-debug/android-candidate-composite-stage.test.mjs
```

实际输出和源码 SHA 在 `artifacts/p1-batch15b-android-candidate-stage-records-combination`。首轮 harness 参数次序编译错误的失败日志保留为 `tests-first-compile.log`，修正后完整 41 项重跑通过。无生产 helper 因该错误修改。

这仍是 native helper + host JCA/NIO 文件组合：OS key/latch、source admission 是明确的测试模型；AndroidFiles 只 SDK 编译，尚无实际 App UID 运行证据。不据此声称 P/R/C/Store/provider 正式胶水、Boot/attach、FINAL 后永久恢复或业务权限已接线。
