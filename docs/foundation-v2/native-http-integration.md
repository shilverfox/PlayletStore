# 原生 HTTP 库接入

R27 接入坐标以归档 [BOM](BOM.md) 为准；当前公开 API／可信初始化见[@foundation/native-http README](../../packages/foundation-native-http/README.md)。历史构建与运行段落只保留其原版本和资格，不自动作为 R27 全平台通过。

```sh
npm install --save-exact @foundation/native-http@0.1.0-next.5 @foundation/native-storage@0.1.0-next.3 @foundation/native-network@0.1.0-next.6
```

新薄壳优先按[快速开始](quick-start.md)使用 `--base foundation` 与同一冻结 SDK；已有工程按当前包 README 接线，原生变化需重建 App。npm 与 HAR 版本分别读取 BOM，不将其强行统一。

<details>
<summary>历史迁出与验收记录（旧接口示例，不用于当前接入）</summary>

2026-10-25。`@foundation/native-http@0.1.0-next.0` 将现有网络实现迁出宿主；
它只有原生入口，桥名仍是 `FoundationNetwork`。它与公开的 `@foundation/network`
请求编排 SDK、尚未公开包化的 `@foundation/native-network` JS facade 是不同交付层。
不得因安装原生库就认定完整网络 SDK 已版本化交付。

## 能力与边界

| 行为                           | Android／iOS                                                                                     | Harmony                                |
| ------------------------------ | ------------------------------------------------------------------------------------------------ | -------------------------------------- |
| request／download／upload      | 保留 v1、进度、取消和原文件安全语义                                                              | 保留 v1；上传使用独立 curl NAPI        |
| requestFenced                  | v2；派发与结果发布均重新进入可信原生 Session gate                                                | 不提供原生 Session fenced v2，明确拒绝 |
| download／upload Session fence | 尚无 v2；不能继承 requestFenced 的保证                                                           | 尚无 v2                                |
| 身份退休                       | 原生服务先持久化，捕获并取消原任务对象，验证回调范围后发放 receipt                               | 不冒充移动端退休／持久身份协议         |
| v1 Authorization               | 保留既有 caller headers                                                                          | 保留既有 caller headers                |
| v1 收到 v2 标记                | request／download／upload 拒绝 `nativeSession`、`identity`、`fence`、`authentication`，包括 null | 同样拒绝，避免静默降级                 |
| 默认传输                       | HTTPS；内部策略由可信原生配置注入                                                                | HTTPS；生产编译配置优先禁止 HTTP       |

移动双端默认没有 Session provider；v2 capabilities／请求／退休返回
`E_SESSION_UNAVAILABLE`，不回退为 v1。库不生成 Session 身份，不复制宿主 Boot／Session
状态机，也不把原生凭证交给 JS。现有宿主 adapter 仍调用原有 gate；其生产者实现与
Git 基线逐字节对照，持久化格式与锁顺序保留。

## 移动端安装与配置

从组织自部署包源安装，或在本地使用对应 tarball。命令不会自动部署服务或发布版本：

```sh
npm install --save-exact @foundation/native-http@0.1.0-next.0 @foundation/native-storage@0.1.0-next.1
```

Android 使用标准 RN autolink 注册 HTTP，Storage 无 ReactPackage，需在 settings 中显式
接入 `:foundation-native-storage`。可信 Session 配置只替换一次自动创建的 HTTP package，
避免重复注册桥。完整代码、工具链与接口见包内 [ANDROID.md](../../packages/foundation-native-http/ANDROID.md)。

Storage `.1` 将 no-replace 文件提交 JNI 从宿主 `appmodules` 移至自己的
`foundation_storage`，固定 JNI namespace 为 `org.foundation.storage`；应用 ID 不进入符号。
Files 与 HTTP 引用同一个实现，没有 copy/link/overwrite fallback。这次原生变化要求重新构建
安装包；Image 原生包升至 `.1` 精确依赖该 Storage 版本，其自身实现未变。

iOS 从实际已安装目录引入 `FoundationNativeHttp` Pod，首次 RN 获取配置之前调用
`FoundationNetworkConfigureHost`。该 Pod 只依赖 React-Core；npm 对 Storage 的依赖服务于
Android，iOS 不增加虚假 Storage 链接。详见 [IOS.md](../../packages/foundation-native-http/IOS.md)。

provider 必须在调用线程、同步且恰好一次地执行 callback，并在 callback 执行期间持有宿主
原有 Boot → Session 锁。库校验调用范围、线程、次数及 callback 正常完成，拒绝迟到、重复、
跨线程、未执行和吞掉 callback 异常等误用；这些检查无法证明原生私有锁确实被持有。
派发与结果发布仍在 gate 内执行，不把授权变成异步快照。已结算的结果不可事后撤回。
退休的持久化／任务取消在事务内，receipt 在 wrapper 验证后发放；错误 provider 不会撤销
已持久化的退休，调用方需允许同一身份的幂等重试。

清理协调器必须在 Session 事务内捕获**实际 task 对象**，释放锁后取消该批对象。不能离开锁
后重新按 owner/requestId 查询，否则可能误伤已复用相同 ID 的新请求。这些 hook 仅原生可见。

## Harmony 源工程与二进制 HAR

可从 npm 包构建 HAR，或消费对应二进制 HAR；宿主注入受控 `TransferFilesAccess`，不复制
Files／Boot／Debug 实现。ETS package 和专属 C++ delegate 各注册一次；导出的原生头位于
`harmony/include`。详见 [Harmony README](../../packages/foundation-native-http/harmony/README.md)。

npm 包包含固定 curl 8.22.0、Mbed TLS 3.6.7 源码压缩包、CA 快照及许可证。构建检查真实
SHA256、在共享缓存中解压，不在 configure 时下载；生成源树和缓存不进入交付包。
二进制 HAR 包含独立上传库、公开头与依赖 notices。包大小约 8.6 MB，catalog 为此包显式
审查 12 MiB 压缩／16 MiB 解包上限；其他包继续使用原小包上限。

构建指纹覆盖 vendor 实际字节，包含 archives、CA 和许可证，不能仅凭未变化的 sources.json
复用旧身份。Production 动态模块仍缺完整运行时准入验收，旧 module-acceptance baseline
继续拒绝为新 Production profile 签发 runtimeId。

## 验证与复现

Node 24、根目录锁定工具链：

```sh
npm ci --ignore-scripts
npm run delivery:verify
```

平台专项需各自 SDK，使用默认共享缓存；它们与快速 Node CI 分开：

```sh
FOUNDATION_NATIVE_HTTP_ANDROID_TESTS=1 node --test packages/foundation-native-http/tests/android-http.test.mjs
node --test packages/foundation-native-http/tests/ios-native-http.test.mjs
```

iOS suite 需 macOS/Xcode；具体环境与端口模型见包内说明。Android 使用实际 Module／OkHttp，
iOS 使用完整实际 HTTP engine／Foundation SDK；RN、OS 或 NSURLSession task 的显式端口模型
分别记录，不能据此宣称 ART、Keychain、真实 TLS 或设备网络竞态通过。

本轮另有主宿主三端正式构建、Android/iOS 从真实已安装 npm 包构建独立薄壳、Harmony 从
二进制 HAR 构建外部 HAP 的证据。没有设备运行、正式签名、生产发布或原生修复升级完成声明。
最终输入与分平台结果见[本轮验收](../../artifacts/foundation-v2/http-image-sdk/verification.json)。
长期包源与远端 runner 按用户要求暂不部署。

</details>
