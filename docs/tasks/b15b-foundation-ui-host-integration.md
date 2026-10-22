# B15b 公共 UI 宿主接入

本片把公共组件接入实际 Android/iOS RN 工程。入口只出现在已经启动的 `internal-tools` 或 `diagnostic-services` 宿主中，通过导航打开独立页面，传递现有 Host 的公开 AppInfo 快照。页面不再创建 BootHost，不修改 Session，也不产生健康确认。

页面展示公开宿主声明并按四条分页，表单仅修改本页面标题。主题继续由现有 ThemeProvider/MMKV 管理，国际化继续消费现有 i18next。方向按钮仅预览共享组件方向；需要原生重启时明确提示。自定义字体仍提示待原生注册。宿主按钮、表单、提示均在单个 FlatList header 中，避免固定头部占满小屏；没有嵌套纵向 ScrollView。

导航移除主题 variant 对应的 key，防止切换主题时重新挂载导航树。React 回归使用真实 Application、ThemeProvider、国际化及页面，原生控件、导航栈及已经 ready 的 Host 为显式模型。测试验证业务/producer 不开放入口、公开参数、非法/缺失参数拒绝、实际分页、标题及主题/语言更新，以及导航子组件状态保留；不据此声称实际 BootHost、原生栈或设备状态已通过验收。

- [x] 实际页面 React caller 7/7，通过现有 app 全量 TypeScript 和改动范围 ESLint。
- [x] 公共 UI 单列表布局与国际化 React 25/25、资源3/3、包内严格 TypeScript 和 typed ESLint 独立通过。
- [x] 实际 Re.Pack/Rspack Android、iOS production bundle 构建通过；两端输出均包含原始示例 PNG，内容哈希与包内资源一致。
- [x] 构建输出使用独立 artifacts 目录，未安装新 App；源码和实际 bundle 的哈希、日志与归档见 `artifacts/p1-batch15b-root-ui-host-r1-validation.json`。
- [ ] 实际小屏、大字号、键盘避让、原生滚动、Modal 焦点及读屏待设备验收。
- [ ] 原生字体注册、鸿蒙消费者及整体 C14/C15 仍未完成。

复现命令（仓库根目录；Node 24）：

```sh
node apps/mobile/node_modules/jest/bin/jest.js --config packages/tooling/jest.ui-host.config.cjs --runInBand
node apps/mobile/node_modules/jest/bin/jest.js --config packages/foundation-ui/jest.config.cjs --runInBand
node --test packages/foundation-ui/resources.test.mjs
```

实际双端 bundle 日志为 `artifacts/p1-batch15b-root-ui-host-bundle-android-r2.log` 和 `artifacts/p1-batch15b-root-ui-host-bundle-ios-r2.log`；这里的 production 是 JS 打包模式，不代表正式原生包或生产发布。
