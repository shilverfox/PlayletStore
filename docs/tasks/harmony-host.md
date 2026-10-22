# H02 最小鸿蒙宿主工作包

日期：2026-10-13。开发：harmony_baseline；主 agent 复验后更新总看板。

## 内容与版本

独立 `apps/harmony`：ArkTS RNAbility / RNApp 宿主，RN View/Text 入口，资源 bundle 加载，固定 npm lock 与原生依赖，复建脚本；未改 Android/iOS。

RNOH/CLI 0.84.4 + RN0.84.1 + React19.2.3。对应 HAR 同号；模板来自固定官方 revision，MIT 保留。API24为本机 SDK 实验适配，未自动下载SDK；不沿用不具备的目标26，不声明最低API12设备通过。

## 实测

- npm 安装成功，bundle-harmony 成功生成资源JS。
- ohpm 安装成功。
- 无签名 Debug HAP 构建成功：ArkTS、C++、arm64-v8a 与 x86_64 均通过；第二次构建 13.231 秒。首次失败为打包找不到 Java，脚本改用 DevEco 自带 JBR21 后通过。
- 解包检查通过：RN 资源 bundle、FoundationHarmony 注册、两架构 RN/Hermes/宿主动态库均存在。证据 `h02-artifact-verification.json`。
- hdc 无在线设备；没有安装、启动、截图或真机扫码证据。

日志：`research/harmony/h02-npm-install.log`、`h02-bundle.log`、`h02-native-build.log`（首次失败）、`h02-native-build-jbr.log`（成功）。复验命令见 `apps/harmony/README.md`。

## 验收边界

仅基础构建验证，不代表 H01/H03 整项完成。尚缺签名/真机生命周期返回验证、导航/动画/存储等依赖适配、Re.Pack与多bundle、统一SDK桥接。SDK Beta1与RNOH稳定发布政策仍须生产版本复核。
