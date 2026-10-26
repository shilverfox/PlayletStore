# ADR 0001：以版本化包交付基座

状态：提议　日期：2026-10-22

## 背景

当前 `packages/tooling/create-project.mjs` 通过复制 `apps`、`packages`、`modules` 生成新工程；28 个包均为 `0.0.0`、`private`，未声明依赖，彼此以 `../../packages/<name>/src/index.ts` 相对路径引用源码；原生能力位于宿主工程 `com.boilerplate` / `Boilerplate/` 中。

后果：生成的业务 App 与基座立即分叉，基座的缺陷修复和安全更新无法通过升级传递；原生能力无法独立版本化或按需选用。

## 决策

1. 基座以 monorepo 维护，按能力拆分为独立包，使用语义化版本，由 Changesets 统一发版。
2. 每个能力包是标准 RN 原生模块包，同时包含 JS API 与 Android / iOS / HarmonyOS 实现，原生代码使用包自己的命名空间。
3. 产物发布到私有源：npm、Maven（AAR）、CocoaPods/SPM、ohpm（HAR）。
4. `create-app` 只生成薄壳工程，基座能力通过依赖引入；原生工程配置由 config-plugins 依据 `app.config` 生成。
5. 包的公开 API 仅为 `src/index.ts` 导出的内容。

## 影响

- 正面：业务方可按版本升级；能力可按需启用；基座与业务的边界清晰。
- 负面：需要建设私有源与发版流水线；原生代码需从宿主工程迁出并改命名空间；首次迁移工作量大。
- 迁移顺序与映射见[改造计划](../migration-plan.md)。

## 备选方案

- **继续复制工程 + 手工合并**：零前期成本，但每个接入方都会持续分叉，不可接受。
- **git submodule / subtree 引入基座源码**：避免发布基础设施，但仍是源码级耦合，没有版本边界，原生工程集成也更脆弱。
