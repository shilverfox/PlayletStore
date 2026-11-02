# Files 库与文件／网络 SDK 接入

R27 接入坐标以归档 [BOM](BOM.md) 为准；当前公开 API／可信初始化见[@foundation/native-files README](../../packages/foundation-native-files/README.md)。历史构建与运行段落只保留其原版本和资格，不自动作为 R27 全平台通过。

2026-10-25。本轮将完整原生 Files 实现迁出宿主，并公开 `@foundation/files` 和
`@foundation/native-network` 的编译 JS／声明交付。当前共十三个登记包；本页描述接入，
运行与发布范围另见[验收记录](../../artifacts/foundation-v2/files-network-sdk/verification.json)。

## 安装与能力边界

```sh
npm install --save-exact @foundation/files@0.1.0-next.3 @foundation/native-files@0.1.0-next.3 @foundation/native-storage@0.1.0-next.3
npm install --save-exact @foundation/network@0.1.0-next.0 @foundation/native-network@0.1.0-next.6 @foundation/native-http@0.1.0-next.5
```

命令假定组织包源已配置；本地可用同批 tarball 替代。可选 native peer 允许自定义绑定和
纯 JS 使用，不代表仅安装 SDK 就拥有原生桥。原生更新须重建 App，JS 热更新不能替换它。

| 层                                  | 责任                                                        | 消费方式                                    |
| ----------------------------------- | ----------------------------------------------------------- | ------------------------------------------- |
| `@foundation/files`                 | namespace／quota／原子写编排                                | 根入口；注入 FileAdapter                    |
| `@foundation/files/native`          | 1 MiB 有界 base64 adapter、原生绑定类型                     | 注入真实 FoundationFiles；不自动导入 RN     |
| `@foundation/native-files`          | 原生文件、安装 metadata／目录操作、OS 锁                    | 无 JS 根入口；Gradle／Pod／HAR              |
| `@foundation/native-network`        | v1 request／download／upload、取消、进度                    | 根入口；注入 FoundationNetwork              |
| `@foundation/native-network/fenced` | 原生 Session v2 接入、严格 receipt、双阶段 fence 和退出清理 | 需实际 native producer；不退回 v1           |
| `@foundation/native-http`           | 原生 HTTP 与受控 staging 传输                               | [HTTP 原生接入](native-http-integration.md) |

```ts
import { FileService } from "@foundation/files";
import { createNativeFileAdapter } from "@foundation/files/native";
import {
  createNativeNetworkTransport,
  createNativeDownloader,
  createNativeUploader,
} from "@foundation/native-network";
import { createFencedNativeSessionNetworkProvider } from "@foundation/native-network/fenced";
```

Files JS 根入口和 native adapter 都不导入 RN。FileService 按实例串行处理 namespace，
通过临时写入／commit 和现有额度规则工作；这些 JS 规则不构成 OS quota 或不可信脚本的安全沙箱。
安装 metadata、目录事务和 OS 锁是更广的独立原生桥，不被悄悄塞入小文件服务。

## 保留三端差异

| 内容                    | Android／iOS                                                    | Harmony                                        |
| ----------------------- | --------------------------------------------------------------- | ---------------------------------------------- |
| FoundationFiles RN 方法 | 16 个共通方法                                                   | 同样 16 个，另有 inspectFile                   |
| 文件大小与 SHA 检查     | FoundationSecurity.inspectFile                                  | FoundationFiles.inspectFile                    |
| 存储根                  | Android filesDir/foundation；iOS Application Support/foundation | filesDir/foundation                            |
| 跨进程锁                | Android FileLock；iOS flock                                     | OHOS 文件 tryLock/unlock                       |
| 原生失败                | 保留现有 file 错误与原因                                        | 保留 E_FILE／E_TIMEOUT／E_OWNER／E_DISPOSED 等 |

`NativeInstallationFileBinding` 只描述共通 16 方法；`NativeFileInspectionBinding` 单独描述检查器。
安装器必须组合实际 inspector，不能根据桥名字推断方法齐全。JS 自身的路径／quota 错误与
原生 IO／锁错误也分开记录；本次迁移没有宣称错误码、内核锁或故障语义已经完全等价。

保留原 sandbox 根、路径语法、目录／符号链接限制、small-file 上限、metadata 格式、
rename／no-replace／fsync 顺序及锁生命周期。没有增加跨进程全局事务、写代际 fence、
文件 URI 撤销或所有方法在 dispose 后统一拒绝等新保证。设备验证仍须独立完成。

## 原生初始化与默认策略

Android Files 使用标准 RN 自动链接；Storage 无 ReactPackage，仍需显式 settings 接入。
默认 `FoundationFilesPackage()` 禁止内部调试目录清理；需要原内部能力的可信宿主，在 RN
初始化前替换自动创建的 package 一次，注入不可变 `FilesHostConfiguration`。
不改现有目录或创建新的 Session 材料。详见 [Android 指南](../../packages/foundation-native-files/ANDROID.md)。

原生 factory 必须能被受支持 RN CLI 识别。本轮实际外部安装发现带构造注解的声明漏掉自动链接，
已改为标准全默认主构造；Java 无参构造仍真实存在，实际 CLI parser／APK 已验证。

独立 iOS Pod 从实际 npm 安装目录引用，首次 Files 实例获取配置之前调用
`FoundationFilesConfigureHost`，默认禁用、配置冻结后不替换。旧宿主对
FoundationInternalHost **NSString YES** 的语义由 native adapter 保留，JS 无开关。
Files Pod 只依赖 React-Core，不虚设 Storage／Session／Crypto 依赖。
标准 RN Objective-C++ 入口及 C++ 链接运行时仍需保留：纯 `.m` 最小壳若漏掉 C++ 运行时，
会在 ReactCodegen 链接时失败，而不是缺少 Files 实现。详见 [iOS 指南](../../packages/foundation-native-files/IOS.md)。

Harmony 独立 HAR 同时添加 ETS package 与专属 C++ delegate，从旧单体注册表移除重复项。
默认 policy 禁调试清理；实际编译的 production 优先禁止，内部调用者须显式传 debug/internal。
HTTP 的宿主 adapter 使用该库的受控 target／syncParent，Files 不反向依赖 HTTP。
详见 [Harmony 指南](../../packages/foundation-native-files/harmony/README.md)。

## Network v2 与依赖升级

原 host-session-network 只转发 SDK 实现；Session DTO 与 durable identity 序列化共用
session-contract，原顺序不变。SDK 不导入宿主、Session 存储或 RN。`/fenced` 保留原有
Zod 4.3.6 严格 capability／response／retirement 校验，不手写另一套 validator。
第三方运行依赖须在 catalog 显式登记精确版本，manifest 和实际安装版本不一致即构建失败。

认证仍在原生；JS Authorization 被拒绝，派发和结果发布均须通过可信原生 Session gate。
JS 另校验捕获／交付 fence、精确退休 receipt，并等待已发起的 native cancellation。
下载／上传仍是 v1；Harmony 缺原生 Session v2 时明确失败，不用 JS 凭证替代。

NativeNetwork SDK 精确依赖 Network SDK：升级修复须处理整张依赖图和 lock，不能只替换
消费者顶层 Network 再接受另一份嵌套旧实现。已安装消费者检查首方包物理身份唯一，回归也
验证共用 NetworkError／client。版本号变化而代码不变的 Network 升降级机制在单独
Network-only 消费者中演练，不代表完整 App 任意混版兼容。真实修复／原生二进制升级仍待专项。

## 本地验证

```sh
npm ci --ignore-scripts
npm run delivery:verify
```

快速 CI 包含 SDK、fenced 和 Session 行为；native Files 平台专项需其 SDK／内核条件，
分别记录实际引擎和 RN／OS ports。Node 文件 adapter 只在安装后测试中作为明确的文件系统 port，
业务消费者使用安装的 FileService 实现；不将该测试 adapter 当成三端原生验收。

当前有三端真实构建、仓库外 Gradle／Pod／HAR 消费，以及实际宿主 OS 文件／锁回归。
尚未完成设备 RN 注册、持久恢复、并发竞态、旧数据原生升级或正式签名发布。
长期 registry／远端 runner 继续按用户指示暂不部署。
