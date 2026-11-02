# Boot JavaScript SDK 接入

R27 接入坐标以归档 [BOM](BOM.md) 为准；当前公开 API／可信初始化见[@foundation/boot README](../../packages/foundation-boot/README.md)。历史构建与运行段落只保留其原版本和资格，不自动作为 R27 全平台通过。

`@foundation/boot@0.1.0-next.4` 提供完整 Boot 协调器；唯一运行依赖是 `@foundation/release-contracts@0.1.0-next.1`。两者可以在普通 Node 环境安装，不要求 React、RN 或原生库。RN 应用还需安装匹配的 `@foundation/native-boot@0.1.0-next.4` 并先完成[可信原生初始化](native-boot-integration.md)。安装 JS 包不会创建原生能力或补出 Harmony Session。

配置团队包源后使用精确版本安装；本轮长期包源尚未部署，也可从同一冻结清单安装两个真实 tarball。不要复制 `src`、把私有路径加入 alias，或关闭 peer／锁检查来完成接入。

```sh
npm install --save-exact @foundation/boot@0.1.0-next.4
```

本地离线接入使用 Node 24。将 `FOUNDATION_REPOSITORY` 设为本仓库的绝对路径（可选类型检查工具位置），`FOUNDATION_ARCHIVES` 设为已解压 R27 SDK 的 `packages/` 绝对目录，在仓库之外的新空目录执行以下命令；同时指定两个 tarball，才能在没有团队包源时解析精确依赖：

```sh
FOUNDATION_REPOSITORY=/absolute/path/to/PlayletStore
FOUNDATION_ARCHIVES=/absolute/sdk/20261102-candidate-r27/packages
npm init -y
npm install --offline --save-exact --no-audit --no-fund \
  "$FOUNDATION_ARCHIVES/foundation-release-contracts-0.1.0-next.1.tgz" \
  "$FOUNDATION_ARCHIVES/foundation-boot-0.1.0-next.4.tgz"
npm ci --offline --no-audit --no-fund
npm ls --all
```

这条 Node 接入路径的实体依赖闭包应只有两个包。类型检查可使用 TypeScript 5.9.3；本仓库已安装的编译器位于 `node_modules/typescript/bin/tsc`。消费者自行创建 `tsconfig.json`，至少设置 `strict: true`、`module: "NodeNext"`、`moduleResolution: "NodeNext"`、`target: "ES2022"`、`types: []`、`skipLibCheck: false`，再执行 `node "$FOUNDATION_REPOSITORY/node_modules/typescript/bin/tsc" --project tsconfig.json --noEmit`。编译器是构建工具，不属于上述两个运行包。

原生宿主必须先配置可信 preflight，再执行原生 `beginHostBoot`／Harmony Boot 初始化。JavaScript 只连接已有权威：

```ts
import { NativeModules } from "react-native";
import { createNativeBoot, type NativeBootBinding } from "@foundation/boot";

export const boot = createNativeBoot(
  NativeModules.FoundationBoot as NativeBootBinding,
);
```

应用启动后调用 `attach()`，根据结果决定恢复路径。只有 RN 和宿主要求的服务已就绪，才调用 `markHostReady()`；不能在创建协调器后无条件确认健康。宿主拥有启动与模块发布流程，业务模块通过宿主接口使用这些流程。

## 公开协调方法

| 方法                                   | 行为                                            |
| -------------------------------------- | ----------------------------------------------- |
| `attach()`                             | 读取并绑定当前原生 bootId，拒绝后续身份漂移     |
| `markHostReady()`                      | 确认宿主健康并检查实际返回状态                  |
| `beginRelease(ticket)`                 | 启动模块组合尝试并检查是否被阻止                |
| `beginReleaseScoped(ticket, scopeKey)` | 在明确作用域启动尝试                            |
| `markRelease(ticket, healthy)`         | 记录健康或失败结果                              |
| `cancelRelease(ticket)`                | 取消实际尝试                                    |
| `healthAuthority(scopeKey)`            | 返回 `prepare/read/ack`，健康确认后重新读取核对 |
| `policyAuthority(scopeKey)`            | 返回取消日志的 `read/ack`                       |

绑定类型完整列出 11 个原生方法：四个基本方法必须存在，七个扩展方法在使用对应能力时检查。缺少扩展能力会明确拒绝，不能把基本四方法可运行称为健康／取消协议已完整支持。

`LaunchTicket`、`HealthCommit`、`PolicyCancellation` 及相应 authority 类型从 `@foundation/release-contracts` 获取；不要重新声明 DTO。健康 `prepare` 使用完整 `LaunchTicket`，只提供 releaseId／id／generation 不满足其公开类型。

### 票据值与能力检查时机

TypeScript 的 `string` 不能表达全部运行时约束。`beginRelease`、`beginReleaseScoped`、`markRelease`、`cancelRelease` 接受的 `ReleaseAttempt` 必须满足：

| 字段                   | 值约束                                                    |
| ---------------------- | --------------------------------------------------------- |
| `releaseId`            | 精确匹配 `^r-[a-f0-9]{64}$`，即 `r-` 加 64 位小写十六进制 |
| `id`                   | 精确匹配 `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`             |
| `generation`           | 大于等于 1 的 JavaScript 安全整数                         |
| `scopeKey`（单独参数） | 精确匹配 `^[a-f0-9]{64}$`                                 |

以下只用于 JS 测试端口的格式示例；实际应用必须使用宿主发布流程产生的真实票据和作用域，不能据此伪造发布身份：

```ts
import type { LaunchTicket } from "@foundation/release-contracts";

const ticket: LaunchTicket = {
  releaseId: `r-${"a".repeat(64)}`,
  id: "doc-launch-1",
  generation: 1,
  revision: 1,
  realmId: "doc-realm",
  moduleIds: ["doc-module"],
};
const scopeKey = "b".repeat(64);
```

Boot 的尝试校验读取前三个字段；`LaunchTicket` 的 `revision`、`realmId`、`moduleIds` 由完整发布流程负责，Boot 格式校验通过不能证明模块获准运行。票据不合法时先返回 `invalid-attempt`，可能早于原生能力检查。

`createNativeBoot` 缺四个基本方法时同步抛错。`healthAuthority(scopeKey)` 和 `policyAuthority(scopeKey)` 在**创建 authority 时**同步检查作用域和对应能力，失败抛 `BootError('capability-unavailable')`；需要将工厂调用本身放进 `try/catch`，不能只捕获后续 `read()` 的 Promise。`beginReleaseScoped` 和 `cancelRelease` 是异步方法；使用有效票据并完成 `attach()` 后，可通过拒绝的 Promise 验证缺失能力。健康 authority 依赖 `prepareReleaseHealth/getReleaseHealth/ackReleaseHealth`，取消 authority 依赖 `beginReleaseScoped/getPolicyCancellation/ackPolicyCancellation/cancelRelease`。无效作用域也使用 `capability-unavailable`，不要据此单独判断原生模块是否安装。

## 错误、数据与升级

`BootError` 保留 `capability-unavailable`、`not-attached`、`stale-boot`、`native-unavailable` 等既有边界。直接调用共享健康校验器的错误仍为 `ReleaseError`；协调器读取到非法原生记录时转换为 `BootError`。旧 ReleaseRuntime 路径转发到同一份错误类与校验 helper，避免同一依赖图里出现不同构造器。

协调器没有 JS 账本、计数或成功结果 fallback。旧取消／健康日志的 origin bootId、状态及确认后重读语义保留。升级仍需协调宿主原生版本、实际运行身份与发布收据；只升级 JS 包不能替代原安装数据与恢复验收。

公开类型见 [Boot API](api/boot.api.d.ts) 与[共享发布契约 API](api/release-contracts.api.d.ts)。`@foundation/release-contracts/validation` 是明确公开的校验子入口；没有 Node、canonical 或 manifest 私有依赖。完整 ReleaseRuntime 尚未作为公共 SDK 交付。

## 验证范围

- 旧 29 档逐字节保持，只新增两个 JS 包；[归档保持记录](../../artifacts/foundation-v2/boot-sdk-productization/pack-preservation-r1.json)。
- 两个实体安装消费者各 266 项通过，严格 NodeNext 类型及共享错误身份通过；NativeBinding 为明确 JS 测试端口，见[消费者报告](../../artifacts/foundation-v2/boot-sdk-productization/sdk-consumers-r1.json)。
- 临时自部署 registry 验证全部发布／读回；两个最小消费者只直接安装 Boot，正常 install→npm ci 后闭包恰为 Boot／release-contracts 两包，见[最小闭包](../../artifacts/foundation-v2/boot-sdk-productization/registry-minimal-r1/verification.json)。服务与临时 state 在完成后清理，没有长期部署。
- Android／iOS 四份 Repack 图与 Harmony 两份 Metro 图确认实际 SDK 字节、唯一实现及 Production 来源边界，见[六图摘要](../../artifacts/foundation-v2/boot-sdk-productization/main-graphs-r2/summary.json)。构建图不等于 RN／Hermes／系统运行证明。

原生构建与鸿蒙保留数据升级见 NativeBoot 独立批次；移动双端实际 npm 原生消费、旧安装迁移、完整发布健康回退和独立团队接入继续验收。
