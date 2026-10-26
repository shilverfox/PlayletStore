# 发布前验收续项

2026-10-26。承接 [RC3 测试交付](testing-report.md)，保留原 1209 项回归、41 个归档与三端模拟器报告，不重写历史证据。长期包源、远端 CI 和线上发布继续暂缓。

## 已完成的检查

- [x] 实际读取移动双端和 Harmony 的生产配置导出，两者仍为 `undefined`；没有填入模拟业务地址、认证 provider 或 runtimeId，没有发起业务网络请求。[检查记录](../../artifacts/foundation-v2/release-readiness-20261026/root/production-inputs.json)。
- [x] Android 无在线设备；iOS 有配对但未连接的真机条目，无当前可操作真机。发现 1 个有效开发签名身份、0 个发布签名身份，两个常用目录未发现 provisioning profile；Android 的 4 个生产签名输入均未配置。[移动双端记录](../../artifacts/foundation-v2/release-readiness-20261026/mobile/readiness.json)。开发证书不作正式签名验收。
- [x] Harmony 无在线目标；已有 SDK 和专用 API23 镜像可用，主工程 `signingConfigs=[]`，未配置正式签名。13 个历史 HAP 存在且与原 SHA 一致，但旧 Boot／Security 包和当前 Session 探针不能当成 RC3 历史生产迁移证据。[Harmony 记录](../../artifacts/foundation-v2/release-readiness-20261026/harmony/verification.json)。
- [x] 更新升级指南中过时的“18 包”、CLI `.1` 和能力版本，完整基座示例改为 CLI `.9` 的 `--base foundation`；移除该 profile 不提供的 `test:contract` 命令。实际安装冻结 CLI 并生成文档中的 Foundation 示例通过。[命令验证](../../artifacts/foundation-v2/release-readiness-20261026/root/upgrade-guide-generation.json)。
- [x] 第一轮消费者文档明确区分历史 31 包截点与当前 41 包交付，防止接入方把历史待办或旧版本号当作当前状态。

## 已补齐的认证状态冷启动

- [x] Android／iOS 均通过真实 RN／Hermes 与系统密钥存储完成 authenticated 跨进程恢复，最终正常退出为匿名态。

| 平台          | 登录／冷启 PID | 保留的认证 generation | 冷启前后 revision | 原生凭据比较                           | 实际证据                                                                                                                            |
| ------------- | -------------- | --------------------- | ----------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Android API34 | 2325／2470     | 5／5                  | 21／22            | 两次 matched=true，未向 JS 返回 bearer | [运行报告](../../artifacts/foundation-v2/release-readiness-20261026/mobile-auth-restoration/android-runtime-r2/runtime-report.json) |
| iOS 26.5      | 18527／18622   | 5／5                  | 18／19            | 两次 matched=true，未向 JS 返回 bearer | [运行报告](../../artifacts/foundation-v2/release-readiness-20261026/mobile-auth-restoration/ios-runtime-r1/runtime-report.json)     |

两端安装身份与前一轮相同，账号保留、Boot／realm 轮换。受限测试桥在真实 Session HTTP 授权围栏内比对固定合成凭据，只返回匹配布尔值；没有发起外部请求、修改 TLS 策略、使用真实业务认证或正式签名。iOS 沿用 LOCALTEST 组；Harmony 已有 authenticated 冷启证据，本轮不重复。

结果汇总：[本轮验收](../../artifacts/foundation-v2/release-readiness-20261026/verification.json)、[双端认证恢复与清理](../../artifacts/foundation-v2/release-readiness-20261026/mobile-auth-restoration/verification.json)。唯一临时消费工程及临时构建目录已清理，专用模拟器、Metro 和事件服务已关闭，原应用数据、密钥与共享缓存保留。

Android 首轮普通包查询为空，补验在安装前停止并留存失败。随后根据系统保留的包、UID、CE inode 与签名记录，核对已封存旧测试 APK 的证书，使用正常同签名 `install-r` 恢复代码，再安装新受限桥。UID 10141、CE inode 131180、首次安装时间均保持，旧 installation 也保持；没有卸载、清数据或重置密钥。该证据是同一测试 App 的保留数据恢复，不扩展为历史生产包迁移或模拟器异常根因已查明。

iOS 首轮准备因旧缓存目录已删除而失败，尚未构建或运行；修正为显式可用官方二进制缓存后，正常安装 Pods 和构建成功。两端失败尝试与最终成功报告分别保留。

新增逻辑只在测试宿主、探针和验收工具内，公开 SDK 源码与 RC3 的 41 个归档保持原样。原 1209 项回归不重复累计，本次新增的是两个平台各登录／冷启两阶段的系统证据。

[发布源后核](../../artifacts/foundation-v2/release-readiness-20261026/root/source-postcheck.json)确认 644 个发布成员与冻结归档相同、SDK 总包 SHA 未变、公开契约检查通过。继续使用原 RC3 SDK，无须因测试工具或接入文档修正升级 SDK 版本。

## 需要接入方提供的输入

| 验收项       | 所需输入                                                               | 执行边界                                                                                            |
| ------------ | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 真机         | 已连接并授权的 Android／iOS／Harmony 测试设备、指定测试应用身份        | 先确认目标安装和数据归属，不能操作个人或既有业务 App 数据                                           |
| 正式签名     | 平台签名身份、profile、团队／应用标识及受控凭证路径                    | 不导出私钥，不把密码写入文档或日志，不以开发／本地测试签名冒充                                      |
| 历史生产迁移 | 指定旧安装包及 SHA、目标新版、原签名连续性、数据准备方式和允许回退范围 | 现有 Boot／Security 历史测试包不等于当前 RC3 的历史生产包；保持原应用、密钥和数据，失败时停止并留证 |
| 业务认证     | 批准的 HTTPS 地址、原生环境、validate／refresh 实现及专用测试账号配置  | 由接入方管理秘密；合成凭据恢复不等于真实登录、刷新或服务端注销验收                                  |
| 完整生产 OTA | 实际构建生成的 runtimeId、发布签名与模块组合、健康及回退策略           | 既有 module-acceptance 身份不能签发新的 Production 身份；保持现有拒绝门禁                           |

这些缺口不会通过清空数据、开启内部模式、接受任意证书、虚构 runtimeId 或改写旧签名来绕过。已经支持且通过的基座能力按原报告交付，生产条件按实际提供的资源逐项验收。
