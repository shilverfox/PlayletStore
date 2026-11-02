# 十项整改状态

更新：2026-11-02。**尚未完成最终验收。当前剩余运行门禁是 Android GUI 重载超时：R25 修复实际复验仍失败，需要继续定位与修复；新的 SDK 归档随后收口。** 三端 C32 原生诊断已完成实际故障与符号定位验证。

## 当前交付与运行

| 范围 | 当前事实 | 验收边界 |
| --- | --- | --- |
| 源码与版本 | 分项 Git 提交；R26诊断候选43包／930成员已逐字节核对；6个新坐标／37包精确复用，Node24工具链持久安装 | R26内层包已冻结且仓库外消费通过，Android升级诊断进行中；timeout未修，未封完整验收归档，原R21下载保持不变 |
| Android Debug | R24 A3、B4 真实扫码／渲染／原生指针健康、完整 inventory 与 P256 验签通过；从 active B 正常冷启后安全回到新 Boot／realm 的 ready／idle，旧 namespace 清理通过 | R24 GUI 重载实际 `timeout`，最大 Store 锁 60.538 秒；未通过事实保留。R25 A4 真扫码／render／10文件 SHA、P256、原生健康通过，但 GUI 重载仍实际 timeout，Store 锁最长63.665秒／CPU48.601秒。B未执行，未以cold替代失败 |
| iOS OTA | R23 同二进制通过双模块 QA、G4 正常 OTA；1.0.13 真故障后经真实发布 API 回滚 G6 到 1.0.12，原生 ACK、后台失败／健康唯一记录和 outbox 清空均通过 | G5 失败事件在回滚冷启动自然补报，未声称同轮即时后台 ACK、自动 UI 回退或 R25 新运行时通过 |
| C32 Android | 真 Java 崩溃、watchdog 卡顿、OS native tombstone；原 build 归属、ACK／clear／重启、实际 HTTP 与 LLVM 一致源码定位通过 | API30 起有退出历史、API31 起有 native trace；更早版本明确不可用；watchdog 不是 OS ANR |
| C32 iOS | 官方可获取 PL 1.12.0 的 host-owned reporter 真崩溃／重启／ACK通过；真实 dSYM／HTTP／SQLite 重启符号定位与 atos 一致 | 默认关闭；host-owned raw spool 与 SDK 白名单队列分开；MetricKit API 接入完成，实际 OS 投递未观测 |
| C32 Harmony | API23 真崩溃、冻结、A→B 原始归属、ACK／clear 后再次捕获；实际 ELF／HTTP 定位通过；HAR 与公开 C++ 头实际编译通过 | 原生 HAP，未声称 RN C++ 运行；0770 私有 App 组和持久 watcher ID 规则已文档化 |
| 独立消费 | 43 个冻结包在两个仓库外消费者安装／运行／类型及身份检查通过，行为回归542项通过；CLI36冻结tar实际安装／bin生成与BOM匹配；Native0包外Android AAR／iOS Core、Core+PL及API链接／Harmony HAR通过 | 编译与OS运行分别记录；宿主统一JVM17，当前Xcode下可选PL target使用iOS15.1 |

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

当前诊断增强仅新增29个固定phase，默认关闭，不记录请求／身份／秘密；两文件剥离新增诊断后的业务Kotlin tokens与冻结NS15相同。原timing专项1项、Attach故障矩阵67项通过；新依赖闭包build／43包公开检查通过，生成器51通过／1既有环境跳过。[诊断源码回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/android-fixed-phase-diagnostics-r1/report.json)。下一步从实际GUI重载的固定域／动作时序定位首错；不以局部方法采样、冷启动恢复或源码诊断测试替代运行通过。

## 收口 checklist

- [x] iOS 正常 OTA、真实故障／控制面回滚、outbox 闭环。
- [x] Android A／B 健康运行与 active Debug 状态冷启后的安全恢复；冷启不自动重放旧调试代码。
- [x] 三端 C32 原生故障采集与自部署符号服务实际链路，平台差异明确记录。
- [x] 新包进入真实 npm workspace、公开 API／BOM／测试入口和发布白名单。
- [ ] Android GUI 退出重载修复：R25真实复验仍超时，正在诊断；不计通过。
- [x] 43 包冻结消费、Network 升降级、Native0 三端包外编译。
- [ ] 最终下载归档与当前接入说明收口。

长期自部署包源／远端 CI runner 按用户要求暂不部署。真实业务认证、生产签名／商店、物理设备与 MetricKit OS 投递资格分别记录，不能由本轮受控模拟器结果代替。

当前证据和复现入口统一见[测试报告](testing-report.md)。历史阶段叙述保留在 Git 历史（例如 `git show 3712698:docs/foundation-v2/remediation-status.md`）及[历史目录](../history/)，不作为当前通过凭据。
