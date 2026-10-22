# C03/C25 原生启动账本工作包

2026-10-14，主 agent 实现，harmony_baseline 独立审查和 reload 守卫整合。完整 C03/C25 仍按总清单验收。

- [x] Android Application / iOS 实际编译的 AppDelegate 在执行 JS 前写入 pending；未完成的上一轮启动累计失败，连续三次进入纯原生恢复页。
- [x] 独立 HMAC key、真实 OS 排他锁、fsync/atomic replace；既有账本验签失败、缺 key 或 key 存在但文件缺失均 fail closed，不创建空历史。
- [x] Android key 随应用卸载移除；iOS 以受保护安装标记选择 Keychain namespace，标记随正常升级迁移。旧原型无标记时必须先验证既有账本 HMAC，才能复用原 namespace；有标记时删除账本不能创建空历史。卸载重装无旧文件时创建新 namespace，跨设备备份/恢复仍需独立验收。
- [x] 原生 boot epoch、单原生模块实例归属、releaseId/launchId/generation 匹配，旧实例和旧回执拒绝。
- [x] 宿主二进制更新仅重置宿主失败；保留 releaseFailures 并结算旧 releasePending，不自动解除组合阻断。
- [x] 原生 release pending 使用单调时钟 15 秒期限；迟到 healthy 计失败。JS 同时校验绝对和单调时钟，计时器延迟不能代替期限校验。
- [x] 显式 retry 只复位宿主启动失败，保留业务数据及 release 失败历史；账本不可读时禁用 retry。
- [ ] 冷启动、reload、缺文件、篡改、缺 key、升级、超时及重试全部实际双端运行证据。
- [ ] 全局 RN reload 前守卫；本批守卫覆盖 `FoundationDebug.reload`，DevMenu/Command+R 等独立重载路径仍须补齐。
- [ ] 三端崩溃分类/原生捕获、完整数据迁移兼容、正式 credential provider、设备发布/停止/回滚矩阵。
- [ ] 共享组合存储与原生启动账本跨存储事务。共享 markHealthy 完成但原生 ACK 失败时，宿主显式显示未确认；不能把已提交健康的 shared ticket 再次假装回滚。

内部诊断参数 `foundation.boot.fault=before-js` / `-FoundationBootFault` 在写入账本后终止进程，证明未完成启动恢复机制，不能宣称捕获了真实 native crash stack。内部 retry 参数仅用于同一机制自动验收；默认发行构建均关闭故障注入。

鸿蒙对应实现和可信 v3 制品见 [harmony-update.md](harmony-update.md)。暂无可连接鸿蒙设备，真实三端门禁保持未通过。

## 本批实际验收

- [x] 双端最终内部Release的连续三次JS前终止→纯原生恢复页→显式retry恢复；Android系统自动重启top Activity，实际三次death/四次start由OS日志确认。
- [x] 双端已有独立key时移走state文件→纯原生恢复页且retry禁用；恢复原HMAC文件后正常启动，未清业务文件或组合水位。
- [x] iOS保留原数据迁移旧prototype namespace，revision15→17；再实际install容器UUID变化后marker摘要不变、revision17→19并正常启动。比较releaseFailures为空，只证明该实际样本，非空blocked release升级仍待。
- [x] 新正式A+B组合通过SDK健康和native ACK，两端hostPending=false/releasePending=null，shared launching=null。
- [ ] JS阻塞后的native超时回执实际注入、非空失败记录/损坏marker/缺key/升级/回退完整矩阵、reload纯原生转场和所有其它重载入口、真实native crash捕获、跨存储事务门禁。

证据：[Android启动](../../artifacts/p1-batch8-android-boot/report.json)、[OS实际重启](../../artifacts/p1-batch8-android-boot/fault-process.log)、[Android缺账本](../../artifacts/p1-batch8-android-boot/missing-ledger.xml)、[iOS启动](../../artifacts/p1-batch8-ios-boot/report.json)、[iOS缺账本](../../artifacts/p1-batch8-ios-boot/missing-ledger.png)、[iOS升级](../../artifacts/p1-batch8-ios-marker-upgrade.json)、[双端native ACK](../../artifacts/p1-batch8-native-combo-ack.json)。
