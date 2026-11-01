# CHANGELOG

## 0.1.0-next.2

- Pair exact first-party dependencies/optional peers with the NativeStorage .next.3 Android parsing fix. This package changes dependency metadata rather than implementation; rebuild and verify the actual consumed graph. Independent Harmony HAR coordinates remain unchanged.

## Unreleased

- Android／iOS 增加固定二进制资源的只读 runtime descriptor 桥，复用严格 JSON 解析；iOS 新增精确 NativeStorage 依赖。不更改安装身份协议，Harmony 暂无此方法。

## 0.1.0-next.0

- 从宿主抽取完整 AppInfo 三端实现及注册，保留安装身份目录、编码、锁、提交和错误行为。宿主仅依赖接线。

- 单独修复iOS身份文件为FIFO时在类型检查前阻塞：为现有读取添加O_NONBLOCK，原有常规文件检查拒绝；普通文件格式、路径和提交不变。
