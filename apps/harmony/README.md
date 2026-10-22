# Harmony 最小宿主（H02）

独立验证工程：RNOH / CLI 0.84.4、React Native 0.84.1、React 19.2.3。当前包含嵌入式 RN 页面、共享基础多 bundle 试验与原生基础 provider；各项编译/运行证据分开记录，尚无鸿蒙设备验收。

模板源为官方 RNOH `0.84-stable` revision `61aa953f238dced87d3fcbdfd924284a37841915` 的原生结构，保留 Huawei MIT 声明与 LICENSE-RNOH。原模板 target26 改为本机 API24 的实验配置；依赖改用实际发布 0.84.4，同号 HAR。未使用源码版本0.84.5作已发布基线。

## 重建

先使用支持 RN0.84 的 Node（本轮24.19.0）执行：

```sh
cd apps/harmony
npm ci
npm run bundle
./build-unsigned.sh
python3 verify-artifact.py
```

`build-unsigned.sh` 默认读取 `/Applications/DevEco-Studio.app/Contents`，可通过 `DEVECO_CONTENTS` 覆盖；仅进程内配置 SDK、Node、ohpm，不改全局环境。已实测无签名 Debug HAP 构建成功，两架构及资源 bundle 检查通过；未运行设备。原生构建使用 DevEco 随附 JBR21 / Node18.20.1 / hvigor6.24.1 / SDK6.1.1.115 API24 Beta1。签名配置为空，只生成无签名 HAP。不能据此安装、发行或声称 API12设备运行通过。

入口 appKey 为 FoundationHarmony。原生 ResourceJSBundleProvider 读取随包 bundle.harmony.js，无 Metro 优先与外部下载回退。npm lock 与 ohpm lock 保留；native API兼容下限12来自原模板/HAR，实际低版本运行未测。

本轮日志与验收边界见 `../../research/harmony/h02-*.log` 和 `../../docs/tasks/harmony-host.md`。没有设备连接时只验构建，不验运行。

## H04 共享基础多模块试验

`npm run bundle:modules` 依次构建 base/A/B 并校验依赖图；随后执行无签名构建与 `python3 tooling/verify-modules-hap.py` 检查包内三份制品。ModulesAbility 为独立实验入口，原 EntryAbility 保留。RNApp.onSetUp 顺序加载三个 bundle 至同一实例，A/B不重复携带React/RN。仅已验打包与编译，设备运行待验；具体限制见 `../../docs/tasks/harmony-modules.md`。

## H06 原生SDK试验

单bundle页面包含网络、文件与HUKS安全存储手动诊断按钮。已加入ArkTS provider与C++注册，但尚无设备功能验收；安全存储已改HUKS AES256-GCM，UTF8上限64KiB（设备未验），网络provider要求API23+，已实现流式download与模块元数据接口（构建通过，设备行为未验）。完整状态及复验范围见 `../../docs/tasks/harmony-sdk.md`。

## H05 / C13 / C16 UI 与内部调试

新增 FoundationDebug 系统 Camera + 开源 ZXing 2.1.2 扫码、内部重载与默认关闭的原生编译 guard；FoundationImage 提供分账户私有缓存、取消及尺寸/字节限制。FoundationFiles 补实际 OS 排他锁及 repair journal 接口。诊断页只是手动执行入口，未设备运行；接口、构建证据和边界见 `../../docs/tasks/harmony-ui.md`。
