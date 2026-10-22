# 鸿蒙 H19 B2a 增量 SDK / HAP 验收

日期：2026-10-20。当前主控已接受增量编译、打包及构建输入身份；独立产物复核通过，8 个作者文件已精确合入；设备正式执行仍待。

- [x] 单次增量 SDK exit 0，耗时约 165.7 秒；无 RN 打包重跑、无 SDK 重试，自有进程及已观测子进程退出，1,075 项源码前后一致。
- [x] 旧两次 Metro 的 6 个图、7 个 bundle 与本次续编来源链一致；中断前的 5,480 个文件备份保持不变。
- [x] arm64-v8a / x86_64 的生产 Adapter=1、实际 SDK 头依赖、LTO 对象、链接记录及 ELF 架构逐项核验。
- [x] HAP 共 58 项，包含 15 个 rawfile、20 个 ELF、1 个 ABC；配置全部关闭，Main AppID 保持 `com.playlet.foundation.harmony`。
- [x] ABC 函数标记、实际编译 sourceMaps 及 SignedContent/Runtime/Admission/Plan/Security 来源闭合。
- [x] 主控单独生成 build-inputs 范围的 runtimeId / basePackageFingerprint；未把计算值回写配置、未开启正式入口。
- [x] 独立 SDK/HAP 产物复核通过，另逐项重算 6,630 个构建输入和两架构各 1,471 个依赖；B2a 8 作者已精确合入，其他 CI r34 输入不变。
- [x] CI r35：1,088 输入前后一致，Node 1,299 pass / 739 skip / 0 fail，React 七组和类型/lint 通过，releaseReady=false。
- [ ] 正式签名 Plan、设备执行、Boot、draw 像素健康、业务健康和 outbox。

实际源码是历史 CI32 加 B2a 的 1,075 项私有构建树，代码输入 1,074 项。它不包含当前 iOS S3b/S3c，不能声称已编译当前整仓 CI r34。此次使用中断状态续编，不计全新构建；对象分类显示 arm64 的 824 项、x86_64 的 826 项字节与原备份相同但存在新或重述的 Ninja 记录，各有 3 个新对象。字节相同不能独自证明命中缓存，也不能声称所有对象重新编译。

HAP SHA256：`019e7d0b385c5dd7a88e5f63e3d41837d4974e01ca3ef42aefc009c92a9dd324`，82,826,809 字节。

[主控验收回执](../../artifacts/p1-harmony-h19-b2a-incremental-hap-root-r3/validation.json)。原全卷可用空间净降 12GiB 停止、SDK exit -15 的历史结果保留；新续编采用 64GiB 净降、16GiB 余量及 80GiB 初始门禁，均为整卷健康信号，不是该任务的硬配额或空间归因。

验收脚本首轮因 Ninja `/tmp` / `/private/tmp` 目标字符串差异失败；第二轮只读检查器因逐记录重复解析路径而由主控停止；第三轮仅提前计算同一对象的真实路径，检查条件不变并实际通过。以上均未重跑 SDK 或修改产物。SDK 调用期间供应商工具可能执行 hdc rport，不能把无手工设备操作表述为供应商无副作用。

Root 源码、实际 HAP 和证据归档 SHA256：`9fd3b28434830a3a5a64cfb38a79aced8a5ca22d7cab427a5585075413487a9c`，188 份证据及 1 份清单。
