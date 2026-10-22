# 发布组合健康结果持久上报队列

## 交付范围

本项修复本地健康事务成功后仅在内存发送一次 HTTP 回执的缺口。共享 Runtime 与 NativeComboStorage 现在保留 sealed `healthOutbox`；进程中断、网络离线、凭证无效或本地删除失败均不能使待上报事件消失。服务端沿用现有真实 release API /health 的历史决策验证和 SQLite 幂等记录，无需修改服务。

仅处理经过原生健康证明的 healthy。当前 failed 路径没有等价的精确原生 outcome journal，**failed 报送持久化仍待开发**，不能把未经原生确认的失败标记当作权威结果。

## 事务合同

`RuntimeOptions.healthReporting` 配置 `{scope:{appId,environment,channel},installationId,send?}`。scope 与 installationId 必须使用宿主持久身份。已有 outbox 时，身份缺失/改变、scope 或 scopeKey 不符均 failclosed。缺 send 允许保留事件；不会模拟 ACK 或假称 reported。

健康状态按下列顺序持久化：

1. 容量与预计存储字节数先于原生 prepare 检查。原生在 deadline 内持久化 exact pending 健康事实。
2. 共享 current + healthCommit marker + `awaiting-native` 事件以同一 sealed CAS 落盘。native-first 冷恢复也执行同一 CAS。旧协议无 outbox 的 native pending 或 shared marker 会在恢复时补入事件；空间不足则保留事实与 journal 阻断，不静默漏报。
3. 原生精确 ACK 后再读取原生证明，必须为 acknowledged，且 scope/release/launch/generation/origin boot 全部相同。返回成功但未持久 ACK 不算成功。
4. 共享 clear marker + 事件变为 `ready` 以同一 CAS 落盘；只有 ready 事件允许发送。
5. sender 返回 exact `{accepted:true,duplicate:boolean}` 后，重新读取共享状态并核对同一事件；仅以成功 CAS 删除该事件。服务已接受但客户端丢响应/被 kill/本地删除失败时，冷启动重发相同 installation + launchId，服务幂等去重。

事件只保存 launchId、releaseId、generation、platform、origin bootId、status，outbox 保存 scope/scopeKey/installationId。不会持久化访问 token、下载 grant、请求 headers 或 URL。

## 显式发送与容量准入

`runtime.flushHealthReports()` 返回 `{acknowledged,pending,configured,deferred}`。Host 在冷恢复完成后、新 markHealthy 成功后及网络恢复重试时显式调用；HTTP 失败与本地健康事实分开处理，不把离线改判成 artifact failure。

未提供 sender 时 configured=false，pending 为真实队列数量。存在 launching/shared health marker 或健康事务正在执行时不冲洗队列，避免为删除事件而改变活动 launch ticket revision。发送期间另一进程创建新 launch，发送者在回读时 deferred，事件继续保留；CAS 冲突不删除别的事件，可以幂等重试。并发发送可能重复 HTTP，是预期的至少一次交付。

队列硬上限 32 条，组合记录上限 36。beginLaunch 在 claimFreshRealm 和调用方 native begin/render 之前进行容量准入；prepare 在下载安装与 generation 更新之前检查容量。第 32 条已经预留的 pending 健康事实仍能无新 realm 地完成 ACK、变为 ready，然后拒绝下一个 launch。若升级碰到 32 条旧 backlog 外另有未预留 accepted fact，保留全部 journal/组合并明确阻断，不能丢弃旧事件凑空间。

prune 保留所有未确认事件引用的组合记录，即使它已不再是 current/previous/candidate；服务 ACK 后才允许后续 CAS 剪除不再被引用的记录。旧 SDK 对新 optional 字段会 failclosed，因此回滚到不认识 outbox 的旧 binary 不是可用的读写迁移方案；不得删除新状态来绕过。

## Transport

SDK 导出 `createHttpHealthReporter`：HTTPS 默认；HTTP 仅显式允许 loopback 内部测试。每次发送调用注入 credentialProvider，拒绝缺凭据；服务只接受 HTTP 200 与 exact accepted/duplicate 回执。fetch/body 读取共用真实 AbortController 超时，流式回复限 4096 字节，不依赖 AbortSignal.timeout 或 TextDecoder 全局。

该 helper 在主机 streaming fetch 上实际验收。正式 RN Host 可以注入现有原生网络 JSON sender，并在每次尝试刷新短期凭证、严格验证 ACK；主机测试不代表 RN 网络 transport 或设备密钥验收。

## 验收 checklist

- [x] 正常 A+B 健康事务与 native-first/shared-marker/native-ack 三窗口，新 storage/runtime 冷恢复后才能发送。
- [x] 假原生 ACK 返回但未持久化，事件继续 awaiting-native 且零 HTTP 发送。
- [x] legacy pending 恢复补事件；legacy 无 healthOutbox 字段保持兼容，不在读取时改写原字节。
- [x] 满队列零新 realm/零 native prepare，旧字节/事件/关联组合不变；合法第 32 条完成原生 ACK 后可冲洗。
- [x] scope/installation 错配、坏队列、重复 launch、未知字段、错误服务 ACK、缺凭据均 failclosed，不删除待发送事件。
- [x] 多代 current/previous 推进后旧未报告组合仍保留；确认后可 prune。
- [x] 实际 HTTP/SQLite 服务使用正常 app/modules/upload/complete/gates/publish/channel CAS 流程；真实客户端 Node 进程在服务 ACK 后、本地删除前 SIGKILL，冷进程保留并重发。
- [x] 真实服务重启、丢响应、离线、凭证拒绝、本地删除写失败、发送期间竞争新 launch，事件均可幂等重试；每 launch 服务只保存一条记录。
- [x] Runtime + production NativeComboStorage + real fsync/rename/Python flock 桥主机回归 43/43（存储/outbox 22 + 原 Runtime 21）。日志：`artifacts/p1-batch14-health-outbox-tests.log`。
- [x] App 严格 TypeScript 检查通过，日志 `artifacts/p1-batch14-outbox-mobile-tsc.log`（成功无输出）；源码与测试 Prettier 检查通过。
- [ ] Root 正式 Host durable installation + native sender 接线后的 Android/iOS 新 binary 运行、断网重启与服务计数证据。
- [ ] 鸿蒙正式消费端对应原生证明/存储/网络接线与设备证据。
- [ ] failed outcome 的原生权威 journal 与持久报送设计、实现和验收。

本项只修改共享 SDK、测试与本任务文档。没有操作设备、正式诊断服务、当前 fixtures 或原生 Boot。主机健康 producer 为显式 FS journal fixture；真实 Node SIGKILL/HTTP/SQLite 验证不等同于移动端进程 kill、Keychain/KeyStore 或硬件断电验证。

## SDK 冻结输入

- src/index.ts：`4a1e4a10541a3a20122ae6d1458905bc3b11d46438b401e0baf1c6b21e71917b`
- src/native-storage.ts：`0750bd66a0088b514561703b02f79417c94e8df15a3b33314e2529ed0067c663`
- src/health-outbox.ts：`d2a4751953a27afbf3c83d2ea8369ebee08e25cbf729dbf189db70df4a6aaae9`


Root B14宿主接线：ReleaseHost在创建Runtime前取得持久installationId，注册healthReporting；每次sender重新申请短期control-plane凭证，整体flush预算8秒覆盖provision和nativePOST，要求HTTP200且exact {accepted:true,duplicate:boolean}后才交SDK删事件。冷恢复后、markHealthy完成后显式flush；失败留队列并30秒重试，卸载取消native IO并清timer。实际React调用方44/44包含离线nativeACK后留存→冷重发原launch、缺duplicate与202伪ACK拒绝。尚无包含此源码的双端新包运行证据，B13r2不能代替。


## B14完整新包实际双端闭环

- [x] 使用已冻结B14 Android APK/iOS simulator executable+bundle（p1-batch14-build-snapshot.json），保留现有组合generation7与安装身份。
- [x] 两端baseline原生健康acknowledged/shared无launching、healthCommit为空、outbox为空。
- [x] 实际关闭9500/9501服务，socket探测均connection-refused；保留数据冷启动release profile，双模块本地执行完成后原生ACK准确匹配、shared journal已清，ready原事件各1条；真实服务SQLite无该launch。
- [x] 对两端执行真实外部进程停止，没有写客户端队列；重启同密钥持久服务，normal publication仍generation7，获取新的短期控制面凭证后冷启动。
- [x] 原先离线launch在真实SQLite health表各恰好1条、release/platform/generation/launchId/outcome=healthy准确；当前新launch也healthy，ACK后两端队列为空。
- [x] installation/scope与generation不变，无host/release failure penalty。
- [ ] 设备端“服务已ACK、客户端尚未删队列”切点的杀进程/重复ACK矩阵；此项目前只有真实HTTP/SQLite子进程模型证据。
- [ ] failed outcome的原生/shared持久journal和重试队列仍待开发；本轮只覆盖healthy。

独立运行证据：artifacts/p1-batch14-health-outbox-actual/{baseline,offline,online}/、offline-validation.json与online-validation.json。读取原生/shared密封文件只作观测，没有独立验证原生MAC，不解密Session或读取业务token。进程停止/服务恢复、SQLite查询及socket失败均为真实操作。iOS仍simulator，不声称真机Keychain/商店签名验证。为后续复现，B14 enabled信任fixture与完整一方源码已冻结；仓库默认release/config/upgrade诊断fixture恢复enabled=false，运行中已安装B14包不受此默认恢复影响。
