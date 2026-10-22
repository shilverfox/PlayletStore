# H04 鸿蒙共享基础包 + A/B 模块构建验证

2026-10-13；开发 harmony_baseline，主 agent 复验。**构建与静态制品验证通过，设备运行未验收。**

## 实现路线

保留 H02 单 bundle 的 EntryAbility/pages/Index。新增 ModulesAbility/pages/Modules，用同一 RNInstance 的 `runJSBundle` 顺序执行 base → A → B，然后以 FoundationHarmonyModules appKey 展示注册的 A/B 组件。

基于实际 RNOH0.84.4 HAR 的 RNApp.onSetUp 接口：RNApp 在 mount surface 前 await onSetUp，并在 reload 时再次调用。onSetUp 中 await 三个 ResourceJSBundleProvider；任何一步拒绝会阻止挂载，交由 RNApp 错误处理。当前没有另造可恢复错误UI，没有完成退出/重入/失败恢复实测。

对应来源：官方 RNOH `docs/Samples/MutilBundleSample` 的 Metro serializer/createModuleIdFactory/processModuleFilter 方案，已固定源码于 research/harmony；RNApp实际包源码 `src/main/ets/RNApp.ets` 约252行。此实现不调用Re.Pack，也不代表Federation可用。

## 打包与依赖隔离

- base 内含 React/RN、Metro运行时及根组件注册。
- A/B 是独立入口，Metro图中的公共依赖按**实际序列化的基础清单**排除，不重复输出React/RN/启动prelude。
- module ID 为工程相对路径 SHA256；不同构建目录不改变正常模块ID。生成的清单与路径依赖布局有关，必须与固定lockfile和base版本配套。
- 每个业务 bundle 使用已生成base清单；必须顺序构建，不能凭任意旧清单跨版本发布。当前是同一构建集共享基础，不支持任意独立依赖升级。
- 路径：`resources/rawfile/modules/base.bundle.js`、`a.bundle.js`、`b.bundle.js`，静态资源输出预留 `modules/assets`；样例没有图片，**不能据此宣称图片资源解析已通过**。
- 当前ID含hash字符串，使用官方示例同类Metro能力；Hermes实际执行仍需设备确认。打包输入为JS源码，不是跨引擎字节码。

## 实测结果

| 制品 | 字节 | Metro模块定义 |
| --- | ---: | ---: |
| base | 1,307,931 | 526 |
| A | 725 | 1 |
| B | 725 | 1 |

AST检查：模块ID跨包唯一、依赖引用闭合、A/B确实引用基础模块、无基础模块路径重复、无React/RN定义或Metro运行时再次初始化。该检查是构建图静态证据，不能替代运行时验证。

原生无签名Debug HAP构建成功，14.442秒；仍使用 RNOH/CLI0.84.4、RN0.84.1、React19.2.3、API24 Beta1 与自带JBR21。解包逐字节比对三份bundle，与已校验输出一致，同时保留单bundle文件。未安装或启动设备。

证据：

- `research/harmony/h04-bundle.log`
- `research/harmony/h04-bundle-verification.json`
- `research/harmony/h04-native-build.log`
- `research/harmony/h04-hap-verification.json`

## 复验

```sh
cd apps/harmony
# JS打包使用已支持RN0.84的Node，本轮24.19.0
npm ci
npm run bundle
npm run bundle:modules
./build-unsigned.sh
python3 verify-artifact.py
python3 tooling/verify-modules-hap.py
```

签名及连接设备之后才可验证 ModulesAbility。下一步必须检查三包顺序执行、A/B显示、缺包/篡改、重载/销毁、基础版本不匹配、图片资源及离线行为。H04整体、H05 Re.Pack兼容、正式多模块发布系统均未完成。
