# 第七批：Android/iOS 发布组合消费

2026-10-13。本批验收对象为内部模拟器宿主与本地自部署 release-api，不是正式环境或完整 C24/C25/C27 验收。

## 实现

`ReleaseHost.tsx` 接入共享 `ReleaseRuntime`、`NativeComboStorage` 和 `createNativeReleaseInstaller`。同一组合的 A/B 制品逐文件取得短期 grant，通过原生流式下载、签名和完整库存校验后才原子提交一个 candidate；detached 安装不写旧模块激活指针。冷启动在执行任何 remote 前持久 launch ticket，先绑定全部本地 Re.Pack 描述，再加载组件。两个真实模块的 identity 与 mount 回调全部通过后，才整体切 current 并向服务端发送健康回执。

状态文件按 app/environment/channel 的 canonical JSON 摘要隔离。真实原生 OS 锁内校验存量、比较 revision、原子写入；竞争者只允许一个成功。状态 canonical UTF-8 文本以平台密钥计算 HMAC-SHA256，密钥不通过 JS API 返回。Android 为 AndroidKeyStore HMAC key，iOS 为独立 Keychain service 的随机 32-byte secret，鸿蒙为 HUKS HMAC key。iOS 的 Keychain secret 在原生计算时可读，不宣称 Secure Enclave 硬件不可导出密钥。域包含协议版本、真实应用标识和 scope。

Android/iOS 新增 `FoundationSecurity.claimReleaseRealm`：每个 native module 实例只允许一次领取随机 realm ID；宿主还拒绝已经执行 remote 的 JS 全局。验收宿主主动第二次领取并确认被拒绝。单个 realm 不切换已执行代码，版本/组合切换仍要求完整 RN reload 或冷启动。这里没有实现 JS 恶意模块沙箱。

持久状态只保存独立 release 签名、完整模块签名与本地组合指针；不存 resolve 外层、下载 URL、Authorization 或下载期限。离线重新验独立签名及每个本地文件，不能获知服务端即时撤销。HMAC 防文件改写，不单独提供操作系统备份回放的单调防回滚能力。

## 本地复现

先固定 Node 24、构建 modules、生成 manifest 和 installation fixtures。运行 `npm run release:diagnostic` 将真实双平台 A+B 制品流式上传、完成、发布并推广到 development/internal。该脚本的 simulator gate 仅供隔离验收，不是设备门禁证明。

脚本写出只含公钥与策略的 `releaseFixture.json` 后构建宿主；私有 release signing key 仅在进程内。9501 是显式开启的回环测试 provision 端点，返回该测试服务创建的一小时 client 凭证；宿主必须同时具备编译的 internal-host 能力才调用它。凭证仅在本次宿主内存，不能把这个端点部署为生产凭证系统。生产仍待独立的 compiled 配置与正式 credential provider。

内部 Android 显式传 `-PfoundationInternalHost=true`；iOS 用 `npm run ios:simulator:build` 的测试 entitlement/ad-hoc 身份。默认 native internal-host 为 false。Android reverse 9100/9200/9300/9500/9501；iOS 模拟器直接回环。

脚本支持对它自己的 PID 发送 SIGUSR2 关闭9500/9501监听、保留内存密钥；SIGUSR1重新监听。关闭后 curl 两个端口均应 exit7，再终止两端进程并冷启动。这是本地故障注入，不修改生产服务。进程需要 keepAlive timer；主验收发现仅关闭监听会退出进程，已修正并复验。

## 已验收与边界

- [x] 双端内部 Release 构建通过；Android API34 arm64、iOS26.5 模拟器实际运行。
- [x] 同一不可变发布组合、签名决策、授权 query 下载、完整安装、A/B 本地执行及 mount 后整体健康确认。服务端聚合实际收到 android/ios、generation1、healthy；健康统计是客户端自报，不替代独立门禁。
- [x] 真实双端 current 指针与 launching 清空可读；原生 HMAC payload 篡改及 scope 混用拒绝。
- [x] 关闭发布/provision 服务后双端新进程仍显示 `healthy · modules:2 · offline · report:pending`。离线报告未 ACK，当前仅状态提示，没有可靠健康回执持久重试队列。
- [x] iOS页面证明 `restored:true · CAS:single-winner`，原生状态跨新进程 revision 递增；Android首次显示同样 CAS 结果，重启后持久探针 revision 递增（探针代码必须先验证旧 tag 才会提交）。
- [ ] 三端正式生产配置/凭证 provider、鸿蒙正式 consumer、灰度停止/回滚的设备闭环。
- [ ] 真机、多进程崩溃注入、原生 JS 前启动账本、健康超时与原生失败统计/恢复入口、可靠健康回执队列。
- [ ] 相机识别、iOS系统“在Boilerplate中打开”确认后的交互调试；模拟器确认弹窗仍存在，未冒充通过。

证据见 [第七批开发看板](../development-progress.md#第七批分工与验收)。共享状态机/适配器测试见 [release-runtime](release-runtime.md)。
