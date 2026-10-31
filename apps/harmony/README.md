# Harmony 最小宿主（H02）

独立验证工程：RNOH / CLI 0.84.4、React Native 0.84.1、React 19.2.3。当前包含嵌入式 RN 页面、共享基础多 bundle 试验与原生基础 provider；各项编译、主机端口测试和设备运行结论分别记录。下方 H02—H06 是早期阶段记录，不能作为当前所有能力或设备状态的总括。

模板源为官方 RNOH `0.84-stable` revision `61aa953f238dced87d3fcbdfd924284a37841915` 的原生结构，保留 Huawei MIT 声明与 LICENSE-RNOH。原模板 target26 改为本机 API24 的实验配置；依赖改用实际发布 0.84.4，同号 HAR。未使用源码版本0.84.5作已发布基线。

## 当前支持与复验边界

2026-11-01 新批次复验重新构建了 Boot、Session、Image HAR，以及正式 `production / entry@production / release` 双 ABI 无签名 HAP；Production Metro base/A/B 所有权图、包内 base 字节、生产依赖边界和独立 health ELF 链接检查通过。此次没有操作设备、签名、发布、安装或升级。历史记录包含独立模拟器专项，但旧 artifacts 已由用户清理，不能将历史结果当作本批源码的设备资格证明。

鸿蒙 NativeSession 当前仍为协议2，支持现有 Boot→Session 栅栏、HUKS/WAL 和五域清理协作；没有 Android/iOS 的 candidate3、schema3 迁入和 V3 managed-domain lease。Image 已实现受控 `load/query/release`、opaque token 和原生 PixelMap 视图，实际显示与取消/退役竞态仍需平台验收。正式 release 执行、原生 health/ACK/outbox 路径已实现，但检查入库的 `productionHostConfiguration` 未提供且 release policy 默认关闭；接入方必须提供真实后台、运行时兼容身份、公钥和签名配置。

新批次记录位于仓库根目录 `artifacts/foundation-v2/revalidation-20261031T2345/harmony-revalidation`。这轮之后对就绪 Runtime 的通用 MAC 绕过负例及缺参配置错误进行定向回归，记录为独立源码增量；没有把先前构建追溯成新增量的 HAP 验收。正式支持范围同时参见 [原生 Session 文档](../../packages/foundation-native-session/harmony/README.md) 与 [原生 Image 文档](../../packages/foundation-native-image/harmony/README.md)。

## 重建

先使用支持 RN0.84 的 Node（本轮24.19.0）执行：

```sh
cd apps/harmony
npm ci
npm run bundle
./build-unsigned.sh
python3 verify-artifact.py
```

`build-unsigned.sh` 默认读取 `/Applications/DevEco-Studio.app/Contents`，可通过 `DEVECO_CONTENTS` 覆盖；仅进程内配置 SDK、Node、ohpm，不改全局环境。H02 当时实测无签名 Debug HAP 构建成功，两架构及资源 bundle 检查通过；该阶段未运行设备。原生构建使用 DevEco 随附 JBR21 / Node18.20.1 / hvigor6.24.1 / SDK6.1.1.115 API24 Beta1。签名配置为空，只生成无签名 HAP。不能据此安装、发行或声称 API12设备运行通过。

入口 appKey 为 FoundationHarmony。原生 ResourceJSBundleProvider 读取随包 bundle.harmony.js，无 Metro 优先与外部下载回退。npm lock 与 ohpm lock 保留；native API兼容下限12来自原模板/HAR，实际低版本运行未测。

H02 历史日志索引与当时验收边界见 `../../research/harmony/h02-*.log` 和 `../../docs/tasks/harmony-host.md`。没有设备连接时只验构建，不验运行。

## H04 共享基础多模块试验

`npm run bundle:modules` 依次构建 base/A/B 并校验依赖图；随后执行无签名构建与 `python3 tooling/verify-modules-hap.py` 检查包内三份制品。ModulesAbility 为独立实验入口，原 EntryAbility 保留。RNApp.onSetUp 顺序加载三个 bundle 至同一实例，A/B不重复携带React/RN。H04 当时仅验打包与编译，未据此证明设备运行；具体限制见 `../../docs/tasks/harmony-modules.md`。

## H06 原生SDK试验

单bundle页面包含网络、文件与HUKS安全存储手动诊断按钮。H06 当时已加入ArkTS provider与C++注册，该阶段没有设备功能验收；安全存储已改HUKS AES256-GCM，UTF8上限64KiB（设备未验），网络provider要求API23+，已实现流式download与模块元数据接口（构建通过，设备行为未验）。完整状态及复验范围见 `../../docs/tasks/harmony-sdk.md`。

## H05 / C13 / C16 UI 与内部调试

新增 FoundationDebug 系统 Camera + 开源 ZXing 2.1.2 扫码、内部重载与默认关闭的原生编译 guard；FoundationImage 提供分账户私有缓存、取消及尺寸/字节限制。FoundationFiles 补实际 OS 排他锁及 repair journal 接口。这些早期诊断页只是手动执行入口，该阶段未运行设备；接口、构建证据和边界见 `../../docs/tasks/harmony-ui.md`。
