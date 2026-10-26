# 自研维护责任与替代评估库存

状态：2026-10-24 静态调查。此表是决策输入，不是替换批准。用户要求暂不部署长期包源与独立 runner，相关部署不在本轮执行。负责人姓名、实际值班负担和人天成本目前缺实测，不能用代码量估算。

## 维护边界

| 组件／真实入口                                                                                                                                                     | 自研责任与依赖                                                                                                                                                | 应保留的基座契约                                                   | 候选动作／需要测量                                                                                                                                                         | 责任与成本状态                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| [NetworkClient](../../packages/foundation-network/src/index.ts)、[Native network](../../packages/foundation-native-network/src/index.ts)                           | JS 负责 auth snapshot/refresh、作用域取消、deadline、重试/诊断；native transport 平台适配。宿主已声明 ky，见 [mobile package](../../apps/mobile/package.json) | request ownership、旧账户取消、幂等/重试边界、错误码与事件不变     | 先将 ky 接入为可选 transport，关闭双方重复重试；跑 [network tests](../../packages/foundation-network/network.test.ts)，测取消迟到、错误兼容、下载流、调试诊断成本          | 建议归客户端平台；实名负责人待指定。维护工时、缺陷频率、三端 ky 适配工时待实测 |
| [Observability](../../packages/foundation-observability/src/index.ts)、[Telemetry API](../../services/telemetry-api/service.mjs)                                   | 自研有界 outbox、redaction、ACK 与符号/事件服务；不是简单 console 包装                                                                                        | 隐私脱敏、ACK 后删、退出隔离、离线恢复与 source-map/build identity | 评估 OpenTelemetry exporter/Collector 作为传输后端，保留本地隐私和 outbox；先单向适配，禁止假定 SDK 自动满足 RN/RNOH                                                       | 建议客户端平台+服务运维；实名与服务 SLO、磁盘/上传成本待测                     |
| [Release API](../../services/release-api/service.mjs)、[Store](../../services/release-api/store.mjs)、[S3 adapter](../../services/release-api/s3-store.mjs)        | 自研发布/渠道/兼容/不可变产物与审计；已有不同存储 adapter                                                                                                     | 自部署、授权隔离、签名、灰度/回滚、不可变版本和可追溯产物          | 通用持久化、鉴权和 blob 服务评估替换；发布判定与安装状态机继续明确归平台。先依据 [service tests](../../services/release-api/service.test.mjs) 做接口对等验证，非全服务重写 | 建议发布平台+运维；备份恢复成本、审计与权限负责人、容量待实测                  |
| [Release console](../../apps/release-console/app.mjs)、[API](../../apps/release-console/api.mjs)                                                                   | 自研管理 UI 与分页/权限操作流程                                                                                                                               | 服务端权限、审计与危险操作结果可观察，不依赖页面隐藏提供权限       | 先列页面/表格/表单与维护缺陷，再决定通用 UI 组件库；本轮没有选定后台框架，避免先换栈再找收益                                                                               | 建议发布平台；改一条发布流程与新增一页的真实耗时待测                           |
| [Session V2](../../packages/foundation-session/src/fenced-v2.ts)、[Security](../../packages/foundation-security/src/index.ts)                                      | 身份切换屏障、密钥/秘密存储和平台生命周期                                                                                                                     | 防跨账户、代际、超时未知结果不重发、旧数据读取与 fail closed       | 暂不优先替换；先形成独立原生库、契约/故障向量。普通 secure-storage wrapper 不能自动替代 durable Session 协调                                                               | 建议安全/身份能力维护人；实名、安全审查与恢复维护成本待测                      |
| [Module runtime](../../packages/foundation-module-runtime/src/index.ts)、[manifest validation](../../packages/foundation-module-runtime/src/portable-validator.ts) | 自研安装/选择/健康与回退，构建器另属 tooling                                                                                                                  | 跨平台同协议、不同合法产物、签名/兼容/恢复                         | 优先统一协议向量，再比较共享纯逻辑收益；已有 Re.Pack 等不自动承担 native state、Boot 与可信发布                                                                            | 建议模块运行时团队；平台故障、升级适配与维护工时待测                           |
| [Delivery tools](../../tools/delivery/catalog.mjs)、[native consumer](../../tools/native-consumer/generate.mjs)、[CLI](../../tools/cli/src/index.mjs)              | package 边界、打包 allowlist、API baseline 与薄壳生成                                                                                                         | 不复制核心实现、版本依赖、实际消费可升级                           | 保持 npm 原生 pack/install 语义；模板只保留宿主注册与配置。协议规则尽量复用一次，避免生成器维护第二套实现                                                                  | 建议 SDK delivery；实名、每次 RN/RNOH 升级模板维护时间待测                     |
| [Debug API](../../services/debug-api/service.mjs)、[DebugHost](../../apps/mobile/src/foundation/DebugHost.tsx)                                                     | 扫码会话、身份/期限验证与实际模块运行                                                                                                                         | debug/release 边界、过期/撤销、链接隐私、执行错误可诊断            | 测量通用鉴权/会话存储替代成本；扫码模块任务语义保留，不以通用 deep link 库等价替换                                                                                         | 建议开发工具维护；实名、运维/排障工时待测                                      |

## 已核对的官方候选资料

2026-10-24 查阅官方项目文档，以下仅证明功能方向，不证明三端适配或本项目契约已通过。

- [Ky 官方仓库](https://github.com/sindresorhus/ky)：基于 Fetch 的 HTTP client，提供 hooks/retry/timeout 等；要验证 RN/RNOH fetch、取消与自定义 transport 对接，不能与 Foundation 重试叠加。移动宿主已声明依赖，但尚不能由依赖存在推导 NetworkClient 已使用它。
- [OpenTelemetry JavaScript 官方文档](https://opentelemetry.io/docs/languages/js/)：提供 JS instrumentation/telemetry 体系。RN 与 Harmony 的适配、日志稳定性、bundle 成本、本地持久 ACK/隐私并非此页面可直接证明；先做 exporter 实验，再决定是否引入。

本轮没有为管理 UI 或身份提供商指定候选；缺业务部署、权限与组织现状，先调查现有可复用组件。任何候选均必须可自部署，托管版不能作为唯一交付路径。

## 对比实验记录格式

每个试点必须记录：负责人、观察窗口、历史故障/维护时间原始记录、原实现/候选依赖锁、公开契约用例、三端限制、安装包差异、迁移/数据回退方案、实际改动与排障时间。人天只记录真实观测与估算区间的依据。

退出条件：一个候选通过相同契约与实际消费者场景，减少的长期责任大于引入/迁移责任，旧实现可安全恢复，才切换默认路径。未达条件维持原实现。通用组件替换不能删除安全隔离、恢复事实和自部署能力。

与 [风险矩阵](./reliability-risk-matrix.md)、[补丁与支持范围](./support-and-patches.md) 联动；文档完成不代表第 5/6 项生产重构与成本收益验证完成。
