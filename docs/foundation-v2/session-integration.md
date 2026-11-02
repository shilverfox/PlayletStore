# Session 与 ScopedStorage 公开 SDK

R27 接入坐标以归档 [BOM](BOM.md) 为准；当前公开 API／可信初始化见[@foundation/session README](../../packages/foundation-session/README.md)。历史构建与运行段落只保留其原版本和资格，不自动作为 R27 全平台通过。

`@foundation/session` 与 `@foundation/scoped-storage` 提供公开 ESM、声明和依赖闭包。当前源码为 Session `.19`／ScopedStorage `.1`，NativeSession `.16`为optional peer；封存SDK应使用其自身BOM和锁，不照抄开发分支版本。Session当前精确依赖Core `.0`、ScopedStorage `.1`、Image `.4`、Network `.0`和NativeNetwork `.5`；图片身份清理使用 `@foundation/image/identity`。原生库须显式安装和可信初始化，完整配对见[BOM](BOM.md)。

## 入口与责任

| 入口                                  | 内容与边界                                                                       |
| ------------------------------------- | -------------------------------------------------------------------------------- |
| `@foundation/session/host-v3`         | Source3宿主生命周期、五域协调和真实原生围栏；须由原生声明支持，不回退到V2 |
| `@foundation/session`                 | 原有 SessionManager，支持账号切换、清理、刷新与 scope 取消；不自动提供安全持久化 |
| `@foundation/session/restoration`     | 恢复协调器、安全存储适配接口、认证 provider 与恢复错误                           |
| `@foundation/session/fenced-v2`       | 原生协议、公开状态校验、FencedSessionCoordinator 与 SessionV2Error               |
| `@foundation/session/storage-cleanup` | 使用原身份、原 epoch 和持久事务目标的存储清理适配器                              |
| `@foundation/session/image-cleanup`   | 使用可信 appId 和原会话身份的图片清理适配器                                      |
| `@foundation/scoped-storage`          | 非敏感数据的作用域存储、迁移、CAS 和可重放账号清理事务                           |

安装精确版本并保留应用锁文件。包源配置见[包源指南](package-registry.md)，长期服务按当前约定暂不部署。

```sh
npm install --save-exact @foundation/session@0.1.0-next.20 @foundation/scoped-storage@0.1.0-next.1 --registry https://your-registry.example
```

```ts
import {
  FencedSessionCoordinator,
  SessionV2Error,
} from "@foundation/session/fenced-v2";
import { createTransactionalStorageCleanup } from "@foundation/session/storage-cleanup";
import { createNativeIdentityImageCleanup } from "@foundation/session/image-cleanup";
import { ScopedStorage, StorageError } from "@foundation/scoped-storage";
```

当前依赖闭包由实际包manifest和BOM解析，不能继续使用早期四包切片的列表；早期临时registry验证不代表当前全图重新验收。`src`、`dist`、内部 canonical helper 及 Storage `/node` 不是公开路径。现有 Node 文件／Python 锁适配器仅保留给仓库开发测试，不随 SDK 发布。

## 宿主接入

1. 可信原生宿主完成 Boot，提供 bootId、安装身份和 NativeSessionV2。协调器检查 capability；缺少原子围栏、持久 tombstone 或 operation receipt 时明确拒绝。
2. 注入认证 provider 和五个 cleanup domain。存储清理目标必须从持久记录解析，保留原身份、原 epoch 和 transactionId。图片清理使用原身份，不能用新账号或最新 ticket 替代。
3. 创建并 restore 协调器后，再开展账号切换、刷新和带身份请求。按生命周期释放资源；超时、结果未知、清理失败、要求重启都应按公开错误处理。
4. 平台通过 NativeStorageBinding 提供文件、锁和原子写能力。ScopedStorage 只接收 non-sensitive 数据，账号凭证应使用可信安全存储。
5. 原生网络通过可信 Session adapter 读取同一权威状态；JS 快照和调用方自报 fence 不能代替原生准入。

三端现已提供独立 NativeBoot／NativeSession 库，宿主负责可信初始化和文件等 adapter。Android／iOS 已迁出原 owner、锁和恢复账本；Harmony 已注册唯一 `FoundationSession`，原生 HTTP 经同一 Session service 执行授权围栏／退休。缺少可信服务时仍返回 `E_SESSION_UNAVAILABLE`，不会退回 JS 凭据授权。目录、密钥、AAD、格式和水位保留要求见 [NativeSession 原生接入](native-session-integration.md)；Harmony `.1` 锁异常修复不改变持久化格式。

## 已验证与升级边界

以下两段保留最初 Session `.0`／ScopedStorage `.0` SDK 切片的验证范围，不作为当前原生库或新版本的重新测试。

原 canonical 函数体原样保留为 Storage 包内实现，旧 module-runtime 文件保持。六份 Storage／Session 源码经允许的 import 替换和类型擦除后，实际 JS AST 与原实现相同。旧记录读取、摘要、原身份清理、事务重放及新 epoch 保留有独立回归。

两个仓库外 SDK 消费者使用同一批真实归档，各通过严格类型检查及 252 项行为测试。Session 协调器测试使用明确的 JS 原生／凭证测试端口。内部与 Production 双端共四份实际 JS 图，各含一份公开 Session／Storage 实现，拒绝旧私有源码并存；这些不是原生库、Hermes、设备持久恢复或 Production 模块身份的验收。

当前系统证据另列：2026-10-25 的[三端测试报告](testing-report.md)包含独立测试薄壳、原生四方法和限定身份清理；[Harmony API23 首次／冷启](../../artifacts/foundation-v2/testing-20261025-harmony/runtime-r2/verification.json)保留 installation 并恢复真实 HUKS 中的合成认证凭据。2026-10-26 又补齐[移动双端 authenticated 跨进程恢复](release-acceptance-20261026.md)。这些使用测试认证 fixture，不能代替真实业务认证、外部 HTTPS 请求或全部清理域的实际 IO 删除。

升级需要协调精确依赖图，重建宿主和模块并重新校验身份／收据；旧收据不会自动重写。指定旧生产安装的保留数据迁移、正式升级回退和设备故障仍待验收；Android／iOS的Source3 owner、业务reducer和公开host协调器已实现并有受控运行证据；Harmony仍按独立Source2支持范围接入，不能伪造三端Source3等价，也不能将fixture认证视为真实业务认证。完整范围见[整改看板](remediation-status.md)；最初 SDK 的[源码验证](../../artifacts/foundation-v2/boot-session-productization/sdk-source-verification-r1.json)保留原截点。
