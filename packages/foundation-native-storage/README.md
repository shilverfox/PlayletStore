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

Android 现已增加 V2 非空 inventory 的严格预检、受保护 legacy manifest、准确 epoch 映射、可恢复物理清理和按实际 native pins 回收。旧业务数据只作为待清理资源，不导入 V3 数据；缺失或歧义映射保持源数据并拒绝。NativeFiles 配置了冻结的原生 owner 后提供 V3 能力发现，未配置返回 unavailable。

iOS 对等 owner、租约／CAS／WAL 和受保护旧数据接管也已实现，两端均有实际原生系统探针通过；探针使用编译测试 authority。完整 Host/SDK 接线和升级／故障验收仍在收口；能力发现不代表正式发布已验收。当前 RC3 SDK 归档不包含这些开发中变更。迁移细则及验收状态见仓库 docs/tasks/storage-v3-legacy-cutover.md。

Android npm candidate `0.1.0-next.3` optimizes only canonical Base64 parsing in recoverable commit decoding; accepted inputs, error bounds, fresh key/crypto access and recovery validation remain. This changes the cross-platform archive coordinate and exact native dependency graph even though iOS implementation bytes are unchanged. Previous signed iOS App evidence does not qualify the new R9 graph: rebuild/lock/runtime verification remains pending. Harmony HAR coordinates are independent and unchanged.
