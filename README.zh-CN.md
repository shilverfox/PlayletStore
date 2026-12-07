# PlayletStore × Mobile Foundation

<p align="center">
  <a href="./README.md">English</a> · <strong>简体中文</strong>
</p>

<p align="center">
  <strong>面向 Android · iOS · HarmonyOS（RNOH）的 57 包商业化三端 App 基座，以及用真实短剧内容商店完成全链路 Dogfooding 实战落地的开源标杆工程。</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Quality%20Gate-9%2F9%20Passing-22c55e?style=flat-square" alt="Release Quality Gate">
  <img src="https://img.shields.io/badge/Packages-57%20Foundation%20SDKs-0ea5e9?style=flat-square" alt="57 Packages">
  <img src="https://img.shields.io/badge/Platforms-Android%20%7C%20iOS%20%7C%20HarmonyOS-10b981?style=flat-square" alt="Tri-Platform">
  <img src="https://img.shields.io/badge/Release-v2.2.0--full--commercial--suite-6366f1?style=flat-square" alt="v2.2.0">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-f59e0b?style=flat-square" alt="MIT License"></a>
</p>

---

## 为什么做这个项目？（架构 + 产品双视角）

大多数跨端基座项目停留在“纸面设计”或“Demo 拼凑”，一旦接入真实商业化 App 就会暴露出**启动慢、切号串数据、鸿蒙白屏、WebView Token 泄漏、合规被拒审**等深水问题。

本项目按真实商业研发标准，从 **0 → 1 完整走通「产品定义（PRD）→ 可交互原型 → 架构设计 → 三端并行落地 → 真机/模拟器压测 → 20 项基座排坑反哺 → 57 包商业基座演进 → 一键 9 关 CI 发布门禁（含三端真实原生编译）」** 全闭环：

- **产品思维落地**：[PRD.md](docs/playlet-store/PRD.md)（18 条可量化验收标准）、[DESIGN_SPEC.md](docs/playlet-store/DESIGN_SPEC.md)、[离线可交互原型 prototype.html](docs/playlet-store/prototype.html)、[实战复盘与基座演进报告](docs/playlet-store/POSTMORTEM_AND_FOUNDATION_EVOLUTION.md)。
- **工程深度验证**：在真实 **Android 14 / iOS Simulator / OpenHarmony 6.1（API 23）** 模拟器上跑通 Release 打包、冷启动压测、硬件 H.264 视频播放（`TTFF 87ms`）、双向 WebView JSBridge、多账号零串号隔离与 DeepLink 唤起。

---

## 三端实机运行效果

| Android 14 Release 剧场首页 | Android 14 真 H.264 硬件播放（TTFF 87ms） | iOS Simulator Release 首页 + DeepLink | OpenHarmony 6.1（RNOH 0.84.4）首页 |
| :---: | :---: | :---: | :---: |
| <img src="docs/assets/playlet-android-home.png" width="200" alt="Android Home" /> | <img src="docs/assets/playlet-android-video.png" width="200" alt="Android Video" /> | <img src="docs/assets/playlet-ios-home.png" width="200" alt="iOS Home" /> | <img src="docs/assets/playlet-harmony-home.jpeg" width="200" alt="HarmonyOS Home" /> |

---

## 硬核实测性能与质量基线

| 验收维度 | 实测结果 | 红线目标 | 状态 |
| --- | :---: | :---: | :---: |
| **Android 14 Release 冷启动（TTI）** | **425 – 451 ms**（`arm64-v8a` + `.hbc` + Session Lite，较初期 1447ms 降幅 **68.8%**） | ≤ 600 ms | ✅ 达标 |
| **iOS Simulator Release 冷启动（TTI）** | **496 ms**（Hermes `.hbc` 5.81 MB） | ≤ 600 ms | ✅ 达标 |
| **OpenHarmony 6.1 Release 冷启动** | **888 ms**（RNOH 0.84.4 + `ZIP_STORED` 守卫校验） | ≤ 1000 ms | ✅ 达标 |
| **Android 硬件 H.264 首帧耗时（TTFF）** | **99 ms** 预加载命中 / **192 ms** 冷启（**AndroidX Media3 `ExoPlayer 1.5.1` + `SimpleCache`**，切下一集提速 **48.4%**，API 34 `logcat` 实测） | ≤ 300 ms | ✅ 达标 |
| **Android Release APK（`arm64-v8a`）** | **34.29 MB**（已内置完整 Media3 ExoPlayer + HLS + `SimpleCache`） | ≤ 45.00 MB | ✅ 达标 |
| **一键 9 关发布质量门禁** | **9 / 9 PASS · 18.25s**（57 包 Catalog + `tsc` + Jest `72/72` + 23 套套件 + E2E + 鸿蒙 `ZIP_STORED` 守卫 + 产物体积预算 + **Android Kotlin 2.1.20 `-Werror` 13/13 真编译** + **iOS 双 SDK `clang++ -Werror`** + **鸿蒙 ArkTS 15/15 严格编译**） | 100% Pass | ✅ 全绿 |
| **Dogfooding 实战台账闭环** | **20 / 20 清零**（5 P0 + 12 P1 + 3 P2，详见 [FRICTION_LOG.md](docs/playlet-store/FRICTION_LOG.md)） | P0 = 0 | ✅ 清零 |

---

## 全景架构

```mermaid
flowchart TB
    subgraph APP["业务层 · PlayletStore 短剧内容商店（M1–M7 闭环）"]
        P1["剧场首页 · 分类/搜索/分页"]
        P2["剧集详情 · 真 H.264 播放 & 分享"]
        P3["多账号零串号 · VIP 订阅/单集解锁"]
        P4["动态 VIP 会场 · 验签 & LKG 回滚"]
        P5["受控 H5 活动页 · 双向 JSBridge"]
        P6["设置与诊断 · OTLP 性能看板 & 商业面板"]
    end

    subgraph SDK["跨端基座层 · 57 个公开 @foundation/* 包"]
        CORE["核心底座\nsession-lite · boot · routing · scoped-storage · network · ui"]
        BIZ["商业化核心\nvideo · payment · offline-media · realtime · webview · share · i18n"]
        GOV["合规与可观测\nprivacy · analytics · push(个推/APNs/PushKit) · observability(Crash/ANR/APM/RingLog) · experiments · biometrics · media-picker · background-tasks"]
        REL["动态发布运行时\nrelease-runtime · module-runtime · federation-build"]
    end

    subgraph NATIVE["三端原生薄宿主"]
        AND["Android (Kotlin 2.1 / Gradle)\nMedia3 ExoPlayer 1.5 + SimpleCache · WebView JSBridge · Crash/ANR"]
        IOS["iOS (Swift / ObjC++)\nAVPlayerLayer · WKWebView · Dual-SDK clang++ -Werror"]
        HM["HarmonyOS (ArkTS / C++ RNOH)\nXComponent · Web · ZIP_STORED HAP Guard"]
    end

    subgraph OPS["配套服务端与运营管理台"]
        CONSOLE["apps/release-console (9600)\nRN 模块发布/灰度/CAS回滚 + Ops Hub 总览"]
        APIS["services/ · release-api · config-api · app-upgrade-api · telemetry-api"]
        MOCK["apps/playlet-mock-server (18080)\nH.264 Range 流 · IAP 验单 · OTLP Collector · H5 页"]
    end

    APP --> SDK
    SDK --> NATIVE
    APP -. "HTTPS / OTLP / Range / IAP" .-> OPS
```

---

## 57 包基座核心能力矩阵

| 能力领域 | 核心基座包 | 关键工程特性与安全红线 |
| --- | --- | --- |
| **会话与零串号隔离** | `@foundation/session` · `@foundation/native-session` · `@foundation/scoped-storage` | 切号 `sessionEpoch` 单调递增，原子清理 KV、图片/视频 Token、WebView Cookie、推送绑定与后台任务；并发 401 单飞刷新防雪崩 |
| **动态发布与回滚** | `@foundation/release-runtime` · `@foundation/module-runtime` · `apps/release-console` | P-256 / HMAC 签名验签、篡改拒绝执行、LKG 自动回滚、Web 后台灰度放量与 CAS 一键回滚 |
| **多媒体与离线缓存** | `@foundation/video` · `@foundation/image` · `@foundation/offline-media` · `@foundation/media-picker` | Android **Media3 ExoPlayer 1.5 + 64 MB `SimpleCache` 磁盘预加载**、iOS `AVURLAsset` 预热、HarmonyOS `AVPlayer`、`VideoPreloadPool` 滑动窗口、HTTP `206` Range / HLS、按账号加密离线缓存与 VIP 过期吊销 |
| **商业变现与增长** | `@foundation/payment` · `@foundation/experiments` · `@foundation/share` · `@foundation/i18n` | 并发防重下单 + 防掉单 `PendingReceiptStore`、Hermes 零依赖正交 A/B 分桶、分享链接敏感参数清洗、防降级热更语言包 |
| **合规、推送与风控** | `@foundation/privacy` · `@foundation/push` · `@foundation/biometrics` · `@foundation/webview` | 工信部隐私门禁（未同意前强阻断 SDK 初始化）、**个推（GeTui）**/APNs/Push Kit 三端适配与切号 `unbindAlias`、FaceID/指纹+防重放 HMAC 签名、双向受控 JSBridge |
| **可观测与实时通信** | `@foundation/observability` · `@foundation/analytics` · `@foundation/realtime` · `@foundation/background-tasks` | 三端 Crash/ANR 钩子、TTI/TTFF/API P95 OTLP 上报、FPS/Jank 与 W3C `traceparent`、环形加密日志与远程捞日志、强 Schema 埋点与曝光去重、WSS 心跳重连 |

---

## 快速体验（3 条命令）

> 运行环境：Node.js **24+**（原生 `node:test` / `node:sqlite`）。

### 1. 一键运行 9 关发布质量门禁（约 18 秒）
```sh
npm ci --ignore-scripts
npm --prefix apps/mobile ci --ignore-scripts
npm run gate:playlet-release
```

### 2. 启动带界面的 Android 14 模拟器亲手体验 PlayletStore
```sh
# 自动启动本地 Mock 服务端（H.264 视频流 + IAP + H5 活动页）、构建 Release APK 并打开可视化模拟器
python3 scripts/playlet-verify/verify-android.py --visible --keep-open
```
> 内置测试账号：VIP 账号 `alice` / `playlet123` · 普通账号 `bob` / `playlet123`（可亲测 VIP 购买解锁、真 H.264 播放、设置页 H5 JSBridge 与多账号零串号切换）。
> iOS 与 HarmonyOS 验证见 [scripts/playlet-verify/README.md](scripts/playlet-verify/README.md)。

### 3. 启动 RN 模块发布 & 一站式运营管理后台
```sh
# 跑通 22 项控制台全量测试（含真实 SQLite + HTTP 反代 + Ops Hub）
npm --prefix apps/release-console ci --ignore-scripts
node --test apps/release-console/*.test.mjs
```
详见 [apps/release-console/README.md](apps/release-console/README.md) 与 [services/release-api/README.md](services/release-api/README.md)。

---

## 文档索引

- **产品与实战沉淀**：[PRD.md](docs/playlet-store/PRD.md) · [ARCHITECTURE.md](docs/playlet-store/ARCHITECTURE.md) · [DESIGN_SPEC.md](docs/playlet-store/DESIGN_SPEC.md) · [QA_REPORT.md](docs/playlet-store/QA_REPORT.md) · [FRICTION_LOG.md](docs/playlet-store/FRICTION_LOG.md) · [POSTMORTEM_AND_FOUNDATION_EVOLUTION.md](docs/playlet-store/POSTMORTEM_AND_FOUNDATION_EVOLUTION.md)
- **基座路线图与规范**：[FOUNDATION_CAPABILITIES_ROADMAP.md](docs/foundation-v2/FOUNDATION_CAPABILITIES_ROADMAP.md) · [CHANGELOG.md](CHANGELOG.md) · [SECURITY.md](SECURITY.md) · [docs/README.md](docs/README.md)
- **历史基座归档与 SDK 发行记录**：[releases/README.md](releases/README.md) · [docs/foundation-v2/quick-start.md](docs/foundation-v2/quick-start.md)

## License

[MIT](LICENSE) © 2026 shilverfox
