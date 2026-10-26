# UIScene 控制流回归

运行 `node --test tools/release-boundary/ios-scene.test.mjs`（macOS，需 Xcode 的 Swift 编译工具）。

测试直接读取主宿主三个 Swift 源文件，以及 `iosFiles()` 生成的两个 Swift 源文件。只替换 SDK import 和 `@main` 注解，再由真实 Swift 编译器执行原控制流。`UIKitReactPorts.swift` 明确提供 UIKit、RN 和 Boot 的测试端口，记录窗口、启动、重试和链接调用；没有复制一份待测试的状态机。

这些测试验证所有权、重入、恢复顺序、回调隔离和配置图。它们不能证明 UIKit 实际渲染、RN 引擎销毁、系统生命周期分发、Keychain 权限、持久化授权或安装升级。实际模拟器/设备和原生产物验证必须单独提供。

主宿主错误 scene/session 测试曾在修复前因 `mismatched callback session must not acquire ownership` 失败，修复后通过。保留该场景防止同一个 SceneDelegate 的旧 scene 回调拆除重连后的窗口。
