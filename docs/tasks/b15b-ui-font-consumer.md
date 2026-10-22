# B15b 字体消费者与独立原生运行证据

这是公共 UI 宿主接入后的增量。实际 RN 诊断页按运行平台传入已配置的 Android/iOS 字体名称，仅用于 `Foundation ABC 012345` 示例；本地化标签、表单和业务文本继续使用系统字体，不声称支持中文、阿拉伯文或其他脚本。

- [x] 原生资源配置独立7/7：同一原始 TTF/OFL、字体名称、iOS 主 App 资源图和 UIAppFonts，以及配置负例。
- [x] Android API34 新建隔离 AVD：真实 `Typeface.createFromAsset` 加载同 SHA 字体，Latin glyph 检查通过；同尺寸文本宽度从默认694px变为381px。已采集截图、UIAutomator、dumpsys，包含4个 TextView。
- [x] iOS26.5 自有隔离模拟器：真实 UIAppFonts 注册后，`UIFont fontWithName` 返回 `StintUltraCondensed-Regular`；同尺寸文本从默认425.25390625pt变为238.33984375pt。已采集 JSON 和截图，Root 目视确认两端窄字体实际出现。
- [x] 两个 probe 使用与主工程相同字体字节；iOS UIAppFonts 数组与主工程一致。它们是独立原生测试宿主，**不是完整 RN App，也不是真机**。
- [x] probe 已卸载，自有模拟器已关闭；没有重置、覆盖或修改既有正式 App 的数据。probe 的开发私钥不进入证据归档。
- [x] RN 实际页面 caller 8/8、App TypeScript 和改动范围 ESLint 通过；这里原生控件与导航仍为显式模型，只证明引用接线。
- [ ] 主 RN App 的字体打包、实际 RN 字形和整体屏幕/键盘/读屏矩阵待新包验证。
- [ ] 鸿蒙字体/图片正在单独接入，不能复用 A/I 运行结论。

原生运行报告：`artifacts/p1-batch15b-root-native-font-r1-validation.json`。页面增量源码、双端 production-mode JS bundle 和日志见 `artifacts/p1-batch15b-root-ui-font-consumer-r1-validation.json`。历史 UI 宿主接入报告及其字体待注册边界保留；本片新增证据不追溯修改历史结论。

Android 运行证据使用 `jingming-ainative-android-runtime-capture` skill 的采集脚本，明确设置 `ANDROID_SERIAL=emulator-5558`；独立 APK/App 构建脚本为 `artifacts/b15b-root-font-probe-build.py`。字体和截图可在对应归档路径复核，probe 不读取宿主凭证、会话或业务状态。
