# 内部模块验收入口：不透明页面修复

C2 新 Android App 实际首次/冷启动均执行 catalog remote 并上报健康，但截图仍显示原生 Splash 背景，默认黑色文字无法辨认。Root 复核截图和实际源码：独立 ModuleAcceptanceRoot 缺少不透明全屏容器，Activity 使用 SplashTheme。

- [x] 为内部入口补 SafeAreaProvider、不透明白色 flex1 SafeAreaView、可滚动内容与明确标题颜色、深色状态栏文字。
- [x] compiled acceptance、diagnostic profile、BootHost 和 ReleaseHost 的既有准入链保持原位置，默认业务入口不改。
- [x] 实际完整 TypeScript 与单文件 ESLint 通过；后续完整 CI r12 通过。
- [ ] 新生成包实际截图与字体样例：待 C3 运行验证，不能把代码修复视为视觉验收通过。

C2 原包、失败截图和真实 health 证据保留：[Root 独验](../../artifacts/p1-batch15b-root-c2-stage7-validation.json)。iOS C2 的 storage-unavailable Recovery 是另一项未解决问题，没有据此认定具体 OSStatus 或 Keychain 根因。
