# @foundation/config

严格校验签名配置的 ESM SDK，提供完整 TypeScript 声明。固定作用域、可信声明、签名、密封缓存、单调水位、入口开关及显式在线恢复沿用现有实现。包不依赖 Node、React Native 或其他运行时包；宿主必须注入可信服务。

<!-- foundation-current-packages:start -->

```sh
npm install --save-exact @foundation/config@0.1.0-next.0
```

<!-- foundation-current-packages:end -->

安装前先配置团队可访问的私有 npm 源。当前包采用受限发布；这条命令不表示公共 npm 已提供该版本。

三个公开入口均使用包内编译后的 JS 和声明：

| 入口                                | 内容                                                                                        |
| ----------------------------------- | ------------------------------------------------------------------------------------------- |
| `@foundation/config`                | `createConfigClient`、快照、注入接口；复用 schema 的 `ConfigError`、规范编码和配置/声明验证 |
| `@foundation/config/schema`         | 完整作用域、声明、配置、签名 envelope 验证及对应类型                                        |
| `@foundation/config/native-storage` | `NativeConfigStore`、`createNativeConfigStore` 及文件/安全存储端口类型                      |

根入口与子入口引用同一份 schema 模块和 `ConfigError`。不要复制 schema、改写签名 payload 或另建错误类。包不导出 `src`、测试、Node 文件适配器或服务端实现。

## 接入

下面的函数只组合公开接口。`host` 来自可信原生宿主；示例没有内存、普通 KV、unsigned 或 JavaScript 密钥的降级实现。

```ts
import { createConfigClient, type Options } from "@foundation/config";
import { declaration } from "@foundation/config/schema";
import {
  createNativeConfigStore,
  type NativeConfigFiles,
  type NativeConfigStoreOptions,
} from "@foundation/config/native-storage";

type HostConfigBindings = Pick<
  Options,
  | "scope"
  | "declaration"
  | "trustedKeyIds"
  | "digest"
  | "verifier"
  | "integrity"
  | "transport"
  | "now"
> &
  Pick<
    NativeConfigStoreOptions,
    "installationId" | "enrollment" | "watermark"
  > & { files: NativeConfigFiles };

export async function startConfig(host: HostConfigBindings) {
  const { files, installationId, enrollment, watermark, ...clientOptions } =
    host;
  const now = host.now ?? Date.now;
  const store = createNativeConfigStore(files, {
    installationId,
    enrollment,
    watermark,
    integrity: host.integrity,
    now,
  });
  try {
    const client = await createConfigClient({
      ...clientOptions,
      declaration: declaration(host.declaration),
      now,
      store,
    });
    return {
      client,
      async stop() {
        client.dispose();
        await store.dispose();
      },
    };
  } catch (error) {
    await store.dispose();
    throw error;
  }
}
```

宿主固定 `scope={appId, environment, channel, platform, runtimeId, audienceId}`，编译声明、可信 key ID、服务来源和安装身份。账户或环境切换时取消旧操作、dispose 旧实例并重新组合；不要只换 transport 的 token。transport 接收 `AbortSignal`，只访问宿主允许的服务；SDK 不管理凭证、不允许配置变更可信 key、endpoint 或能力。

- `digest(text)` 返回原 UTF-8 字节的 SHA256 小写 64 hex；`verifier.verify` 验证规范 payload 的 P256 签名和可信 key ID，必须返回真正的 `true` 才通过。不能通过修改 manifest、envelope 或 payload 来“修复”签名。
- `integrity.seal/verify` 提供按完整 scopeKey 绑定的原生密封认证，密钥留在原生安全存储。签名验证与本地密封是两项独立保证。
- `files` 必须提供沙箱文件读取、原子写入和真实 OS/进程互斥锁；纯 JS `Map` 锁不是跨进程实现。锁 token 只能释放一次，IO 必须有界。
- `installationId` 是宿主可信的 32 位小写 hex 安装身份。`enrollment` 和 `watermark` 使用安装身份加完整 scopeKey 分区，并存放在与可恢复配置文件独立的受保护存储；不能通过文件缺失推导首次使用。
- watermark 的 `advance` 必须真实比较 expected floor、单调推进 version/revision。写入顺序是首次 enrollment → 安全 floor → 原子配置文件；中断可关闭业务可用性，不能放行旧策略。安全 floor 与文件的缺口通过显式可信恢复修复。

`NativeConfigStore` 是 TypeScript 适配器，不是已经注册的 RN 原生模块，不隐式导入 `NativeModules`。`NativeConfigFiles` 的四个方法与安全 enrollment/watermark 合同需要宿主绑定；安装这个包不会提供原生锁、Keychain/Keystore/HUKS 或后台服务。已有原生 Files/Security 能力能否满足这些端口，必须由实际适配与系统验收证明。

## 记录、恢复和生命周期

scopeKey 是 `SHA256(canonical({domain:"foundation-config-v1", scope, declarationSha256}))`；声明 digest 包括 modules 和 protectedModules。配置文件路径为 `pointers/configs/<scopeKey>.json`，锁名为 `cfg-` 加 scopeKey 前 60 位。缓存仍是 `{body,seal}`；body 的固定版本 1 内容包含 `scopeKey/version/maxRevision/last/kills`。本次版本化不迁移格式、路径、密钥域、签名数据或水位。

`read` 仅真正未使用的 scope 可返回 `null`。已 enrollment 的文件缺失、损坏、安全元数据缺失、seal 不符或版本/水位不一致均拒绝；不回退 unsigned、不清空水位、不盲目覆盖坏文件。完整旧合法 sealed 备份的恶意重放不能仅靠 HMAC 在新进程识别，必须依赖独立安全 floor/存储保护；这不是硬件单调计数器保证。

`refresh({signal?})` 重新读取并验证缓存，再获取在线配置。只有客户端和 store 均提供恢复能力时，宿主才能显式调用 `client.recoverTrusted({signal?})`：重新验证在线签名/完整作用域/声明/有效期，读取独立 floor，单调提交修复。普通 refresh 不自动恢复。新客户端没有旧可信 envelope 时，同 revision 内容历史由可信服务维持；本地 floor 本身不是完整内容证明。不能使用 clear、降水位或重写签名的恢复方式。

客户端 `timeoutMs` 默认 10 秒、范围 1–60000；`maxTtlMs` 默认 24 小时、范围 1–86400000。store 默认锁超时 10 秒、操作超时 15 秒，最大同时物理操作 8（可配置 1–64）。取消或超时先结束逻辑等待，已经开始的物理 IO 仍持锁到实际完成；迟到的锁 token 仍释放，`await store.dispose()` 等待尚未完成的物理工作。底层未返回的 IO 不能被 JS 强行回滚，底层有界性属于注入合同。

`client.dispose()` 取消客户端请求、timer 和订阅，仍保留持久水位；它不会替调用方 dispose 注入 store。关闭顺序见示例。订阅只收到冻结的公开快照，不暴露 token、服务 URL 或原始异常消息。

## 快照和错误

| 条件                                       | 结果                                                                       |
| ------------------------------------------ | -------------------------------------------------------------------------- |
| 首次没有可信配置                           | compiled 默认 features，所有受管业务模块关闭；protected host/recovery 保留 |
| 未过期 last-good，网络不可达               | cached features/kill 继续可用                                              |
| 签名、schema、作用域、key 或 revision 拒绝 | 默认 features，保留最后可信 kill；不持久化坏配置                           |
| 配置/交付有效期到期                        | 业务入口关闭，保留高水位/kill 历史；protected 模块保留                     |
| 存储、密封、enrollment 或 floor 异常       | `storage-error`，关闭业务入口，使用受保护恢复入口                          |

使用 `client.snapshot()`、`client.isModuleEnabled(id)` 和 `client.subscribe(fn)` 控制新入口；模式固定 `new-entry-and-next-restart`，不实现运行中任意 JS 卸载。更高有效 revision 可明确解除 kill；服务端回退策略也必须发布更高 revision。同 revision 要求 config/issuedAt 不变，交付 credential 可续期，但不能借此延长服务策略期限。

`ConfigError.code` 是稳定错误分类；例如 `scope-mismatch`、`signature-rejected`、`stale-revision`、`untrusted-cache`、`storage-error` 快照、`storage-watermark-mismatch`、`recovery-unsupported`、`cancelled` 和 `disposed`。区分客户端包装错误与底层 store 分类，不向用户展示未受信 provider 的原始消息。可靠时间由宿主提供；签名不能抵御恶意系统时钟回退。

本包的 Node 测试使用真实 P256/HMAC、主机文件和 POSIX 锁适配器，证明 JS 策略与合同；不代表三端原生存储、强杀、冷启动、密钥迁移或 native bridge 已验收。原仓库内记录已原样移到仓库历史文档 `docs/foundation-v2/history/20261025/config-README.md`，不进入 npm 归档；公开消费者不依赖该内部记录。
