# H19 A 原生生命周期与签名准入：总控验收

2026-10-18。SDK 兼容版精确 21 个文件已合入，完整 H19 仍待 B/C。

- [x] 原生 owner 绑定具体 context、WindowStage、page 和 generation；可见状态与 active 分开，后台同步撤销准入，后续新 Realm 等待旧 Realm 关闭。
- [x] 原生 P256 配置验签、作用域与 TTL/revision 校验、独立 HUKS alias/domain/private root，以及 floor/cache 失败关闭已落地。
- [x] 独立复核发现的锁竞争码、unlock 漏 close、主错误被覆盖三项缺陷已修；保留原失败反例，新实际类反例 4/4。
- [x] 官方 ArkTS 兼容修改限原 21 路径内的四个文件，保留两次实际编译失败，第三版完整双 ABI HAP 成功。
- [x] Root 独立解包核验 1,030 源输入及 15 份真实 Metro 产物；实际图和当前原生回归 234/234、0 skip；另有上述 4/4。
- [x] Root 独验 HAP 的 15 rawfile、20 ELF、实际编译的关闭开关和生命周期入口，并独立重算 runtime/base 构建标识。
- [x] 合入后 CI r25：Node 1,211 pass / 723 skip / 0 fail；React 七组 96/31/8/25/8/4/65、类型与 lint 通过。
- [x] 官方更新安装保留 UID20020073；API23/arm64 同包首次 PID22450、冷启动 PID22506，RN、图片字体、安全区、HTTP200、Files/SHA256/路径拒绝、元数据、HUKS 0/1024/65536及超限拒绝、OS 锁竞争通过。
- [x] 切换至已有独立探针再返回，同一主进程 PID22506 恢复 RN；原始日志有 `destroyAndUnregisterRNInstance STOP`，随后 `createAndRegisterRNInstance START`。未清理任何旧应用数据。
- [ ] 真实模块绘制证据、原生最终健康提交、失败 outbox/ACK 与完整 B/C 尚未完成。
- [ ] 三个内置配置和原生正式执行开关继续关闭；没有正式远程模块执行或完整健康授权结论。

HAP SHA256：`37a46c7d0a43136cc93c2f35e4f8dd9563d4a7fba1725f1736dccb59640be37a`。

源码 digest：`cf683ba7bd573eccd63162b0c8d882628b6c9b7a1eaf109d399523a99fe7d51f`。runtime 标识属于构建输入标识，不能替代签名发布 attestation。

前后台观测边界：首次自动汇总错误地要求两次 hilog dump 的前台条目数量递增，断言失败已保留。最后一份 dump 没有该 UIAbility 前台条目，故不登记“观察到该条前台回调日志”；同进程恢复及 RNOH 销毁/重建证据独立成立。见[范围更正](../../artifacts/p1-harmony-h19-a-device-root-r3/foreground-cycle-scope-correction.json)。不把这组日志扩称为所有底层资源物理关闭证明。

私有 floor 的 HMAC 认证不阻止有权限回滚完整旧私有文件的主体重放合法旧记录；严格防回滚仍需独立可信水位或时间权威。模拟器 HUKS 不证明真机硬件安全等级，尚无跨冷启动持久凭据内容专项结论。

[精确合入](../../artifacts/p1-harmony-h19-a-sdk-root-validation-r3/integration.json) · [独立 HAP 核验](../../artifacts/p1-harmony-h19-a-sdk-root-validation-r3/hap-validation.json) · [实际设备结果](../../artifacts/p1-harmony-h19-a-device-root-r3/validation.json) · [SDK 冻结交接](../../artifacts/p1-harmony-h19-a-sdk-r3/HANDOFF.md)
