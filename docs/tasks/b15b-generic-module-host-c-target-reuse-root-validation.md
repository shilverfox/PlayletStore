# 管理器C：不可变配置目标的准确查询与重复发布

- [x] Root审查四路径、独立63/63零skip与严格tsc通过，完整814候选源码归档核验后精确合入四文件；既有诊断/gate/CAS/provision规则保留。
- [x] 新增bootstrap-only `GET /v1/apps/:appId/targets?platform=…&runtimeId=…`，仅准确两query、拒重复/未知/非空body；401/403权限和app/target两种404分开，200 exact appId/platform/runtimeId/declaration。查询不改表或audit，重启后持久数据可读。
- [x] 原POST对已存在tuple仍409，不upsert。管理器在首服务写入前检查全部target，gate后再查全部再建缺失项；只有准确404 target-not-found表示缺失，声明完整沿既有service canonical validator比较。既有validator本就规范化集合数组，本修复没有引入新的宽松比较。
- [x] 真实短生命周期CLI连续发布两次、default门禁拒绝后显式发布、同身份restart prepared/provision503后显式发布，共四次成功；同release/generation1，两端配置revision各1..4，target保持2。
- [x] 已有异声明和16类坏响应在预检拒绝，两SQLite全表无变；真实并发创建409仍失败、不产生channel CAS。不能据预检声称跨服务并发事务原子性。
- [ ] 短CLI仍使用synthetic bundler，尚无此修复下的新身份完整Re.Pack/原生包/设备运行。Root合入后的完整CI另行执行，旧实际r1不改标。

详见[冻结实现说明](../../artifacts/p1-batch15b-generic-host-c-target-reuse-r1/implementation.md)与[Root核验脚本](../../artifacts/b15b-root-generic-host-c-target-reuse-r1-acceptance.py)。
