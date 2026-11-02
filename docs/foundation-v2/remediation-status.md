# 十项整改状态

更新：2026-11-03。**本轮功能整改与约定验收已完成，R27 SDK 已封存。Android 六阶段、默认全库回归及所选原生专项通过；既有 iOS／三端诊断保持各自构建的资格范围。** GUI 观测约 401 秒、最终冷启约 529 秒，分钟级延迟仍未获得性能 SLO 资格。

## 当前交付与运行

| 范围 | 当前事实 | 验收边界 |
| --- | --- | --- |
| 源码与版本 | 核心清理修复与 CLI 坐标修复已提交 `26d7fee`；R27 候选 43 包／931 成员逐字节核对，9 个新坐标／34 包原样复用；Node24 持久安装 | R27 仓库外消费、Android 六阶段和最终下载封存完成；旧 R21 归档保持不变 |
| Android Debug | R27 A6 真扫码／10 文件验签／render／原生健康通过；唯一 GUI tap→ready／idle 实际观测 401.116 秒，同 PID、无重启或期限调整。Debug／Network 各一次 changed／WAL，63 个 fixed root 全部返回，最大 Store 32.845 秒 | R24／R25 timeout 失败保留；R26 单次成功不代替修复。本轮 B 部分下载取消、同产物 fresh session 健康、正常冷启安全恢复通过；分钟级延迟仍未授予性能资格 |
| iOS OTA | R23 同二进制通过双模块 QA、G4 正常 OTA；1.0.13 真故障后经真实发布 API 回滚 G6 到 1.0.12，原生 ACK、后台失败／健康唯一记录和 outbox 清空均通过 | G5 失败事件在回滚冷启动自然补报，未声称同轮即时后台 ACK、自动 UI 回退或 R25 新运行时通过 |
| C32 Android | 真 Java 崩溃、watchdog 卡顿、OS native tombstone；原 build 归属、ACK／clear／重启、实际 HTTP 与 LLVM 一致源码定位通过 | API30 起有退出历史、API31 起有 native trace；更早版本明确不可用；watchdog 不是 OS ANR |
| C32 iOS | 官方可获取 PL 1.12.0 的 host-owned reporter 真崩溃／重启／ACK通过；真实 dSYM／HTTP／SQLite 重启符号定位与 atos 一致 | 默认关闭；host-owned raw spool 与 SDK 白名单队列分开；MetricKit API 接入完成，实际 OS 投递未观测 |
| C32 Harmony | API23 真崩溃、冻结、A→B 原始归属、ACK／clear 后再次捕获；实际 ELF／HTTP 定位通过；HAR 与公开 C++ 头实际编译通过 | 原生 HAP，未声称 RN C++ 运行；0770 私有 App 组和持久 watcher ID 规则已文档化 |
| 独立消费 | 43 个冻结包在两个仓库外消费者安装／运行／类型及身份检查通过，行为回归542项通过；NativeConsumer37／SDK-only CLI2 冻结 tar 实际安装／bin 生成与 BOM 匹配；Native0包外Android AAR／iOS Core、Core+PL及API链接／Harmony HAR通过 | 编译与OS运行分别记录；宿主统一JVM17，当前Xcode下可选PL target使用iOS15.1 |

## 十项整改

| # | 整改项 | 已落地内容 |
| --- | --- | --- |
| 1 | 版本依赖交付 | 独立包、精确依赖闭包、不可变 tar、外仓消费者；生成器选择与 BOM 一致，不复制核心实现 |
| 2 | 独立原生能力 | 宿主保留初始化／配置／胶水；能力库独立编译；旧入口退出条件见[宿主清理](native-host-retirement.md) |
| 3 | 统一模块协议 | Manifest、兼容、下载／验签／安装、健康与回退合同；平台产物允许不同，支持范围分别登记 |
| 4 | 跨端一致性 | 共享测试向量、公开桥基线、真实平台专项；不将源码编译冒充设备行为 |
| 5 | 可靠性复杂度 | [需求／故障／保证映射](reliability-risk-matrix.md)保留；当前优化保持密钥、WAL、动态授权和原截止 |
| 6 | 自研维护边界 | [维护库存](maintenance-inventory.md)；采集优先平台 API 与成熟 PL／protobuf／dump_syms，未自写 signal handler |
| 7 | 产品／调试边界 | 发布白名单排除测试／探针／设备产物，调试通过独立入口与构建变体接入 |
| 8 | 版本与补丁 | API／BOM／锁、支持组合、补丁用途和退出条件；旧坐标不重发不同字节 |
| 9 | 工程化 | Git 分项提交、统一测试清单／JUnit、CI 定义、不可变档案校验；未部署项单列 |
| 10 | 接入文档 | [快速开始](quick-start.md)、[BOM](BOM.md)、[升级排障](upgrade-and-troubleshooting.md)及能力包 README；本页不再堆迭代流水 |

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

长期自部署包源／远端 CI runner 按用户要求暂不部署。真实业务认证、生产签名／商店、物理设备与 MetricKit OS 投递资格分别记录，不能由本轮受控模拟器结果代替。

当前证据和复现入口统一见[测试报告](testing-report.md)。历史阶段叙述保留在 Git 历史（例如 `git show 3712698:docs/foundation-v2/remediation-status.md`）及[历史目录](../history/)，不作为当前通过凭据。
