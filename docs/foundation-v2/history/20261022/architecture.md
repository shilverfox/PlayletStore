# 目标架构

## 1. 设计原则

1. **以依赖交付，不以复制交付**。业务 App 通过版本号引用基座，升级基座等于修改依赖版本（[ADR 0001](adr/0001-versioned-package-delivery.md)）。
2. **核心逻辑只写一份**。与平台无关、要求三端结果一致的逻辑放在共享 C++ 核心，三端只写薄绑定（[ADR 0002](adr/0002-shared-cpp-core.md)）。
3. **三端一个模块协议**。动态模块的格式、清单、加载与回退规则三端一致（[ADR 0003](adr/0003-unified-module-format.md)）。
4. **可靠性按需投入**。按数据重要性分级，只有关键数据采用最高标准（[ADR 0004](adr/0004-capability-tiers.md)）。
5. **业务驱动**。每项能力至少有一个真实接入方才进入主干；未被使用的能力不提前建设。
6. **能用成熟方案就不自研**。自研集中在差异化部分：模块发布策略、签名校验、安装事务。

## 2. 分层

```
┌──────────────────────────────────────────────────────────┐
│ 业务 App（薄壳）：短剧 / App B / App C                    │
│   app.config + 业务模块 + 少量原生定制                     │
├──────────────────────────────────────────────────────────┤
│ JS SDK 层  @foundation/*（TypeScript，三端统一 API）       │
├──────────────────────────────────────────────────────────┤
│ 桥接层：RN TurboModule / Fabric（Codegen 生成接口）        │
├───────────────┬───────────────┬──────────────────────────┤
│ Android 绑定   │ iOS 绑定       │ HarmonyOS 绑定（RNOH）    │
│ Kotlin 薄层    │ Swift 薄层     │ ArkTS / NAPI 薄层         │
├───────────────┴───────────────┴──────────────────────────┤
│ 共享 C++ 核心 foundation-core                             │
├──────────────────────────────────────────────────────────┤
│ 平台原生能力：Keystore / Keychain / HUKS、系统网络栈等      │
└──────────────────────────────────────────────────────────┘
          ▲ 模块下发 / 配置 / 遥测
┌──────────────────────────────────────────────────────────┐
│ 云端控制面：发布与灰度 · 远程配置 · 遥测与崩溃 · 管理后台   │
└──────────────────────────────────────────────────────────┘
```

依赖方向只能自上而下：业务 → JS SDK → 桥接 → 平台绑定 → C++ 核心 / 平台能力。JS SDK 之间允许依赖 `@foundation/core`，其余横向依赖需在 ADR 中说明。

## 3. 仓库与包结构

单一 monorepo，pnpm workspace + Turborepo，Changesets 管理版本与 CHANGELOG。

```
foundation/
  packages/
    core/            # 生命周期、环境、应用信息、权限、连接状态、错误模型
    network/
    storage/         # KV 与结构化存储
    secure-store/    # 凭证与密钥（A 级）
    files/
    session/
    config/
    router/          # 路由与深链
    image/
    telemetry/
    upgrade/         # 宿主整包升级
    modules/         # 动态模块加载、安装、回退
    module-contracts/# 模块清单与兼容性规则（JS 与服务端共用）
    ui-kit/
    devtools/        # 仅开发构建：调试面板、扫码会话
  native/
    foundation-core/ # 共享 C++ 核心，CMake 构建，独立测试
  tools/
    cli/             # create-app、模块构建与签名、本地发布
    config-plugins/  # app.config 驱动的原生工程修改
  services/          # 云端控制面
  apps/
    example/         # 基座示例宿主，用于开发与 E2E
  docs/              # Docusaurus 站点源文件
```

### 3.1 单个能力包的形态

每个能力包是标准 RN 原生模块包，同一包内包含 JS API 与三端实现：

```
packages/network/
  src/              # TS API 与 Codegen spec
  android/          # 发布为 AAR
  ios/              # 发布为 Pod / SPM
  harmony/          # 发布为 HAR
  package.json      # 声明依赖、peerDependencies（react、react-native）
  README.md         # 接入说明与 API 概览
```

- 公开 API 只从 `src/index.ts` 导出；未导出的内容视为内部实现，可随时变更。
- 原生代码使用包自己的命名空间（如 `com.foundation.network`、`FoundationNetwork`），不放在宿主工程中。

### 3.2 交付渠道

| 产物 | 渠道 |
|---|---|
| JS 包 | npm 私有源 |
| Android | Maven 私有源（AAR） |
| iOS | CocoaPods / SPM 私有源 |
| HarmonyOS | ohpm 私有源（HAR） |
| C++ 核心 | 作为各端原生产物的内嵌依赖，不单独对业务方发布 |

### 3.3 业务 App 的形态

`foundation create-app` 生成薄壳工程：

```
my-app/
  app.config.ts     # 应用身份、启用的能力、模块源、环境
  src/              # 业务代码与内置模块
  modules/          # 可动态下发的业务模块
  android/ ios/ harmony/   # 由 config-plugins 生成，尽量不手改
  package.json      # 依赖 @foundation/* 的具体版本
```

业务方在 `app.config.ts` 声明所需能力，config-plugins 负责权限、entitlement、Gradle/Podfile/oh-package 等原生配置。

## 4. 共享 C++ 核心

范围（只放与平台无关、要求三端一致的逻辑）：

- 安全存储的数据格式、加密封装（平台密钥库通过接口注入）
- 模块包的哈希与签名校验
- 安装事务：暂存、原子提交、回退、崩溃后恢复
- 下载完整性校验与断点续传状态
- 需要跨端一致的状态机（如模块健康确认）

不放入核心：UI、平台网络栈、平台权限、系统集成。

要求：CMake 单独构建；单元测试 + 模糊测试 + ASan/UBSan 在 CI 中运行；对外只暴露稳定的 C ABI 或窄 C++ 接口，三端绑定（JNI / ObjC++ / NAPI）保持薄。

## 5. 动态模块

### 5.1 模块格式与加载

- 三端同一种 bundle 格式与加载器（选型见 [ADR 0003](adr/0003-unified-module-format.md)）。
- React、React Native 与 `@foundation/*` 由宿主提供，模块不打包这些依赖。

### 5.2 模块清单

```json
{
  "moduleId": "playlet.player",
  "version": "1.4.0",
  "sdkRange": "^2.0.0",
  "runtimeRange": "rn-0.84/foundation-2",
  "capabilities": ["network", "image", "secure-store"],
  "entry": "index.bundle",
  "files": [{ "path": "index.bundle", "sha256": "…", "size": 123456 }],
  "signature": { "keyId": "…", "alg": "ES256", "value": "…" }
}
```

### 5.3 生命周期

```
拉取发布策略 → 兼容性筛选 → 下载 → 哈希/签名校验 → 原子安装
   → 首次运行 → 健康确认 ─成功→ 标记为可用版本
                          └失败→ 回退到上一个可用版本并上报
```

- 兼容性由服务端筛选、客户端复核：宿主声明运行时 ID（原生能力集合 + RN 版本 + SDK 主版本），模块声明所需范围。
- 签名密钥支持轮换：客户端内置可信公钥集合，按 `keyId` 选择。

## 6. 能力分级

| 级别 | 适用 | 实现标准 |
|---|---|---|
| A 关键 | 凭证、密钥、模块安装 | C++ 核心、原子事务、崩溃恢复测试、模糊测试 |
| B 重要 | 配置、会话状态、离线上报队列 | 持久化 + 有限重试，常规故障测试 |
| C 一般 | 深链、日志缓冲、图片缓存 | 成熟库 + 基本单元测试 |

每个能力包在 README 中标注级别。提升级别需要 ADR。

## 7. 技术选型

| 领域 | 选择 | 说明 |
|---|---|---|
| RN | RNOH 支持的最新稳定版，三端统一 | 见 [ADR 0005](adr/0005-rn-version-policy.md) |
| 语言 | TypeScript / Kotlin / Swift / ArkTS / C++17 | |
| 网络 | JS 统一封装，原生用 OkHttp / URLSession / RCP | |
| KV | MMKV | |
| 结构化存储 | SQLite（op-sqlite 或同类） | |
| 安全存储 | C++ 核心 + Keystore / Keychain / HUKS | A 级 |
| 图片 | 成熟图片库，鸿蒙单独适配 | |
| 导航 | React Navigation | |
| 云端语言 | Node.js（TypeScript） | 与现有服务一致 |
| 云端存储 | PostgreSQL + 对象存储 | 替代单机 SQLite |
| 云端鉴权 | OIDC（如 Keycloak） | 不自研账号体系 |
| 遥测/崩溃 | 先接入 Sentry 自部署，按需自研 | |
| 管理后台 | 成熟 UI 框架 | 替代手写页面 |

## 8. 工程化

- **CI**：每个 PR 运行 lint、类型检查、JS 单测、C++ 单测与 sanitizer、三端构建；主干每晚运行模拟器 E2E；发版前运行真机矩阵（可用云真机）。
- **缓存**：Gradle、CocoaPods、DerivedData 使用共享或远程缓存（[ADR 0006](adr/0006-build-cache-and-evidence.md)）。
- **故障注入**：断电、杀进程、磁盘满等用例写成自动化测试，定期运行，不依赖人工证据包。
- **代码规范**：Prettier、ESLint、ktlint、SwiftLint、clang-format 强制执行，pre-commit 检查；禁止压缩成单行的源码；命名不使用内部批次代号。
- **版本**：语义化版本；破坏性变更必须附迁移说明；同一主版本内保持 API 与模块清单兼容。

## 9. 文档体系

| 读者 | 内容 | 位置 |
|---|---|---|
| 接入方 | 快速开始、能力目录、API 参考（TypeDoc 生成）、模块开发、升级指南 | Docusaurus 站点 |
| 基座开发者 | 架构、ADR、贡献规范、发布流程 | `docs/` |
| 所有人 | CHANGELOG（Changesets 生成） | 各包与站点 |
| 质量 | CI 报告、发版检查单 | CI 系统 |

README 只描述当前状态与入口链接，不记录历史截点。
