# Session 与 ScopedStorage 公开 SDK

`@foundation/session@0.1.0-next.0` 与 `@foundation/scoped-storage@0.1.0-next.0` 提供可安装 ESM、声明及完整依赖闭包。Session 精确依赖同版本 Core、ScopedStorage 和 Image；图片清理使用已有 `@foundation/image/identity`，不加载 React 组件入口。

## 入口与责任

| 入口 | 内容与边界 |
| --- | --- |
| `@foundation/session` | 原有 SessionManager，支持账号切换、清理、刷新与 scope 取消；不自动提供安全持久化 |
| `@foundation/session/restoration` | 恢复协调器、安全存储适配接口、认证 provider 与恢复错误 |
| `@foundation/session/fenced-v2` | 原生协议、公开状态校验、FencedSessionCoordinator 与 SessionV2Error |
| `@foundation/session/storage-cleanup` | 使用原身份、原 epoch 和持久事务目标的存储清理适配器 |
| `@foundation/session/image-cleanup` | 使用可信 appId 和原会话身份的图片清理适配器 |
| `@foundation/scoped-storage` | 非敏感数据的作用域存储、迁移、CAS 和可重放账号清理事务 |

安装精确版本并保留应用锁文件。包源配置见[包源指南](package-registry.md)，长期服务按当前约定暂不部署。

```sh
npm install --save-exact @foundation/session@0.1.0-next.0 @foundation/scoped-storage@0.1.0-next.0 --registry https://your-registry.example
```

```ts
import { FencedSessionCoordinator, SessionV2Error } from '@foundation/session/fenced-v2';
import { createTransactionalStorageCleanup } from '@foundation/session/storage-cleanup';
import { createNativeIdentityImageCleanup } from '@foundation/session/image-cleanup';
import { ScopedStorage, StorageError } from '@foundation/scoped-storage';
```

最小安装闭包为这两个包加 Core、Image，共四包；本机临时 registry 已验证普通 install → npm ci，不引入 React／RN／构建工具。`src`、`dist`、内部 canonical helper 及 Storage `/node` 不是公开路径。现有 Node 文件／Python 锁适配器仅保留给仓库开发测试，不随 SDK 发布。

## 宿主接入

1. 可信原生宿主完成 Boot，提供 bootId、安装身份和 NativeSessionV2。协调器检查 capability；缺少原子围栏、持久 tombstone 或 operation receipt 时明确拒绝。
2. 注入认证 provider 和五个 cleanup domain。存储清理目标必须从持久记录解析，保留原身份、原 epoch 和 transactionId。图片清理使用原身份，不能用新账号或最新 ticket 替代。
3. 创建并 restore 协调器后，再开展账号切换、刷新和带身份请求。按生命周期释放资源；超时、结果未知、清理失败、要求重启都应按公开错误处理。
4. 平台通过 NativeStorageBinding 提供文件、锁和原子写能力。ScopedStorage 只接收 non-sensitive 数据，账号凭证应使用可信安全存储。
5. 原生网络通过可信 Session adapter 读取同一权威状态；JS 快照和调用方自报 fence 不能代替原生准入。

本次没有修改原生 Boot／Session 的目录、密钥、AAD、schema 或水位。Android／iOS 的 Boot candidate gate、Session 锁和恢复账本仍需成组迁移。Harmony 当前未注册 FoundationSession，原生 HTTP fenced 请求继续明确返回 `E_SESSION_UNAVAILABLE`；安装 JS SDK 不会补出鸿蒙原生 Session。

## 已验证与升级边界

原 canonical 函数体原样保留为 Storage 包内实现，旧 module-runtime 文件保持。六份 Storage／Session 源码经允许的 import 替换和类型擦除后，实际 JS AST 与原实现相同。旧记录读取、摘要、原身份清理、事务重放及新 epoch 保留有独立回归。

两个仓库外 SDK 消费者使用同一批真实归档，各通过严格类型检查及 252 项行为测试。Session 协调器测试使用明确的 JS 原生／凭证测试端口。内部与 Production 双端共四份实际 JS 图，各含一份公开 Session／Storage 实现，拒绝旧私有源码并存；这些不是原生库、Hermes、设备持久恢复或 Production 模块身份的验收。

升级需要协调精确依赖图，重建宿主和模块并重新校验身份／收据；旧收据不会自动重写。原生 Session 提取、三端持久恢复和正式升级回退仍待。完整范围见[整改看板](remediation-status.md)和[源码验证](../../artifacts/foundation-v2/boot-session-productization/sdk-source-verification-r1.json)。
