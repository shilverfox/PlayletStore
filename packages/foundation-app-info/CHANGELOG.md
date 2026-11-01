# CHANGELOG

## 0.1.0-next.2

- Pair exact first-party dependencies/optional peers with the NativeStorage .next.3 Android parsing fix. This package changes dependency metadata rather than implementation; rebuild and verify the actual consumed graph. Independent Harmony HAR coordinates remain unchanged.

## Unreleased

- 增加安装包内 runtime descriptor 的严格只读 SDK；Production 可以消费原生生成身份，缺失时明确拒绝。新版本尚未归档发布。

## 0.1.0-next.0

- 将现有实现作为版本依赖交付，保留公开行为；包含编译 ESM、完整声明和公开 API 基线。
