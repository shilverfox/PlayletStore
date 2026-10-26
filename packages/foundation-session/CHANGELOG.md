# Changelog

## 0.1.0-next.2

Pin optional NativeSession .1 for the Harmony lock-resource fix; JavaScript behavior and public wire types are unchanged.


## 0.1.0-next.1

Declare the optional native-session .0 implementation and Image .1 dependency. Session coordinators retain their public protocol and cleanup contract.


## 0.1.0-next.0

- 将原有 SessionManager、single-process 恢复器、完整 fenced-v2 协调器及存储／图片清理五个入口交付为 ESM 与 TypeScript 声明。
- 使用精确版本公开 Core、ScopedStorage 与 Image identity 依赖；保留原有协议、错误代码、持久化格式与协调器行为。
- 明确 JS SDK 与原生 Boot／Session authority 的交付边界，鸿蒙缺失原生围栏时保持不可用。
