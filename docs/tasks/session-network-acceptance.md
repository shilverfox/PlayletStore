# 原生会话网络 V2 内部运行验收

C10/C11 的内部验证入口是 `session-network`，仅编译internalHost并经native/App双重guard可选。组件SessionNetworkDiagnostics直接调用真实NativeSession/NativeNetwork V2，不用合成native回执。9200服务仅接受显式synthetic测试凭证，响应只含fixture账户标签及匹配boolean，不回显凭证。

待Root新包运行：匿名exact fence、匿名不能native-auth、准确旧身份retire、A的原生credential injection、任何大小写JS Authorization拒绝、刷新后旧revision拒绝而新native凭证生效、实际held HTTP开始后切换/retire拒绝旧结果、旧generation拒绝、B成功、重复旧retire不伤B、退出后旧请求拒绝及新匿名exact fence。

报告保存在staging/session-network-diagnostic-report.json，只含公共session metadata/checks，无token/响应headers。认证是synthetic，network退休是真实native，Query/images/debug/storage采用显式operatorACK；productionFiveDomainCleanup=false，不授予C10正式接线完成。已有cleanupPending/未知非匿名会话拒绝起跑，不删除或reset旧会话。

运行新包后：

```sh
node packages/tooling/accept-mobile-diagnostics.mjs --platform android --mode session-network --output artifacts/p1-batch13-android-session-network
FOUNDATION_IOS_SIMULATOR=<isolated-simulator-id> node packages/tooling/accept-mobile-diagnostics.mjs --platform ios --mode session-network --output artifacts/p1-batch13-ios-session-network
```

前置：真实V2 native provider、新runtime与完整新包；9200 diagnostic-server已启动且Android reverse9200。当前只有源码、类型及Lint检查，设备验收待执行。任何失败保留报告和native pending，不通过清水位/receipt使测试变绿。


2026-10-15 Root B13实际验收：Android/iOS隔离模拟器使用完整新Release包，各15/15通过，最终真实匿名generation7、cleanupPending=false；core分别22/22。报告位于 artifacts/p1-batch13-{android,ios}-session-network/report.json，精确二进制/公开fixture/输入hash见 artifacts/p1-batch13-build-snapshot.json。JS未发送Bearer，测试凭证在native secure store注入；此轮旧retire重放发生同realm，不把它声明为跨冷启动旧退休回执设备验收。正式登录、其余四域清理和正式Boot接线仍未完成。
