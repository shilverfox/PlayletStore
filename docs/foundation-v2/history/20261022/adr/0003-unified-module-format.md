# ADR 0003：三端统一动态模块格式与加载协议

状态：提议（选型待阶段 0 验证）　日期：2026-10-22

## 背景

当前 Android/iOS 使用 Re.Pack（rspack + Module Federation，见 `apps/mobile/rspack.config.mjs`），HarmonyOS 使用基于华为 RNOH MultiBundle 示例的 Metro 拆包（`apps/harmony/metro.modules.config.js`）。同一业务模块需两套构建、产出两种格式，加载、共享依赖与版本协商规则不一致。鸿蒙工程独立安装依赖，RN 版本（0.84.1）也与移动端（0.84.0）不同。

动态模块是基座的核心能力，三端不一致会持续放大开发、测试和发布成本。

## 决策

1. 三端使用同一种模块 bundle 格式、同一份模块清单规范（`module-contracts`）、同一套加载与回退状态机。
2. 阶段 0 进行两项技术验证，按结果二选一：
   - **方案 A：Re.Pack / Module Federation 三端统一**。前提是在 RNOH 上完成加载、共享依赖、热更新与 Release 构建验证。
   - **方案 B：Metro 拆包 + 自研轻量加载器三端统一**。宿主预置公共 bundle，模块 bundle 通过加载器按清单注册。
3. 判定标准：RNOH 上可用性、Release 包体积与启动耗时、共享依赖隔离能力、维护成本、社区活跃度。优先选择三端都能稳定运行且更简单的方案。
4. React、React Native、`@foundation/*` 由宿主提供，模块不打包。

## 影响

- 正面：模块一次构建三端可用（按平台产出不同 bundle 但格式和协议一致）；发布服务与客户端只需一套规则。
- 负面：需要迁移现有一侧的构建链路；若选方案 B，需自研并维护加载器。
- 验证结果出来后，本 ADR 更新为"接受"并记录所选方案与数据。
