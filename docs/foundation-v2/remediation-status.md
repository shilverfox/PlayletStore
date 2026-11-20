# 十项整改状态

更新：2026-11-03。**本轮功能整改与约定验收已完成，R27 SDK 已封存。Android 六阶段、默认全库回归及所选原生专项通过；既有 iOS／三端诊断保持各自构建的资格范围。** GUI 观测约 401 秒、最终冷启约 529 秒，分钟级延迟仍未获得性能 SLO 资格。

## 当前交付与运行

| 范围          | 当前事实                                                                                                                                                                                                                    | 验收边界                                                                                                                                            |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 源码与版本    | 核心清理修复与 CLI 坐标修复已提交 `26d7fee`；R27 候选 43 包／931 成员逐字节核对，9 个新坐标／34 包原样复用；Node24 持久安装                                                                                                 | R27 仓库外消费、Android 六阶段和最终下载封存完成；旧 R21 归档保持不变                                                                               |
| Android Debug | R27 A6 真扫码／10 文件验签／render／原生健康通过；唯一 GUI tap→ready／idle 实际观测 401.116 秒，同 PID、无重启或期限调整。Debug／Network 各一次 changed／WAL，63 个 fixed root 全部返回，最大 Store 32.845 秒               | R24／R25 timeout 失败保留；R26 单次成功不代替修复。本轮 B 部分下载取消、同产物 fresh session 健康、正常冷启安全恢复通过；分钟级延迟仍未授予性能资格 |
| iOS OTA       | R23 同二进制通过双模块 QA、G4 正常 OTA；1.0.13 真故障后经真实发布 API 回滚 G6 到 1.0.12，原生 ACK、后台失败／健康唯一记录和 outbox 清空均通过                                                                               | G5 失败事件在回滚冷启动自然补报，未声称同轮即时后台 ACK、自动 UI 回退或 R25 新运行时通过                                                            |
| C32 Android   | 真 Java 崩溃、watchdog 卡顿、OS native tombstone；原 build 归属、ACK／clear／重启、实际 HTTP 与 LLVM 一致源码定位通过                                                                                                       | API30 起有退出历史、API31 起有 native trace；更早版本明确不可用；watchdog 不是 OS ANR                                                               |
| C32 iOS       | 官方可获取 PL 1.12.0 的 host-owned reporter 真崩溃／重启／ACK通过；真实 dSYM／HTTP／SQLite 重启符号定位与 atos 一致                                                                                                         | 默认关闭；host-owned raw spool 与 SDK 白名单队列分开；MetricKit API 接入完成，实际 OS 投递未观测                                                    |
| C32 Harmony   | API23 真崩溃、冻结、A→B 原始归属、ACK／clear 后再次捕获；实际 ELF／HTTP 定位通过；HAR 与公开 C++ 头实际编译通过                                                                                                             | 原生 HAP，未声称 RN C++ 运行；0770 私有 App 组和持久 watcher ID 规则已文档化                                                                        |
| 独立消费      | 43 个冻结包在两个仓库外消费者安装／运行／类型及身份检查通过，行为回归542项通过；NativeConsumer37／SDK-only CLI2 冻结 tar 实际安装／bin 生成与 BOM 匹配；Native0包外Android AAR／iOS Core、Core+PL及API链接／Harmony HAR通过 | 编译与OS运行分别记录；宿主统一JVM17，当前Xcode下可选PL target使用iOS15.1                                                                            |

## 十项整改

| #   | 整改项         | 已落地内容                                                                                                               |
| --- | -------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 1   | 版本依赖交付   | 独立包、精确依赖闭包、不可变 tar、外仓消费者；生成器选择与 BOM 一致，不复制核心实现                                      |
| 2   | 独立原生能力   | 宿主保留初始化／配置／胶水；能力库独立编译；旧入口退出条件见[宿主清理](native-host-retirement.md)                        |
| 3   | 统一模块协议   | Manifest、兼容、下载／验签／安装、健康与回退合同；平台产物允许不同，支持范围分别登记                                     |
| 4   | 跨端一致性     | 共享测试向量、公开桥基线、真实平台专项；不将源码编译冒充设备行为                                                         |
| 5   | 可靠性复杂度   | [需求／故障／保证映射](reliability-risk-matrix.md)保留；当前优化保持密钥、WAL、动态授权和原截止                          |
| 6   | 自研维护边界   | [维护库存](maintenance-inventory.md)；采集优先平台 API 与成熟 PL／protobuf／dump_syms，未自写 signal handler             |
| 7   | 产品／调试边界 | 发布白名单排除测试／探针／设备产物，调试通过独立入口与构建变体接入                                                       |
| 8   | 版本与补丁     | API／BOM／锁、支持组合、补丁用途和退出条件；旧坐标不重发不同字节                                                         |
| 9   | 工程化         | Git 分项提交、统一测试清单／JUnit、CI 定义、不可变档案校验；未部署项单列                                                 |
| 10  | 接入文档       | [快速开始](quick-start.md)、[BOM](BOM.md)、[升级排障](upgrade-and-troubleshooting.md)及能力包 README；本页不再堆迭代流水 |

当前候选保留物理清理、完整 head CAS、容量和原期限，复用既有 cleanup fact 一次发布，并增加提交后读回。Debug 4 项测试（含 26 个清理场景）、HTTP 23 项、Network 28 个场景通过；JVM 中 Session 发布／Android fsync 使用明确模型，不代替 OS 或性能验证。SDK-only CLI 改为消费独立精确版本，10 项测试通过；43 包 build／公开契约／BOM 检查通过。全库首轮 30 个失败已修复；默认最终回归实际 exit0：2546 条 testcase 记录、0 失败、152 显式跳过，Python 三文件通过。实际原生输入与语言检查独立登记和执行，不将跳过计为原生通过。

## 完成 checklist

- [x] iOS 正常 OTA、真实故障／控制面回滚、outbox 闭环。
- [x] Android A／B 健康运行与 active Debug 状态冷启后的安全恢复；冷启不自动重放旧调试代码。
- [x] 三端 C32 原生故障采集与自部署符号服务实际链路，平台差异明确记录。
- [x] 新包进入真实 npm workspace、公开 API／BOM／测试入口和发布白名单。
- [x] Android R27 A6 实际扫码／签名库存／健康及同进程 GUI 重载。
- [x] Android R27 B 部分下载取消／健康／安全冷启验收。
- [x] 清理后重建真实输入，全库默认回归最终通过；原生输入／语言专项独立通过，Node-only CI 资格边界已修正。
- [x] R26 的 43 包冻结消费、Network 升降级、Native0 三端包外编译。
- [x] R27 冻结包仓库外消费与两种实际 tar CLI 默认生成验收。
- [x] [R27 最终下载归档](../../releases/foundation-sdk-20261102-candidate-r27/release.json)与当前接入说明收口。
- [x] 当前批次纳入留存门禁；精确重复归档硬链合并，路径／字节保留；无范围依据的二进制不删除。

## 2026-11-20 三端开源整合与架构整改进展（P0–P2 软件层）

详表与验收边界见[三端开源整改基线](tri-platform-open-rectification.md)。

| 阶段                                  | 已落地软件交付                                                                                                                                                                                                                                                                                                                                                                    | 已观测验证                                                                                                                                                                                                                                                                                                                 | 仍未勾选 / 前置条件                                                                                                                                                                          |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0 工具／打包／诊断／网络试点         | `tools/native-format/format.py` 作用域修复；`packages/foundation-ui/package.json` 可选 peer 声明；`foundation.packages.json` / `foundation.bom.json` 更新；`apps/mobile/jest.config.js` React 去重与 `@callstack/repack` / `ky` transform 配置；`FoundationDebugModule.kt` `DebugTask` 准入与 `ImageDiagnostics.tsx` Portable Token 视图；`foundation-ky.ts` + `instance.ts` shim | `tools/native-format/format.test.mjs` (2/2)、`npm run delivery:check`（43 包）与 `npm run delivery:bom` 在 Node `v25.9.0` 通过；`apps/mobile` `npx jest`（7 套件 / 36 测试，含 `foundation-ky.test.ts`）与 `npx tsc --noEmit` 通过                                                                                         | `tools/with-node24.sh` 需本机安装 Node `24.19.0` 工具链（当前提示 `Persistent Node runtime missing`）；`FoundationDebugModule.kt` 与 Session Lite Kotlin 改动需 Gradle / JVM 17 与真机重验   |
| P1 业务域 Session 绑定                | `useUser.ts` 与 `userService.ts`（`createUserServices`）绑定 `HostContext` Session `resources()` → `createBusinessKyClient`，无 Session 时 fail-closed 并在 `scopeKey` 切换时取消查询（`UserServices.fetchOne` 无显式 `client` 回退保留至 P3 退出）                                                                                                                               | `useUser.test.tsx`、`Example.test.tsx` 在 Jest 通过；上述文件 `eslint` / `prettier` / `tsc` 0 错误                                                                                                                                                                                                                         | `packages/foundation-network/network.test.ts` 需非沙箱环回 TCP（当前沙箱内 20/22 报 `connect EPERM 127.0.0.1`）；Android/iOS RN `0.84.0` 与 Harmony RNOH `0.84.4` 真机 `fetch` 矩阵未执行    |
| P2 OTLP 试点与三端 `BusinessHostView` | `otel-sink.ts`（`createOtlpLogsSink`）单向 OTLP/HTTP JSON 导出器，并接入 `ObservabilityDiagnostics.tsx`（保留默认离线探针，支持可选 `otlpEndpoint` / `sink`）；`business-host.ts`（`createBusinessHost` / `useBusinessHost`）与 `apps/harmony/HostServices.js`（`toBusinessHost`）三端 `BusinessHostView` 投影，测试已登记 `tools/delivery/test-patterns.json`                    | `otel-sink.test.ts`（6 项）、`ObservabilityDiagnostics.test.tsx`（5 项）、`business-host.test.ts`（7 项）在 Jest 通过；`apps/harmony/tooling/host-business-bridge.test.cjs` (6/6) 与 `packages/foundation-session/lite.test.ts` (8/8) 在 `node --test` 通过；全部本次新增与 P3b 改动基础文件通过 Prettier / ESLint / `tsc` | `packages/foundation-observability/observability.test.ts` 1/37 环回离线恢复用例在沙箱内返回 `retained`（需非沙箱环回 HTTP）；真机 OTLP Collector 实测与 Harmony RNOH `0.84.4` 设备运行未执行 |

### P0–P2 补充 checklist

- [x] P0 工具链与打包基线修复（`format.py`、`foundation-ui` peerDepsMeta、`foundation.packages.json` / `foundation.bom.json`、`jest.config.js`、`ImageDiagnostics.tsx`、`foundation-ky.ts`），并在 Node `v25.9.0` 下通过 `delivery:check`、`delivery:bom`、`format.test.mjs`、`apps/mobile` Jest 及 `tsc --noEmit`。
- [x] P1 `useUser` / `createUserServices` 绑定 `HostContext` Session `BusinessKyClient` 并通过 Jest (`useUser.test.tsx`、`Example.test.tsx`)、Targeted ESLint、Prettier 与 `tsc`。
- [x] P2 `otel-sink.ts` 与三端 `BusinessHostView`（`apps/mobile/src/foundation/business-host.ts` + `apps/harmony/HostServices.js`）软件契约落地，`ObservabilityDiagnostics.tsx` 接入可选 OTLP 上报并通过 `ObservabilityDiagnostics.test.tsx`（5 项）；`apps/harmony/tooling/host-business-bridge.test.cjs` 已登记至 `tools/delivery/test-patterns.json` 并通过 `node --test`（6/6）及 `testFiles()` 发现校验；全部本次新增及 P3b 改动基础文件 ESLint 清零。
- [ ] 固定版本 Node `24.19.0` 下的 `tools/with-node24.sh npm run -s delivery:check` 与全量 `delivery:test`（前置：按 `CONTRIBUTING.md` 安装 Node `24.19.0` 至 `FOUNDATION_NODE24_HOME` 或 `~/.local/share/foundation/toolchains/node-v24.19.0`）。
- [ ] 非沙箱环回网络验证：`packages/foundation-network/network.test.ts`（当前 20/22 沙箱内 `EPERM 127.0.0.1`）与 `packages/foundation-observability/observability.test.ts`（当前 1/37 环回离线恢复返回 `retained`）。
- [ ] 三端原生编译与真机／模拟器验收（前置：Android Gradle/JVM 17、Xcode iOS 15.1、Harmony DevEco/ohpm 及 Android RN `0.84.0` / iOS RN `0.84.0` / Harmony RNOH `0.84.4` 设备或模拟器与真实 OTLP Collector）。

长期自部署包源／远端 CI runner 按用户要求暂不部署。真实业务认证、生产签名／商店、物理设备与 MetricKit OS 投递资格分别记录，不能由本轮受控模拟器结果代替。

当前证据和复现入口统一见[测试报告](testing-report.md)。历史阶段叙述保留在 Git 历史（例如 `git show 3712698:docs/foundation-v2/remediation-status.md`）及[历史目录](../history/)，不作为当前通过凭据。
