# 鸿蒙 AppInfo 锁修复与 R6 整合验收

2026-10-18。已将 AppInfo 锁修复的三个作者文件精确合入。当前源码截点为 CI r26，1,032 输入，digest `ec4c91925644a8ffcd0fe3ef1cad195a53d7fc3966fe2891ca48735308dfacc2`。

- [x] 真实锁竞争码 `13900010` 与 `13900034` 均进入有界重试；STARTUP 单调时钟限制 3 秒，检查非法值、回退和获取锁后超时。
- [x] 时钟初始化失败也关闭已打开 FD；工作失败优先，解锁和关闭分别尝试，清理失败不误报成功。
- [x] 原有 889 字节身份文件处理保持原样，32 位随机标识格式和目录没有变化。修复没有增加 reset 或迁移入口。
- [x] Root 在新目录复验旧实现 18 项为 7 通过/11 失败，修复后 18/18；实际使用主机文件和 FD，锁/时钟是显式测试端口，不能代替鸿蒙内核验收。
- [x] 完整本地 CI r26：Node 1,229 pass / 723 skip / 0 fail；React 七组 96/31/8/25/8/4/65、类型/lint 通过。skip 不算通过。
- [x] Root 全新源码目录执行 Metro、全部模块和官方 SDK 双 ABI 构建，1,032 输入前后不变；实际 HAP 的 15 个 rawfile、20 个 ELF 和编译后的 AppInfo 锁逻辑已独立核验。
- [x] API23/aarch64 独立模拟器保留 UID 20020073 更新 Main，同包首次/冷启动、网络 HTTP200、Files/SHA256/路径拒绝、元数据、锁竞争及 HUKS 0/1KiB/64KiB 读写/覆盖/删除和 65537 字节拒绝通过。
- [x] 同一 Main 进程 PID 31306 前后台切换后 RN 与图片恢复。原始日志记录旧 RNInstance destroy API 返回，随后新 RNInstance create 开始。Root 已查看实际截图。
- [x] 后续独立 owned 策略探针首进程实际 AppInfo.getInfo 连续读取稳定，原生/TM P256及私有HUKS发布检查通过；此结果单列，不能倒推 Main 默认 base 已调用。
- [x] 新r3独立探针UID20020080、PID18953→18987，实际安装ID fingerprint在同安装冷进程保持相同；空锁文件摘要预检、getInfo与私有HUKS store.restore均通过。旧r1/r2失败保留，见[设备专项](harmony-h19-a-private-policy-device-root-validation.md)。
- [ ] H19 B 原生绘制、C 全局 Boot/持久取消/outbox、完整原生 release/spec/artifact 签名准入和正式执行仍未完成。

HAP SHA256：`f67dce73b93867c5150b117002a7c28c72d6ae7bba6a2f7e9f8de5e9bb0384f0`。Root 重算 build-input runtimeId 为 `harmony:sha256:c711429e9ec3b75a778f8c6020878eca63f04fd9012643f014e3951b488ec4de`；这是构建输入标识，尚非正式发布证明。三项 host/release/control 配置仍关闭，原生正式执行门禁仍为 false。

暖恢复脚本首次把 RNOH 事件间的两个空格按单个空格匹配，导致解析断言失败。失败脚本/日志已保留，只对同一份原始日志修正空白解析，没有重做设备切换。前台框架回调标签未在最终转储中观察到，不能据此声称捕获了该标签，也不能把 destroy API 返回扩展为全部资源物理清理证明。

证据：[精确合入](../../artifacts/p1-harmony-app-info-lock-root-validation-r1/integration.json)、[构建包核验](../../artifacts/p1-harmony-app-info-integrated-build-root-r6/hap-validation.json)、[设备验收](../../artifacts/p1-harmony-app-info-device-root-r6/validation.json)、[前后台证据](../../artifacts/p1-harmony-app-info-device-root-r6/foreground-cycle-validation.json)。HUKS 结论仅来自模拟器，没有硬件安全等级证明；没有清除旧环境或旧应用数据。
