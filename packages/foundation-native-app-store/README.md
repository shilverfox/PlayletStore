# Native AppStore

本库提供 Android／iOS／Harmony 的原生分发目标 opener。接入方通过版本依赖引用实现，宿主只提供可信 catalog 与初始化。

<!-- foundation-current-packages:start -->

原生包身份：`@foundation/native-app-store@0.1.0-next.1`。该包没有 JS 根入口，原生实现需要重新编译进应用。

<!-- foundation-current-packages:end -->

本库负责按可信原生 catalog 打开批准的分发目标。RN 桥只有 `FoundationAppStore.openAppStore`；没有 JS 设置 catalog、任意 URL 打开、下载安装或解除强制升级的接口。宿主负责初始化、已批准的应用身份／渠道和目标；已有 Upgrade／Config 的策略、签名与 Session 围栏保留在原层。

Android library、iOS Pod、Harmony HAR 共用输入与回执字段，各自保留原生错误顺序、URL 策略和系统调用方式。默认 catalog 为空，不打开系统页面。配置来自可信原生初始化，深拷贝、首次配置／使用冻结，同值重复允许，改变拒绝。无参包初始化采用已配置的值或冻结默认值。

参见 [原生合同](NATIVE-CONTRACT.md)、[Android](ANDROID.md)、[iOS](IOS.md)与 [Harmony](harmony/README.md)。原生实现独立交付不等同现有私有 Upgrade／Config 已公开包化；本轮保留唯一的 JS catalog validator，避免复制规则。

包内只交付实现、注册元数据与接入文档，测试夹具与内部诊断目标不进入分发。接入后分别验证真实依赖解析、原生编译和所用渠道的系统行为；编译与 ports 测试不代表实际商店安装、真机、正式签名或版本升级已完成。
