# 改造计划

目标：在不中断短剧落地的前提下，把现有工程逐步迁移到[目标架构](architecture.md)。原则是**增量迁移、不推倒重来**：先确定架构与基础设施，再按能力逐个迁移，每迁一个能力就让短剧用上。

## 1. 现状与问题

现状数据（2026-10-22）：

| 项 | 数据 |
|---|---|
| 受控源码 | 约 16.2 万行（不含 vendored mbedtls/curl） |
| JS 包 | 28 个，均为 `0.0.0` / `private`，未声明依赖，相对路径互引 |
| 原生代码 | Android 74 个 Kotlin 文件约 1.0 万行；iOS 约 1.3 万行；鸿蒙 ArkTS/C++ 约 0.4 万行；均位于宿主工程内 |
| 工具与调试 | `packages/tooling` 约 3.1 万行；`foundation-native-debug` 约 2.2 万行 |
| 服务 | 5 个后端服务 + 1 个管理台，基本零依赖、手写 HTTP 与鉴权 |
| 测试 | Node 1353 pass / 750 skip；React 七组测试；大量原生验收在本地执行 |
| 文档 | 约 2.6MB，262 份任务验收记录；面向接入方的文档缺失 |

主要问题（详见各 ADR）：

| # | 问题 | 对应决策 |
|---|---|---|
| P1 | 新工程通过复制生成，与基座分叉，无法升级 | ADR 0001 |
| P2 | 原生能力写在宿主工程内，不可独立版本化 | ADR 0001 |
| P3 | 移动端 Re.Pack 与鸿蒙 Metro 两套模块格式 | ADR 0003 |
| P4 | 同一核心协议三端各实现一遍 | ADR 0002 |
| P5 | 深链收件箱等能力复杂度远超数据价值 | ADR 0004 |
| P6 | 对 RN 本体打补丁，三端 RN 版本不一致 | ADR 0005 |
| P7 | 每轮独立缓存、本地证据包膨胀；无正式 CI | ADR 0006 |
| P8 | 代码大量单行压缩、内部代号命名；调试与验收代码混入产品代码 | 本计划阶段 1、5 |
| P9 | 缺少接入指南、API 参考与 CHANGELOG | 本计划阶段 1、6 |

## 2. 阶段总览

| 阶段 | 参考周期 | 目标 | 短剧侧产出 |
|---|---|---|---|
| 0 架构定型 | 2 周 | ADR 定稿；模块格式技术验证；仓库骨架 | 确定接入方式 |
| 1 基础设施 | 2–3 周 | monorepo、规范、CI、私有源、薄壳生成器 | 短剧薄壳工程创建 |
| 2 双端最小基座 | 4–6 周 | core / network / storage / secure-store / session / config / router / telemetry 迁移 | 短剧在 Android+iOS 开发业务 |
| 3 动态模块 | 4–6 周 | C++ 核心首版、modules 迁移、发布服务改造 | 短剧一个页面以动态模块上线 |
| 4 鸿蒙接入 | 6–8 周 | 三端统一模块格式，鸿蒙绑定层 | 短剧上架鸿蒙 |
| 5 清理与收敛 | 与 2–4 并行 | 旧代码下线、调试与验收代码剥离 | — |
| 6 产品化 | 持续 | 文档站、第二个接入方、能力按需补齐 | 支付、推送、播放器等 |

周期为单个小团队的参考值，按实际人力调整。阶段 5 贯穿 2–4 执行。

## 3. 各阶段任务与退出标准

### 阶段 0：架构定型

任务：

1. 评审并定稿 ADR 0001–0006。
2. ADR 0003 技术验证：在 RNOH 上分别验证 Re.Pack/Module Federation 与 Metro 拆包 + 自研加载器，比较可用性、Release 体积、启动耗时、共享依赖隔离与维护成本。
3. 确定 RN 统一版本（RNOH 已支持的最新稳定版）。
4. 搭建新仓库骨架：pnpm workspace、Turborepo、Changesets、`packages/` / `native/` / `tools/` / `services/` / `apps/example/` 目录。
5. 确定 C++ 核心首版范围与接口草案。

退出标准：ADR 全部为"接受"或"否决"；模块格式选型有数据支撑；骨架仓库可在 CI 中构建空包。

### 阶段 1：基础设施

任务：

1. 代码规范：Prettier、ESLint、ktlint、SwiftLint、clang-format、pre-commit；禁止单行压缩源码。
2. CI：PR 级 lint / 类型 / 单测 / 三端构建；主干每晚模拟器 E2E；共享与远程构建缓存。
3. 私有源：npm、Maven、CocoaPods/SPM、ohpm；发版流水线接入 Changesets。
4. `tools/cli` 首版：`create-app` 生成薄壳工程；`tools/config-plugins` 首版支持应用身份、权限、entitlement。
5. `apps/example` 示例宿主建立，用于基座自身开发与 E2E。

退出标准：一个空能力包可经 CI 发布到四个私有源；`create-app` 生成的薄壳工程在 Android 与 iOS 上构建运行；短剧工程由 `create-app` 创建。

### 阶段 2：双端最小基座

按"迁一个、发一个、短剧用一个"的方式推进，顺序：core → network → storage → secure-store → session → config → router → telemetry → image → ui-kit。

每个能力的迁移步骤：

1. 在新包中定义 TS API 与 Codegen spec，评审公开 API。
2. 从现有 JS 包迁移实现，格式化并去除内部代号。
3. 原生代码从宿主工程迁入包内，改为包命名空间。
4. 按 ADR 0004 定级，补齐对应级别的测试。
5. 写包 README（接入、API 概览、级别、已知限制）。
6. 发布版本，短剧升级使用；旧实现标记废弃。

退出标准：上述能力在 Android 与 iOS 以版本化包提供；短剧通过依赖使用并完成核心业务流程；旧宿主工程中对应原生代码已删除。

### 阶段 3：动态模块

任务：

1. `native/foundation-core` 首版：模块包哈希与签名校验、安装事务与回退、安全存储格式；CMake 构建，单测 + 模糊测试 + sanitizer 进入 CI。
2. `modules` 与 `module-contracts` 迁移：按 ADR 0003 选定的格式实现统一加载器，清单规范定稿。
3. 发布服务改造：沿用现有数据模型，存储改为 PostgreSQL + 对象存储，鉴权接入 OIDC，增加灰度与回滚。
4. `tools/cli` 增加模块构建、签名与发布命令。

退出标准：短剧至少一个页面以动态模块发布、灰度、回滚，在真实环境运行；崩溃恢复与回退用例在 CI 中自动执行。

### 阶段 4：鸿蒙接入

任务：

1. 鸿蒙工程纳入 monorepo，RN 版本与移动端统一。
2. 模块构建改为与移动端同一格式与协议。
3. 各能力包补齐 `harmony/` 绑定，复用 C++ 核心与 JS SDK；迁移现有 HUKS、文件锁、AppInfo 等已验证的实现。
4. CI 增加鸿蒙构建与模拟器 E2E。

退出标准：短剧在鸿蒙上运行并能接收动态模块；三端使用同一份模块产物规范。

### 阶段 5：清理与收敛（并行）

1. 深链收件箱按 C 级重写为简单持久化队列，删除 V1/V2 加密存储、Journal、floor/commit 等实现（迁移前确认调用方）。
2. `foundation-native-debug`、`foundation-native-metadata`、`foundation-debug` 拆分：开发期调试能力进入 `devtools`（仅 Debug 构建），测试工具进入测试目录，一次性验收脚本归档。
3. `packages/tooling` 拆分：产品化工具进入 `tools/cli`，`accept-*` 等验收脚本归档后从主干删除。
4. 移除 RN 预编译缓存补丁（ADR 0005）。
5. README 改写为当前状态 + 入口链接；历史截点迁入归档文档。

### 阶段 6：产品化（持续）

1. Docusaurus 文档站：快速开始、能力目录、TypeDoc API 参考、模块开发指南、升级指南。
2. 按短剧需求补齐支付、推送、播放器原生组件等能力，均以版本化包提供。
3. 引入第二个接入方，验证通用性；收集接入问题反哺 API 与文档。
4. 发版前真机矩阵（云真机）。

## 4. 现有包到新包的映射

| 新包 | 来源（JS） | 来源（原生） | 级别 | 阶段 |
|---|---|---|---|---|
| `core` | foundation-core、foundation-sdk、foundation-boot、foundation-lifecycle、foundation-environment、foundation-app-info、foundation-connectivity、foundation-permissions | Boot、Lifecycle、App\*、Connectivity、Permissions | B | 2 |
| `network` | foundation-network、foundation-native-network | Network\*（三端） | B | 2 |
| `storage` | foundation-storage | — | B | 2 |
| `secure-store` | foundation-security | Security\*、HuksCredentialStore、HuksStateSeal | A | 2（3 接入 C++ 核心） |
| `files` | foundation-files | Files\*、FileTransactions、Commit\*、Recoverable\* | B | 2 |
| `session` | foundation-session | Session\*（Android 17 / iOS 4 个文件） | A（凭证）/ B | 2 |
| `config` | foundation-config | — | B | 2 |
| `router` | foundation-routing | DeepLinkInbox\*、DeepLinkIngress\*（按 C 级重写） | C | 2 / 5 |
| `telemetry` | foundation-observability | 日志相关 | B | 2 |
| `image` | foundation-image | Image\* | C | 2 |
| `ui-kit` | foundation-ui | — | C | 2 |
| `modules` | foundation-module-runtime、foundation-module-policy、foundation-release-runtime | Release\*、Module\*、BundleRuntime、BundlePlan、PackageProvider、Upload\*、Owned\* | A | 3 |
| `module-contracts` | module-contracts | — | A | 3 |
| `upgrade` | foundation-app-upgrade | AppStore\* | B | 2 |
| `devtools` | foundation-debug | Debug\*、Scan\* | C（仅 Debug） | 5 |
| （测试工具 / 归档） | foundation-native-debug、foundation-native-metadata | Candidate\*、Metadata\* | — | 5 |
| `tools/cli` | packages/tooling 中 create-\*、build-modules、module-server、签名与清单工具 | — | — | 1 / 3 |
| （归档） | packages/tooling 中 accept-\*、各类 diagnostic-server、一次性验证脚本 | — | — | 5 |
| `services/*` | services/\*、apps/release-console | — | — | 3 起 |

映射在阶段 0 评审时细化到文件级；拆分过程中发现的不合理依赖记录到对应包的 README。

## 5. 迁移期间的约束

- **冻结旧结构上的新功能**：阶段 1 起，新能力只在新结构中开发；旧结构只修缺陷。
- **短剧优先**：每个阶段的优先级以短剧接入需要为准，未被使用的能力不迁移。
- **保留已验证的经验**：迁移时参考既有验收记录中的故障场景与平台坑（如 iOS Keychain entitlement、鸿蒙文件锁错误码、HUKS 空输入），转写为自动化测试，而非保留原证据包。
- **验收方式切换**：新结构一律以 CI 报告为准（ADR 0006），不再产生逐轮冻结的本地证据包。

## 6. 风险与应对

| 风险 | 影响 | 应对 |
|---|---|---|
| Re.Pack / Module Federation 在 RNOH 上不可用 | 模块格式无法统一 | 阶段 0 先验证；备选方案 B（Metro + 自研加载器） |
| 团队 C++ 能力不足 | 核心质量与进度 | 核心范围从小开始；sanitizer 与模糊测试兜底；必要时引入专人 |
| 迁移期间新旧并存时间过长 | 双倍维护 | 每个能力迁移后限期删除旧实现；阶段退出标准包含删除 |
| 短剧进度压力挤占基座改造 | 架构回退为复制工程 | 阶段 1 的薄壳与私有源为硬前置，不可跳过 |
| RNOH 版本滞后 | RN 升级受限 | 接受移动端版本跟随 RNOH（ADR 0005） |
| 简化深链收件箱破坏既有行为 | 回归 | 迁移前梳理调用方与必须保留的语义，补充 C 级测试 |

## 7. 度量

| 指标 | 目标 |
|---|---|
| 业务 App 升级基座 | 只需修改依赖版本 + 按迁移说明调整，≤ 1 人日 |
| 新 App 接入 | `create-app` 到运行首屏 ≤ 30 分钟 |
| 核心协议实现份数 | 1（C++ 核心） |
| 模块格式 | 三端 1 种 |
| PR CI 时长 | ≤ 20 分钟（含缓存） |
| 有 README 的能力包比例 | 100% |
| 每轮验证新增本地存储 | ≤ 数百 MB |
