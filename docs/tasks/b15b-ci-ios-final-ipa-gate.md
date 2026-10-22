# B15b 自部署 CI：iOS 最终 IPA 候选配置门禁

这次交付将已存在的 r2 签名配置检查接到实际自部署 CI 消费链，消除只看外部 verifySigning 退出码、native.json 声明或另一个 appPath 的缺口。没有启用任何原生能力，也没有对正式 App、密钥、设备或发布服务进行操作。

## 实现与约束

- `packages/tooling/ci-ios-artifact.mjs`：只读捕获唯一 binary IPA，以完整压缩包 SHA-256 绑定最终 App；受限 classic ZIP 解包、精确路径/类型/CRC/大小检查、实际解压 bytes 限制、0700 临时目录和 finally 清理。
- `packages/tooling/ci-foundation.mjs`：build:ios 实际派生 `native.iosCandidateSigning`；archive 签入它；已有 build/archive 回执、gate/upload/promote 重新运行同样检查并与原归档记录比较。upload/promote 每个异步 HTTP 请求前后重读核对完整 IPA bytes，发现变化后不再进行后续请求或写成功回执。
- `ci/self-hosted.example.json`：外部受信站点显式声明候选能力历史状态。旧字段缺省允许真正 disabled 的旧包；实际 enabled 缺 pin、坏形状、compiled policy 不匹配、历史 group 轮换及已启用后的禁用降级都拒绝。没有自动学习 pin，也没有新增 CLI skip。
- 原 `verifySigning` 仍须实际承担正式发行证书/profile/渠道校验；本门禁复用冻结 r2 的 codesign/逐架构签名、MachO、Info 与 entitlements 检查，不能声称其已验证完整 Apple 证书信任链或完成真机测试。Simulator 在 enabled 和 disabled 两条路径都不能作为 release。

IPA 最小支持范围：单一 `Payload/<name>.app`，不接受额外根目录（含 SwiftSupport）、ZIP64、加密、多卷、symlink/特殊文件、非 NFC/控制字符/逃逸/重复或大小写冲突路径。最大 archive 512 MiB、单文件 128 MiB、解压总量 1 GiB、20,000 entries。超范围明确失败，需在正式导出适配器层采用支持的输出；不会静默换用宽松解包器。runner 必须隔离，构建/导出完成后冻结整个 run 目录，不允许并发写入归档；字节重检不是主机文件系统事务或恶意 root 对手防护。

## 测试与证据边界

执行命令（Node 24，macOS/Xcode）：

```sh
FOUNDATION_CI_IOS_SIGNING_TESTS=1 FOUNDATION_IOS_CANDIDATE_SIGNING_TESTS=1 node --test \
  packages/tooling/ci-foundation.test.mjs \
  packages/tooling/ci-ios-artifact.test.mjs \
  packages/tooling/ci-ios-artifact-actual.test.mjs \
  packages/tooling/ios-candidate-key-signing-gate.test.mjs \
  packages/tooling/ios-candidate-key-signing-actual.test.mjs
```

三种证据分开计数：

1. 纯 ZIP/策略测试验证真实字节解析、预算、坏路径/类型/CRC/局部头、false/缺省旧策略、坏 flag、缺 pin、历史降级与 group 轮换。device facts 是明确的模型，不是已签真实 Device App。
2. 新实际签名测试使用 Xcode 编译 arm64 Simulator 可执行文件、嵌入 DER/XML、codesign ad hoc、打包为 IPA，再通过实际生产读取路径检查。包含 disabled/missing 不能成为 release、enabled 不能靠 false native 声明隐藏、字符串 flag、伪称 Device 的 Simulator MachO、签后 Info 篡改与另一个 passing appPath。所有真实 fixture 用例是拒绝结果，不产生 release/device 通过。
3. 原 CI 19 项协议覆盖保留，新增各阶段 IPA 替换拒绝和 HTTP await 后替换中止。mock HTTP 测试通过独立 `executeReleaseTransport` 验证上传/maps/gate 注册、推广顺序及 CAS 409；该 helper 只负责已验证输入之后的传输编排，不是 CLI 跳过入口。`run()` 仍在传输前强制签名归档、三端设备证明及实际 IPA 检查，原未含 IPA 的 fixture 会被拒绝。

原始 r2 签名 gate 的 source/tests 均未修改。第一次组合执行曾因 stage=gate 的测试 fixture 缺少 archive.json 而失败，随后补齐前置 fixture；没有放宽生产检查。最终冻结 manifest、精确测试日志与验证报告随本任务 artifacts 提供。

Root 复核补充了 disabled/缺省 enabled 的同语义约束：三项 compiled locator/hash 必须全缺，存在 null、畸形或旧值也拒绝，防止 CI 放行但原生启动 gate 拒绝。修复后完整复跑：**65/65 pass、0 fail、0 skip**，其中 CI 协议/阶段换包 26、ZIP/策略 19、新实际签名 IPA 拒绝 9（父测试加 8 子测试，其中 stale 字段覆盖 6 份真实签名 IPA）、原 r2 gate 11。新实际签名用例中的临时 App/IPA 均在执行后清理；保留测试源码、工具执行日志、摘要清单和边界报告供 Root 复跑。

## Checklist

- [x] 实际最终 IPA 读取、SHA 绑定、实际 codesign/MachO/Info/entitlements 消费。
- [x] 受信历史 pin、旧 disabled 路径、坏配置拒绝、启用后禁止降级。
- [x] build/archive/gate/upload/promote 重用及请求间换包拒绝。
- [x] 保留既有 HTTP 顺序/maps/模块身份/CAS 协议覆盖；新增实际签名 synthetic IPA 拒绝测试。
- [ ] 正式 Apple 证书/profile 信任链适配器与真实 iphoneos 导出执行。
- [ ] 实际部署自建 CI，并使用独立签名的真实设备证据完成发行。

最后两项仍属于 C33/C36；本交付不将它们标记完成。
