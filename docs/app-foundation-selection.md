> 本文为早期调研记录。完整基础能力选型与后续修正请阅读 [完整 App 基座报告](full-platform-selection.md)；其中不会以多 bundle 单项替代平台选型。

# App 最小基座：开源选型初评

调研日期：2026-10-12。状态：文档与公开源码初评，尚未进行双端构建验证。

后续扩大 GitHub 检索已形成 [仓库核验报告](./github-platform-research.md)。其中纳入 Nebula、Electrode Native 与 OTA 控制面候选，取代本文此前的优先推荐；本文保留为需求范围与初评记录。

## 范围修订：多 bundle 与发布系统为必选项

用户明确要求将多 bundle、模块管理和发布 CI 纳入选型。下文原 Expo 首选建议只适用于单 bundle 基座，现已被此范围修订取代。

新的首选验证候选是 RN Community 原生宿主 + Re.Pack/Rspack + Module Federation。Expo SDK 可按需用于设备能力；Expo 默认 Metro 构建流程、expo-updates 与 Re.Pack 的组合不可未经验证假定兼容。

多 bundle 是已有成熟工具与实践的架构方向，但不等于打包工具自带完整发布管理平台。需分别评估：

| 层次 | 必选检查项 |
| --- | --- |
| 原生宿主 | Android/iOS、RN 新架构、Hermes、原生模块能力契约 |
| 构建与加载 | 主 bundle 与远程模块独立构建、共享依赖、按需加载、预加载、缓存 |
| 模块管理 | 模块标识、入口、版本、宿主兼容范围、依赖、路由、错误与生命周期边界 |
| 发布管理 | 不可变产物、环境与渠道、发布清单、灰度分组、回滚、审计与并发发布一致性 |
| CI/CD | 变更识别、契约检查、双平台打包、产物校验与签名、上传、测试与晋级 |
| 运行保障 | 断网冷启动、内置兜底、失败恢复、版本组合监控、source map 关联 |

发布管理系统需要比较开源、自建和托管方案的覆盖边界。GitHub Actions/GitLab CI/Jenkins 属于执行编排候选，不能代替客户端模块管理和发布控制面。Re.Pack 不等于完整模块发布后台。

最小原型应包含一个宿主和两个业务模块：只升级模块 A，确认模块 B 不变；验证断网启动、下载失败、兼容性拒绝和回滚；验证 CI 从提交到产物及测试环境发布的链路。模块在相同 JS runtime 中共享执行时，不默认拥有沙箱隔离，也不能假定已加载代码可以任意卸载或无感切换版本。

新增官方参考：

- Re.Pack：https://re-pack.dev/
- Re.Pack 5 与 Module Federation：https://www.callstack.com/blog/announcing-re-pack-5-with-rspack-module-federation
- Host/MiniApp 官方示例教程：https://www.callstack.com/blog/step-by-step-guide-to-super-app-development
- Re.Pack 预加载与缓存：https://www.callstack.com/blog/new-in-re-pack-5-1

## 目标与边界

建设可复用的 Android/iOS React Native 最小项目基座。交付包括双端工程生成与构建方式、TypeScript 开发约定、导航、网络、存储、配置、原生扩展示例、质量检查与文档。

登录、支付、视频、广告、推送及远程更新不进入首版默认依赖。它们作为后续能力接入；不预建复杂插件系统。Web、桌面、鸿蒙不在当前范围。

## 候选比较

| 候选 | 类型 | 价值 | 代价 | 判断 |
| --- | --- | --- | --- | --- |
| Expo + Development Build + Prebuild | RN 框架与工具链 | SDK 版本协同、开发客户端、原生生成、模块开发、本地构建 | 需要遵循 SDK 版本组合；CNG 自定义必须可重建 | 首选验证 |
| RN Community CLI + Community Template | 基础工程生成工具与模板 | 原生工程直接掌控、起点精简 | 自行组合基础库和维护双端工程 | 原生需求较重时的备选 |
| Ignite | 基于 RN/Expo 的完整模板 | 导航、组件、主题、国际化、调试、测试和生成器可参考 | 默认依赖及示例范围更大，裁剪后仍需自己维护 | 参考工程实践，不整套引入 |
| TheCodingMachine RN Boilerplate | 第三方应用模板 | 应用分层与基础库组合可参考 | 模板约定和版本维护需要额外核验 | 次级参考 |

以上是针对本项目最小范围的工程判断，不代表性能排名。Expo 和 Ignite 不是完全独立的底层方案，当前 Ignite 模板使用 Expo。

## 推荐路线

以 Expo 官方 TypeScript 工程为起点，使用 Development Build，允许本地 Android Studio/Xcode 构建。EAS 云服务作为可选交付工具，不作为运行与本地构建的必要条件。

首选 CNG：app config、config plugins 和本地原生模块作为可维护源，android/ios 作为生成产物。避免在生成目录中保存不可重建的手动修改。

若原生验证发现大量直接修改宿主工程的需求，再考虑提交并直接维护 android/ios，或采用 Community CLI。使用 Expo SDK 与直接维护原生工程并不互斥；直接维护后不应随意用 prebuild --clean 覆盖修改。

版本使用实施时确认的稳定 Expo SDK 及其兼容 RN/React 组合，固定依赖并提交锁文件，不独立追逐各包最新版。

## 最小能力清单

| 层次 | 首版范围 |
| --- | --- |
| 开发框架 | TypeScript 严格检查、简单目录约定、统一导入 |
| 页面 | 一套路由、两页示例、安全区、返回、键盘和基础主题 |
| 数据 | 请求超时与取消、错误映射、普通存储与敏感存储分离 |
| 配置 | 开发/测试/生产配置、应用标识、版本号；客户端配置不承载服务端秘密 |
| 双端能力 | 生命周期、链接打开、必要权限状态处理、设备/应用基础信息 |
| 原生扩展 | Kotlin/Swift 本地模块示例，覆盖异步返回、事件和错误 |
| 质量 | TypeScript、Lint、关键行为测试、基本错误边界和日志入口 |
| 构建 | Android/iOS 开发与 Release 构建文档、CI 基础检查 |

路由、状态与存储库在原型阶段单独核验版本和依赖。只选择一套路由；局部状态优先 React，跨页面状态按示例需要引入轻量库。请求缓存框架、动画框架和 UI 组件库不因模板自带而默认引入。

## 双端验证与最终选型门槛

1. 锁定 SDK/RN/React 与工具链版本，运行依赖兼容检查。
2. Android 与 iOS 分别安装启动，确认导航、返回、安全区与键盘行为。
3. 验证网络成功、超时、取消、断网失败；存储重启后仍可读取。
4. RN 调用 Kotlin/Swift 自定义模块，验证异步结果、事件及失败路径。
5. 清理并重新生成原生工程，确认配置和本地模块仍存在且可构建。
6. 分别生成不依赖 Metro 的 Release 产物并启动；模拟器验证不能代替真机验证。
7. 更换应用名与双端标识，确认基座可以用于第二个项目。

最终记录每项通过/失败、设备与工具链版本、构建产物和证据。当前未执行以上验证，不能声称已支持具体原生 SDK 或已完成双端验收。

## 新架构与许可证

Expo 文档说明 SDK 55 起仅支持 RN 新架构，Expo Modules API 模块默认支持新架构。第三方库仍需要针对所选版本验证，不能由模板能够启动推断所有原生 SDK 都兼容。

Expo、Community Template 和 Ignite 仓库提供 MIT 许可证。模板根许可证不替代其依赖和附带资源的许可核查；实际纳入哪些包后再形成依赖许可清单。

## 官方来源

- Expo Development Builds：https://docs.expo.dev/develop/development-builds/introduction/
- Expo CNG：https://docs.expo.dev/workflow/continuous-native-generation/
- Expo Modules API：https://docs.expo.dev/modules/overview/
- Expo 新架构：https://docs.expo.dev/guides/new-architecture/
- RN Community CLI 官方入门：https://reactnative.dev/docs/getting-started-without-a-framework
- Community Template：https://github.com/react-native-community/template
- Ignite：https://github.com/infinitered/ignite
- Ignite 模板依赖：https://github.com/infinitered/ignite/blob/master/boilerplate/package.json
- TheCodingMachine：https://github.com/thecodingmachine/react-native-boilerplate
- Expo 许可证：https://github.com/expo/expo/blob/main/LICENSE
- Community Template 许可证：https://github.com/react-native-community/template/blob/main/LICENSE
- Ignite 许可证：https://github.com/infinitered/ignite/blob/master/LICENSE
