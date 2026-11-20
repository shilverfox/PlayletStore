# Changelog

## Unreleased (Session Lite P3b)

- Add trusted managed-module lock ownership for portable Release IO. Existing file locks, CAS and path validation remain in use.

## Unreleased (Session Lite P3a)

- Allow native composition to select scoped Lite operations; retain the existing V3 paths and guards.

## 0.1.0-next.3

- Pair exact first-party dependencies/optional peers with the NativeStorage .next.3 Android parsing fix. This package changes dependency metadata rather than implementation; rebuild and verify the actual consumed graph. Independent Harmony HAR coordinates remain unchanged.

## 0.1.0-next.2

- Fix Android Debug module stage publication when SELinux rejects hard links, retaining the existing no-replace move, file hash/fsync and lock ownership checks. Native hosts must rebuild; this release does not change Harmony HAR coordinates or claim on-device acceptance.

## 开发中（未发布）

- Android/iOS 增加受控 Release 路径保护，复用既有 ModuleStorage 和真实模块锁；raw Files 不能改写受保护发布目录或其父目录。
- stage 接收绑定真实传输与锁所有权，发布前再次确认授权；历史只读缓存不产生当前执行权限。

## 0.1.0-next.0

- First independent native-only delivery of the existing full FoundationFiles
  capability, with explicit trusted native debug-cleanup configuration.
- Preserve sandbox roots, metadata formats, OS locks and file commit guarantees;
  Android reuses the single native Storage implementation.
