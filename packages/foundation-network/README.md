# @foundation/network

版本：`0.1.0-next.0`，第一批可安装 SDK 预发布包。

网络请求策略；传输和认证由调用方注入，原生凭证继续留在现有平台实现。

## 接入

配置组织的私有 npm 源后安装精确版本：

```sh
npm install @foundation/network@0.1.0-next.0
```

本地未发布版本使用仓库 `npm run delivery:pack` 的实际 tarball。
公开入口：`@foundation/network`；导出 JS 为 `dist/index.js`，类型为 `dist/index.d.ts`。
不支持深层引用 `src/`、`dist/` 内部文件或依赖仓库相对路径。

## API 与行为

主要导出：NetworkClient、NetworkError、createNetworkClient、createFetchTransport。完整声明见 [公开 API 基线](../../docs/foundation-v2/api/network.api.d.ts)。
现有故障回归保留在本包根目录；源码兼容入口继续供旧宿主使用。
SDK 的历史 Core 源码引用仅在构建暂存区转换为声明的版本依赖，
不改写旧宿主源码，不复制实现到业务 App；迁移后消费者使用单一已安装包身份。

## 支持与限制

- 已验证范围：Node 24 下的 JS、类型和真实 npm 包安装行为。
- 包内无 Android/iOS/HarmonyOS 宿主，不据此声称三端设备验收完成。
- 不改变当前存储格式、密钥权限、安装恢复规则或原生模块注册。
- 当前预发布包不承诺任意版本混用；使用交付清单中的同批精确版本。
- 在仓库中通过 `npm run delivery:verify` 验证；详细接入见 [快速开始](../../docs/foundation-v2/quick-start.md)。
