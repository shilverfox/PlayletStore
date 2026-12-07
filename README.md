# PlayletStore × Mobile Foundation

<p align="center">
  <strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <strong>A 57-package React Native commercial mobile foundation targeting Android, iOS, and OpenHarmony (RNOH) — dogfooded end-to-end with a short-drama video app and verified by 9-gate real native compiler CI.</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Quality%20Gate-9%2F9%20Passing-22c55e?style=flat-square" alt="Release Quality Gate">
  <img src="https://img.shields.io/badge/Packages-57%20Foundation%20SDKs-0ea5e9?style=flat-square" alt="57 Packages">
  <img src="https://img.shields.io/badge/Platforms-Android%20%7C%20iOS%20%7C%20OpenHarmony-10b981?style=flat-square" alt="Tri-Platform">
  <img src="https://img.shields.io/badge/Release-v2.2.0--full--commercial--suite-6366f1?style=flat-square" alt="v2.2.0">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-f59e0b?style=flat-square" alt="MIT License"></a>
</p>

---

## Why This Project Exists

Most cross-platform starter kits stop at toy demos. The moment you ship a real consumer app, you hit the hard stuff: **slow cold start, cross-account state leaks on logout/switch, OpenHarmony (HarmonyOS Next) white screens, WebView token leaks, compliance rejections, and silent native bridge drift**.

PlayletStore builds a **57-package `@foundation/*` monorepo** and dogfoods it end-to-end against a real short-drama video store across **Android 14**, **iOS Simulator**, and **OpenHarmony 6.1 (RNOH)** — backed by a single **18-second 9-gate release pipeline** (`npm run gate:playlet-release`) that runs real native compilers for all three platforms:

- **Android**: real **Kotlin 2.1.20 (`-Werror`)** compiling all 13 `.kt` native bridges against `android.jar` + AndroidX + OkHttp into JVM bytecode `.jar`
- **iOS**: dual-SDK (device + simulator) **`clang++ -Wall -Wextra -Werror`** compiling ObjC++ bridges
- **OpenHarmony**: strict **ArkTS** type-checking across all 15 `.ets` bridges against official `@kit.*` / `@ohos.*` declarations (plus a `ZIP_STORED` HAP packaging guard)

> **Honest production caveat:** This repository is a high-completeness open-source foundation and reference architecture. Android video playback already runs real **AndroidX Media3 (`ExoPlayer 1.5.1` + HLS + 64 MB LRU `SimpleCache` preloader)**; before shipping a commercial app in production, plug your remaining vendor binaries (e.g. StoreKit 2, push provider SDKs) into the adapter layer and run physical-device soak/weak-network testing.

---

## Live Tri-Platform Screenshots

| Android 14 Release Home | Android 14 Hardware H.264 Playback (TTFF 87ms) | iOS Simulator Release Home + DeepLink | OpenHarmony 6.1 (RNOH 0.84.4) Home |
| :---: | :---: | :---: | :---: |
| <img src="docs/assets/playlet-android-home.png" width="200" alt="Android Home" /> | <img src="docs/assets/playlet-android-video.png" width="200" alt="Android Video" /> | <img src="docs/assets/playlet-ios-home.png" width="200" alt="iOS Home" /> | <img src="docs/assets/playlet-harmony-home.jpeg" width="200" alt="OpenHarmony Home" /> |

---

## Measured Performance & Quality Baselines

| Metric | Measured Result | Target | Status |
| --- | :---: | :---: | :---: |
| **Android 14 Release Cold Start (TTI)** | **425 – 451 ms** (`arm64-v8a` + Hermes `.hbc` + Session Lite; **−68.8%** vs. initial 1,447 ms) | ≤ 600 ms | ✅ Pass |
| **iOS Simulator Release Cold Start (TTI)** | **496 ms** (Hermes `.hbc` 5.81 MB) | ≤ 600 ms | ✅ Pass |
| **OpenHarmony 6.1 Release Cold Start** | **888 ms** (RNOH 0.84.4 + `ZIP_STORED` guard) | ≤ 1000 ms | ✅ Pass |
| **Android Hardware H.264 Video TTFF** | **99 ms** cache-hit / **192 ms** cold (**AndroidX Media3 `ExoPlayer 1.5.1` + `SimpleCache`**, **−48.4%** on next-episode swipe; `logcat` verified on API 34) | ≤ 300 ms | ✅ Pass |
| **Android Release APK (`arm64-v8a`)** | **34.29 MB** (includes full Media3 ExoPlayer + HLS + `SimpleCache`) | ≤ 45.00 MB | ✅ Pass |
| **9-Gate Release Quality Pipeline** | **9 / 9 PASS · 18.25s** (57-pkg catalog + `tsc` + Jest `72/72` + 23 suites + E2E + HarmonyOS `ZIP_STORED` guard + artifact budgets + **Android Kotlin 2.1 `-Werror`** + **iOS dual-SDK `clang++ -Werror`** + **HarmonyOS ArkTS**) | 100% Pass | ✅ Pass |
| **Dogfooding Friction Log** | **20 / 20 resolved** (5 P0 + 12 P1 + 3 P2 — see [FRICTION_LOG.md](docs/playlet-store/FRICTION_LOG.md)) | P0 = 0 | ✅ Clear |

---

## Architecture Overview

```mermaid
flowchart TB
    subgraph APP["Business Layer · PlayletStore Short-Drama App (M1–M7)"]
        P1["Theater Home · Categories / Search / Paging"]
        P2["Drama Detail · Hardware H.264 Playback & Share"]
        P3["Zero-Leak Multi-Account · VIP & Episode Unlock"]
        P4["Dynamic VIP Venue · Signature Verify & LKG Rollback"]
        P5["Controlled H5 Promo · Bidirectional JSBridge"]
        P6["Settings & Diagnostics · OTLP Metrics & Ops Panel"]
    end

    subgraph SDK["Cross-Platform Foundation · 57 @foundation/* Packages"]
        CORE["Core Runtime\nsession-lite · boot · routing · scoped-storage · network · ui"]
        BIZ["Commercial Core\nvideo · payment · offline-media · realtime · webview · share · i18n"]
        GOV["Compliance & Observability\nprivacy · analytics · push(GeTui/APNs/PushKit) · observability(Crash/ANR/APM/RingLog) · experiments · biometrics · media-picker · background-tasks"]
        REL["Dynamic Release Runtime\nrelease-runtime · module-runtime · federation-build"]
    end

    subgraph NATIVE["Thin Tri-Platform Native Hosts"]
        AND["Android (Kotlin 2.1 / Gradle)\nMedia3 ExoPlayer 1.5 + SimpleCache · WebView JSBridge · Crash/ANR"]
        IOS["iOS (Swift / ObjC++)\nAVPlayerLayer · WKWebView · Dual-SDK clang++ -Werror"]
        HM["OpenHarmony (ArkTS / C++ RNOH)\nXComponent · Web · ZIP_STORED HAP Guard"]
    end

    subgraph OPS["Backend Services & Ops Console"]
        CONSOLE["apps/release-console (9600)\nRN Rollout / Canary / CAS Rollback + Ops Hub"]
        APIS["services/ · release-api · config-api · app-upgrade-api · telemetry-api"]
        MOCK["apps/playlet-mock-server (18080)\nH.264 Range Stream · IAP Verify · OTLP Collector · H5"]
    end

    APP --> SDK
    SDK --> NATIVE
    APP -. "HTTPS / OTLP / Range / IAP" .-> OPS
```

---

## 57-Package Capability Matrix

| Domain | Core Packages | Key Engineering Guarantees |
| --- | --- | --- |
| **Session & Zero-Leak Isolation** | `@foundation/session` · `@foundation/native-session` · `@foundation/scoped-storage` | Monotonic `sessionEpoch` on account switch; atomic teardown of KV, media tokens, WebView cookies, push aliases, and background jobs; single-flight 401 refresh |
| **Dynamic Delivery & Rollback** | `@foundation/release-runtime` · `@foundation/module-runtime` · `apps/release-console` | P-256 / HMAC manifest verification, tamper rejection, automatic LKG rollback, canary rollout console with CAS rollback |
| **Media & Offline Playback** | `@foundation/video` · `@foundation/image` · `@foundation/offline-media` · `@foundation/media-picker` | Android **Media3 ExoPlayer 1.5 + 64 MB `SimpleCache` prefetcher**, iOS `AVURLAsset` preload, OpenHarmony `AVPlayer`, `VideoPreloadPool` sliding window, HTTP `206` Range & HLS, per-account encrypted offline cache |
| **Monetization & Growth** | `@foundation/payment` · `@foundation/experiments` · `@foundation/share` · `@foundation/i18n` | Idempotent checkout + `PendingReceiptStore` anti-drop recovery, zero-dep Hermes orthogonal A/B bucketing, share URL token sanitization, downgrade-safe i18n bundles |
| **Compliance, Push & Risk** | `@foundation/privacy` · `@foundation/push` · `@foundation/biometrics` · `@foundation/webview` | Pre-consent SDK init blocker, tri-platform Push adapter (GeTui / APNs / Push Kit) with `unbindAlias` on switch, biometrics + anti-replay HMAC, bidirectional JSBridge |
| **Observability & Realtime** | `@foundation/observability` · `@foundation/analytics` · `@foundation/realtime` · `@foundation/background-tasks` | Tri-platform Crash/ANR hooks, TTI/TTFF/P95 OTLP telemetry, FPS/Jank + W3C `traceparent`, encrypted ring logger with remote pull, schema-validated analytics, WSS heartbeat reconnect |

---

## Quick Start (3 Commands)

> **Prerequisites:** Node.js **24+** (native `node:test` and `node:sqlite`).

### 1. Run the 9-Gate Release Quality Pipeline (~18s)
```sh
npm ci --ignore-scripts
npm --prefix apps/mobile ci --ignore-scripts
npm run gate:playlet-release
```

### 2. Launch PlayletStore on a Visible Android 14 Emulator
```sh
# Starts the local mock server (H.264 Range stream + IAP + H5 promo page), builds Release APK, and opens the emulator
python3 scripts/playlet-verify/verify-android.py --visible --keep-open
```
> Built-in test accounts: VIP `alice` / `playlet123` · Standard `bob` / `playlet123` (test VIP unlock, H.264 playback, H5 JSBridge, and zero-leak account switching).
> See [scripts/playlet-verify/README.md](scripts/playlet-verify/README.md) for iOS and OpenHarmony verification commands.

### 3. Run the Release & Ops Console Tests (22/22)
```sh
npm --prefix apps/release-console ci --ignore-scripts
node --test apps/release-console/*.test.mjs
```
See [apps/release-console/README.md](apps/release-console/README.md) and [services/release-api/README.md](services/release-api/README.md).

---

## Documentation Index

- **Product & Engineering Logs**: [PRD.md](docs/playlet-store/PRD.md) · [ARCHITECTURE.md](docs/playlet-store/ARCHITECTURE.md) · [DESIGN_SPEC.md](docs/playlet-store/DESIGN_SPEC.md) · [QA_REPORT.md](docs/playlet-store/QA_REPORT.md) · [FRICTION_LOG.md](docs/playlet-store/FRICTION_LOG.md) · [POSTMORTEM_AND_FOUNDATION_EVOLUTION.md](docs/playlet-store/POSTMORTEM_AND_FOUNDATION_EVOLUTION.md)
- **Foundation Roadmap & Policies**: [FOUNDATION_CAPABILITIES_ROADMAP.md](docs/foundation-v2/FOUNDATION_CAPABILITIES_ROADMAP.md) · [CHANGELOG.md](CHANGELOG.md) · [SECURITY.md](SECURITY.md) · [docs/README.md](docs/README.md)
- **Release Archives & SDK History**: [releases/README.md](releases/README.md) · [docs/foundation-v2/quick-start.md](docs/foundation-v2/quick-start.md)

## License

[MIT](LICENSE) © 2026 shilverfox
