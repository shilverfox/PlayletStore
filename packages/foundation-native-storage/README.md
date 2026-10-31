# @foundation/native-storage

Native-only implementation dependency for Foundation Android and iOS libraries.
There is no JavaScript root entry and no RN module registration. Applications
install the exact npm version and link its Android library / local iOS Pod.

This package owns the shared recoverable metadata commit implementation. It does
not create Session identities, select accounts, or provide credential access.
Callers continue to hold the domain lock, validate payloads, and supply protected
anchors and crypto adapters. Existing persistent paths and formats are preserved.

Platform integration and acceptance boundaries are recorded in the Foundation
native image integration guide. Harmony Image currently uses its existing cache
policy and does not consume an empty storage HAR.

## Platform integration

- [Android](ANDROID.md)
- [iOS](IOS.md)

## Storage V3（开发中）

Android 的 `FoundationStorageLifecycleOwnerV3` 持有固定资源锁，并在锁内调用原生 Session authority。已实现独立加密 head、Keystore floor、按完整身份和模块派生的租约、受保护 CAS/WAL、128 条有界写回执、分阶段清理和按原生保留引用压缩。缺失写回执返回 `unknown`，不能据此自动重放。NativeFiles 的 V3 方法使用该 owner；旧 Storage 文件路径在 V3 状态或密钥存在后禁止通过通用 Files 访问。

本轮尚未完成旧 V2 非空数据的可信映射迁移、iOS 对等实现、完整 Host/SDK 接线及设备故障验收，因此能力发现仍返回未就绪。已有 Android 编译或共享协议用例通过，不代表完整 Storage V3 可发布。当前 RC3 SDK 归档不包含这些开发中变更。
