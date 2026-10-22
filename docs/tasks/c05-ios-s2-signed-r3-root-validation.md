# iOS S2：真实 Development 签名及 R3 安装验收

2026-10-20。R3 使用独立 AppID `com.foundation.c05.ios.s2probe.r2`，保留 R2 的 `-34018` 现场。源码 40 项中的 22 项生产原生输入未变；签名使用本机既有 Apple Development 身份，未导出私钥或修改 Keychain ACL。

- [x] 单次实际 SDK 构建成功；28 个 object、6 个 thin link、三个双架构 Mach-O 与实际链接输入核验通过。
- [x] 三个 Mach-O 实际签名成功；两个架构共六个 CMS 的密码学签名、实际使用的证书、代码页、XML/DER entitlement 和资源封印经 Root 及独审核验通过。
- [x] Team 为证书实际 OU `926LNM5DUS`；主程序仅有本 App 的三个 entitlement，两个 dylib 没有 App entitlement。开发身份存在不代表真机 profile 或正式发布资格。
- [x] R3 控制器通过独立主机反例测试；实际仅新建、启动、安装一个模拟器实例。14 条命令结束，既有 31 个实例保护检查通过。
- [x] 安装后的六个文件与已核验签名产物逐字节相同。两个 dylib 的权限从 `0755` 变为 `0644`，控制器的精确权限比较因此返回 `UNKNOWN / INSTALLED_SIGNATURE_PROOF_DRIFT`。
- [ ] 本轮应用启动次数为零；未执行真实 Security 预检、首次初始化、冷恢复或缺锁故障验收。
- [x] 安装权限差异已独立复核；14条原始命令、六次旧31清单、六文件字节及权限差异已冻结。
- [ ] R4控制器已通过作者及Root主机26项检查，独立准入与后续运行继续；旧失败回执不升级为通过。
- [ ] BOUND/合法前缀实际运行、S3b、S3c Journal、Store/Ingress/Session 仍待。

本次新实例 `04A58788-D0B6-4C31-8FF2-8C8097B93DE3` 及安装保留。没有在该实例重签、修复、启动或重试；下一轮保护集须包括它。权限差异是本次实际文件观察，不据此推断所有系统版本都会如此处理。

[Root 签名核验](../../artifacts/p1-c05-ios-s2-r3-signature-root-proof-r1/validation.json) · [实际签名独审回执](../../artifacts/p1-c05-ios-s2-r3-runtime-root-r1/actual-signature-independent-validation.json) · [本轮控制器返回](../../artifacts/p1-c05-ios-s2-r3-runtime-root-r1/controller.stdout) · [外层进程收束](../../artifacts/p1-c05-ios-s2-r3-runtime-root-r1/outer-result.json)

[完整冻结回执](../../artifacts/p1-c05-ios-s2-signed-r3-root-freeze-validation.json)包含763份证据及总库存，归档SHA256 `315d16d3f60f566d101c7ec05352273c74d27316ead1d7c400c4099d01d7f659`。SDK、真实签名及安装误拒分别记录，未将后两者当作Keychain运行通过。

## R4 后续运行：安装通过，启动被系统拒绝

R4 控制器的安装后检查只允许两个准确、哈希绑定的 MH_DYLIB 从 `0755` 变为 `0644`，其余字节与权限仍严格相等。Root 与独审均完成26项主机检查，原时限、清理、源签名检查和报告合同没有变化。

- [x] 新实例 `67FF3DCA-7ED8-4037-A238-944987DC0D4C` 单次创建、启动和安装成功，既有32个实例清单六次核对一致。
- [x] 安装后的六文件字节及受限权限检查通过。
- [x] 唯一一次 `simctl launch` 请求实际退出1，控制器保留 `UNKNOWN / COMMAND_RESULT`；未捕获应用 PID 或原生报告，没有执行冷恢复或缺锁阶段。
- [x] 只读系统日志将外层 FBS RequestDenied 继续定位为 AMFI `-413 / No matching profile found`，并明确记录 restricted entitlements 验证失败。
- [ ] 标准 Xcode Simulator 构建与权限处理方式继续核实，尚未新构建或新运行。没有修改 AMFI、借用其他应用的权限组或重试当前实例。

[R4 原始返回](../../artifacts/p1-c05-ios-s2-r4-runtime-root-r1/controller.stdout) · [模拟器只读日志](../../artifacts/p1-c05-ios-s2-r4-launch-readonly-root-r1/log.stdout) · [主机 AMFI 只读日志](../../artifacts/p1-c05-ios-s2-r4-launch-hostlog-root-r1/log.stdout)

真实 CMS 的密码学验证通过，与系统在当前运行环境是否准许执行，是分别验证的条件。R4 不能据签名验证结果声称应用已获运行权限。控制器的 launch 计数为请求次数；系统日志还包含该请求内部的失败 spawn，不将它们当作 Root 额外重试或已成功进入应用。

R4完整冻结见[回执](../../artifacts/p1-c05-ios-s2-signed-r4-root-freeze-validation.json)，476份证据及总库存，归档SHA256 `257f6ae4d84ef3a4b7996456086ee83673d7b3b11dcc6f5d6ecc35d845c91615`。
