# 项目约定

## 原生构建与缓存复用

依赖由 `yarn.lock`、`Podfile.lock`、Gradle 与 RN 预编译包 SHA 锁定，共享缓存不影响验收可信度。构建一律复用以下位置，不要为单次验收另建缓存：

- Gradle：使用默认 `~/.gradle`（已开启 `org.gradle.caching`）。不要设置私有 `GRADLE_USER_HOME` 或 `--project-cache-dir`。
- iOS 主工程：固定 `-derivedDataPath artifacts/ios-derived`（`npm run ios:simulator:build` 已使用，部分可选测试读取其中的编译响应文件）。需要干净构建时用 `clean build`，不要换新目录。
- 新工程/第三方工程试验：使用 Xcode 默认 DerivedData，或在临时目录构建、结束即删。
- 需要隔离工程副本时用 APFS 克隆 `cp -c`，不要整份复制 `node_modules`、Pods 或 Gradle 缓存。

## 验收证据归档

`artifacts/<批次>/` 只保留：构建/测试日志、`.xcresult`、产物包（`.app.tgz`、APK、HAP）、截图、报告 JSON 与 SHA256 清单。DerivedData、Gradle home、工程副本和 `node_modules` 在验收结束后删除，不作为证据保存。

`research/checkouts` 中的第三方仓库不保留 `node_modules` 和构建输出，需要时重新安装。
