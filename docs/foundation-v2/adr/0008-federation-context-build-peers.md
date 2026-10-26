# ADR 0008：Federation 构建要求由消费者上下文解析

状态：采用，2026-10-25。适用 `@foundation/federation-build@0.1.0-next.0`。

## 原因

同一包提供可在纯 Node 使用的共享策略，以及需要移动工具链的配置工厂。实测 Node24／npm11.12.1：同时登记 optional Repack 与精确 React／RN peers，普通空 Node 消费者会在 peer 求解时选取不兼容的最新 RN，导致 `ERESOLVE`。关闭锁文件或预装 RN 的验证不足以证明纯 Node 安装成立。

独立实验比较了只移除 React／RN peers，以及将四项构建要求移入显式元数据。两者均恢复普通安装；运行插件实际使用 React／RN，保留这些真实运行时 peers 更符合依赖关系。[完整实验](../../../artifacts/foundation-v2/federation-delivery/sdk-peer-diagnosis/verification-r1.json)。

## 决定

- React／RN 保留 optional peers。
- Repack、Rspack、MF enhanced／Rspack 的精确要求登记在公开 `foundationBuildPeers` 元数据。
- 工厂从这份版本表读取期望值，调用时核对消费者及 Repack 实际加载闭包；不只检查项目中未被使用的同名副本。
- 生成器显式声明这些依赖及转译所需 SWC helper；构建时安装开发依赖。
- 发布检查校验该表的精确版本、无歧义登记和静态导入闭包；真实安装、普通 npm ci、类型、编译和运行分别验收。

## 代价与边界

npm 不自动执行这四项构建要求的安装或版本门禁，消费者须显式声明，工厂承担调用时检查。版本表、实现及有效锁进入主宿主构建身份／收据。该机制是可信构建配置的版本约束，不是包完整性、原生 ABI 或任意 resolver／插件行为认证。

原草包与失败保留，最终候选使用普通安装和锁复验；未放宽为任意版本，也未使用强制忽略 peer 的方式通过验收。使用方式见[独立接入指南](../federation-build-integration.md)。
