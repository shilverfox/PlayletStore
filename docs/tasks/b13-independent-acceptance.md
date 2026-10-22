# B13 双端冻结证据独立验收与下一批接线建议

本次仅读取冻结的 B13 诊断/构建制品和当前源代码，运行离线 validator 与其 3 个合同测试；没有设备、服务或源码基线操作。完整结果为 `artifacts/p1-batch13-independent-acceptance.json`。Root 正修复的 health NativeComboStorage producer 不在本次验收范围，本报告不授予 health 恢复通过。

## 限定范围内通过的证据

| 平台    | session-network | 完整会话 timeline                     | Host core | B13 runtime                                                                       |
| ------- | --------------- | ------------------------------------- | --------- | --------------------------------------------------------------------------------- |
| Android | 15/15           | 12/12，generation 4→7，revision 14→25 | 22/22     | `android:sha256:552923e26d104b29d2277605056da2b007672a5f9c598fa4329c766cb876ee54` |
| iOS     | 15/15           | 12/12，generation 4→7，revision 15→26 | 22/22     | `ios:sha256:236bccf899adcc44b8aeb556755940436f7021fe4f2b582fc17c998a75680267`     |

已用新的 `session-network-report.mjs` 逐条验证完整 phase/account/cleanup/fence：anonymous→transitioning/cleanup→A→refresh revision→B→logout→anonymous；同一次 run 的 installation/boot/realm/environment 均保持一致，generation 增量与 revision 连续性正确。证明边界保持 `nativeRequestFence:true`、`jsBearerSent:false`、`syntheticAuthentication:true`、`operatorACK:true`、`productionFiveDomainCleanup:false`，没有把 operator ACK 变成真实五域清理。

Host core 的 22 个必需 rows 均为 true，codes 为空，实际 appId/platform/buildId 与冻结构建一致，storage/owner/hidden 生命周期的 native network/image 取消和隔离计数一致。PNG 文件头/尺寸、Android view-tree package、原 CLI 摘要及全部读取文件 SHA 均已记录；没有授予截图视觉还原度、OS offline 转换或 UI 全矩阵通过。

从 `p1-batch13-binaries/sourceInventory.json` 独立重算 A/I runtime 指纹，结果与 build snapshot、core report 一致；实际 APK、iOS executable、JS bundle 的 bytes/SHA 与冻结清单一致。快照声明 internalHost=true、iosSimulatorOnly=true、realDeviceStoreSigning=false，此边界原样保留。

**证据关联限制**：session-network 报告自身没有 runtimeId/binary digest，原 CLI 摘要也未保存确切 OS launch timestamp。本次离线重验以各平台 build log 完成时间作为独立时间下界，关联依赖 Root 的冻结采集 provenance、相邻 core report 和冻结构建；它不是自包含的签名绑定，也不声称本次重新观察了设备。未来 C36 producer 应补 run/launch/binary/runtime 的同一份机器可消费元数据。

## 36C/8H 审计复核

已读取 `b12-capability-gap-audit.md` 全部 C01–C36、H01–H08，共 44 项，并与权威总清单、当前 Host/路由/Harmony/CI/运维源码比对。没有任何一项被本次独立审计宣布三端整项完成。旧审计中以下“源码尚不存在”描述应视为历史截点：

- C10/C11 已有 HostSession 与严格 JS adapter、A/I native request fence/retirement 的本批限定运行证据，仍缺正式 Host/Query/provider 消费。
- C23 已有 durable Debug 的共享 registry/controller 接线合同和调用方；A/I 对应 native identity API 及正式 Host 接线仍缺。
- C24/C25 已有健康 journal/probe，Harmony 也有 scoped/health 原生源码；当前 Root producer 修复和真实新二进制运行不能由本报告提前通过。
- C33 已有可执行 CLI/Jenkins、签名门禁和上传/CAS 第一版；仍缺真实 runner、三端发行签名与真机/分发流水线。
- C35 已有实际五服务 supervisor 与本地 SQLite/FS/HTTP 一致恢复演练；仍缺生产部署、S3、完整秘密材料联动轮换、监控灾备等范围。

这些推进消除了部分源码缺口，不等于对应 C 项已完成；D/P 门禁与其余 S 工作继续保留。

## 下一批最值得接线的三项

### 1. NativeDebug durable identity → 正式 HostSession

范围：C03/C04/C07/C09/C10/C11/C13/C23/C29。

当前 `host-session.ts` 已有真实 coordinator、逐身份 QueryClient、storage/image 事务与严格网络 facade；`host-session-debug.ts` 已定义持久 prepare/register/markExecuting/cleanup API，但原生 Debug producer 尚无对应实现。BootHost/HostContext 仍未创建或提供 HostSession，App 仍使用全局 QueryClient，Config module gate 仍固定 generation 0。

建议先冻结 Debug 原生合同，分别实现 A/I 持久身份登记、准确 namespace/stage 清理与 reload barrier；Root 再统一接 createHostSession、每身份 Query Provider、真实五域 ACK 和 config/upgrade lifetime。认证只接受明确注入的可信 adapter，缺失时关闭相应入口；不做空 ACK，也不另造第二套账户状态。

验收必须覆盖 A→B、logout、refresh、冷旧身份、晚到 query/mutation/network/image/debug、真实清理失败关闭；三端门禁继续保留。iOS native 开发可独立派工，需等 B13r2 构建快照完成后才修改冻结输入。

### 2. 实际混合路由与页面资源 owner

范围：C02/C04/C05/C06。

共享 routing 合同已存在，Application 仍只有 ModuleLab 单 Screen，A/I/H 没有真正 HostNavigationAdapter。应实现一个原生选择页、两个 RN 模块页面及 native↔RN↔module 结果/取消/系统返回，页面 owner 绑定 HostSession 的单一快照。初始 Link 与 listener 要归并到受控 inbox，具备冷启去重、准确 recipient、销毁/重载终态。

验收必须包含真实原生 adapter 构建、React caller 和真实 OS Link/backstack/cold-start/late-result 场景；内存栈测试不能替代页面运行。Root 保持最终 Application/Host 接线所有权。

### 3. Harmony 共享 Host 服务与正式组合消费者

范围：C02/C03/C10/C11/C13/C24/C25/C29/C30、H02/H04/H05/H06/H07。

当前 Harmony HostServices 仍仅创建 lifecycle/appInfo，BootHost 仅做简化检查；未找到 NativeSession v2、durable identity 图片清理、HostSession/Query/Config/Upgrade/正式 ReleaseRuntime 消费。已有原生 health journal 是有价值的局部推进，不能替代正式发布宿主。

建议独立实现 H Session/network/image identity producer，然后消费同一身份、策略、升级与恢复协议；继续使用已选独立 Metro adapter，不能暗示 Federation 已支持。先做实际 ArkTS/native 构建与独立 HAP 身份验证，再补签名安装、A+B、扫码、退出和故障恢复设备门禁；缺设备不授予运行通过，也不阻碍继续开发源码。

## 未从范围移除的其余工作

上述只有三个并发建议，不是新的缩小版目标。C14/C15 公共 UI/RTL/无障碍/资源、C24/C27 持久 health outbox、C08/C13/C28/C35 容量/GC/损坏元数据受信恢复、C31/C32 真实采集/符号化、C34 第二个 App 完整三端发布、C01/H01/H03 商用兼容/逐包定案，以及其余 36C/8H 全部要求仍有效。原主 checklist 未被修改或全绿。
