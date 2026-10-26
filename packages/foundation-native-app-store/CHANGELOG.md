# Changelog

## 0.1.0-next.0

- 从宿主迁出 AppStore 原生 opener 与策略，保留既有请求／回执、渠道约束、平台错误顺序及系统调用方式。
- 增加可信原生配置快照、默认空 catalog、深拷贝与冻结；不提供 JS catalog setter。
- Harmony 使用 canonical Lifecycle 的真实 context／stage／page 准入，明确区别于旧 Ability 名称判断。
- 仅交付原生 opener；私有 Upgrade／Config 的策略管理与 JS validator 不复制到此包。构建、依赖消费与 OS 行为分别验收。
