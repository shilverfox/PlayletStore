# Mobile Foundation 商业化能力演进台账与路线图（Phase 4+）

> **基线起点**：`v1.0.0-playlet-foundation`（45 个公开基座包，已完成 PlayletStore M1–M7 商业闭环、20/20 实战台账清零与 7 关一键发布门禁 `npm run gate:playlet-release`）。
> 本文档系统记录基座距离“大厂全功能商业化 App 底座”的 **10 项核心能力缺口** 与分波次落地计划。

---

## 一、全量待做能力台账（10 项）

| 编号 | 能力模块 | 目标基座包 / 服务 | 优先级 | 所属波次 | 当前状态 | 核心交付与安全红线 |
| :---: | --- | --- | :---: | :---: | :---: | --- |
| **CAP-01** | **隐私合规门禁（Consent Gate）** | `@foundation/privacy` | **P0** | **Wave 1** | ✅ 已落地 | 用户同意隐私协议前严格阻断埋点/推送/设备信息采集 SDK 初始化；支持协议版本升级重弹窗与撤回授权立即停机 |
| **CAP-02** | **强类型数据埋点（Analytics）** | `@foundation/analytics` | **P0** | **Wave 1** | ✅ 已落地 | 事件 Schema 强校验、列表曝光去重（可见 ≥50% 且停留 ≥1s）、PV/UV 停留、断网批量队列重试、切号零归因串号、受 Consent Gate 门控 |
| **CAP-03** | **三端统一消息推送（Push）** | `@foundation/push` | **P0** | **Wave 1** | ✅ 已落地 | Android FCM/厂商通道、iOS APNs、鸿蒙 Push Kit 统一抽象；登出/切号自动解绑 Device Token 防串推；点击通知经 `DeepLinkInbox` 冷/热启直达 |
| **CAP-04** | **原生 Crash/ANR 捕获 + 系统级 APM** | `@foundation/observability` · `@foundation/native-observability` | **P0** | **Wave 1** | ✅ 已落地 | Android `UncaughtException`/ANR Watchdog、iOS `NSException`/Signal、鸿蒙 `errorManager`/`hiAppEvent`；面包屑环形缓冲、FPS/Jank 卡顿监测、W3C `traceparent` 链路透传 |
| **CAP-05** | **受控 WebView 与 JSBridge** | `@foundation/webview` | **P0** | **Wave 2** | ✅ 已落地 | 活动页/协议页/H5 客服统一容器，域名白名单、Token/Cookie 受控注入、复用 Session/Permissions 围栏的 JSBridge |
| **CAP-06** | **本地环形加密日志 & 远程捞日志** | `@foundation/observability` · `services/telemetry-api` | **P1** | **Wave 2** | ✅ 已落地 | 高性能环形持久化脱敏日志（防闪退丢尾部日志）、服务端按 `userId` 指令触发远程捞取、用户一键反馈带日志上传 |
| **CAP-07** | **A/B 实验分桶与灰度开关** | `@foundation/experiments` | **P1** | **Wave 2** | ✅ 已落地 | 基于稳定哈希分桶、流量正交分层、与 `@foundation/config` 协同及实验曝光自动回流 `@foundation/analytics` |
| **CAP-08** | **三端系统分享与裂变海报** | `@foundation/share` | **P1** | **Wave 3** | ✅ 已落地 | Android/iOS/HarmonyOS 原生 Share Sheet、受控海报生成与相册保存、短剧 DeepLink 裂变卡片 |
| **CAP-09** | **跨端国际化基座（i18n）** | `@foundation/i18n` | **P1** | **Wave 3** | ✅ 已落地 | 从业务模板抽离三端统一多语言/多币种/RTL 布局与远程语言包热更新能力 |
| **CAP-10** | **一站式运营管理控制台整合** | `apps/release-console` + `config/upgrade/telemetry-api` | **P2** | **Wave 3** | ✅ 已落地 | 在现有 RN 模块发布后台基础上整合远程配置、强更策略、崩溃聚类与 APM/埋点可视化看板 |

---

## 二、波次推进策略与验收标准

### Wave 1（当前正在执行）：合规 + 触达 + 埋点 + 稳定性四大 P0 基座
- **目标**：将基座从 45 包升级至 **48 包**（新增 `@foundation/privacy`、`@foundation/analytics`、`@foundation/push`），并升级 `@foundation/observability` / `@foundation/native-observability` 补齐原生 Crash/ANR、FPS/Jank 与 W3C `traceparent`。
- **验收门禁**：
  1. 三端原生桥接代码（Android Kotlin / iOS ObjC++ `-Wall -Wextra -Werror` 双 SDK / HarmonyOS ArkTS）全部具备自动化编译与单测；
  2. 隐私门禁未同意前调用埋点/推送严格拦截，同意后自动激活延迟队列；
  3. 切号（`alice` → `bob`）与登出场景下，埋点归因队列、Push Token 绑定、Crash 面包屑零跨账号泄漏；
  4. 接入 PlayletStore 设置/诊断页与 Mock 后端，并纳入 `npm run gate:playlet-release` 一键门禁全绿通过。

### Wave 2（下一波次）：`@foundation/webview` + 远程捞日志 + `@foundation/experiments`
### Wave 3（平台完善）：`@foundation/share` + `@foundation/i18n` + 一站式运营后台整合
