# C29 独立安全合同复核

2026-10-14，范围为 `foundation-config` client/native store、config-api、config diagnostic CLI。仅追加 config 回归与修复 config 所有权文件；未修改原生 ABI、HostDiagnostics、fixture、Root 总进度/统一 verifier，未启动 9800 常驻监听。Root/sdk_core 的 Android/iOS NativeSecurity 接线及设备证据另行验收。

## 实际发现、修复与交接

**P1：完整合法旧 sealed 文件回放可使冷启动忘记已收到的 module kill。已修复配置文件层的回放。**

原实现只有 secure enrollment boolean，加上当前 NativeConfigStore 实例的内存 version/maxRevision。复现实验：有效 rev1 无 kill→保存整个 body+seal；服务发布 rev2 kill demo_a→客户端实际验 P256、写入并关闭 demo_a；把完整 rev1 文件恢复到原路径→新 store/client 离线冷启动仍验 seal/原签名通过、接受 rev1 并开放 demo_a。不是修改 unsigned JSON，也不是 signature tamper；boolean marker 不能证明最高 revision。因此原先文档将完整文件回放列为限制不足以满足本期 C29，已通知 Root 并获授权修复。

现必需注入独立 **secure watermark provider**，绑定完整 scopeKey **及 AppInfo.installationId**，记录 `{version,revision}`。NativeConfigStore 在同一 `cfg-<scopeSHA前60>` OS 锁内验证旧 seal/record 与独立 floor 完全相等；旧 revision 或旧 version 的整文件恢复均拒绝。新回归的旧文件确实由实际 P256 config-api 发布并经 client sealed；新 client 对回放进入 storage-error、业务全部关闭、protected Recovery 保留。另用独立 Node OS 进程读取完整旧真实文件验证 `storage-watermark-mismatch`，不只依赖原进程内存。

源码已冻结，SDK 已收到精确接口并接线；Root 可构建，不需重编原生 ABI。本报告的 provider 是真实宿主文件系统上的独立 HMAC 测试 adapter，不是 Android Keystore/iOS Keychain 验收。设备必须证明实际 secure record 保留、文件单独恢复不会使 floor 降低。

## 当前冻结接口

`packages/foundation-config/src/native-storage.ts`：

```ts
type ConfigWatermark = Readonly<{ version: number; revision: number }>;
type ConfigWatermarkProvider = {
  read(scopeKey: string, installationId: string): Promise<ConfigWatermark | null>;
  advance(
    scopeKey: string,
    installationId: string,
    expected: ConfigWatermark | null,
    next: ConfigWatermark,
  ): Promise<boolean>;
};
createNativeConfigStore(files, {
  integrity,
  installationId, // trustworthy AppInfo 32 lowercase hex
  enrollment,
  watermark, // required, independent NativeSecurity secure store
  scopeKey?, maxBytes?, lockTimeoutMs?, operationTimeoutMs?, maxConcurrent?,
});
```

provider 只由可信宿主提供，不能使用普通配置文件或 unsigned module KV。secure namespace/key 必须包含 domain + 完整 scopeKey + installationId；Root/sdk_core 使用独立 secure namespace 和 canonical digest key。enrollment 与 watermark 不应使用相同 secure key。read 缺记录只能返回 null，损坏、读失败、非 bool enrollment、非整数/额外字段 floor 必须 throw，不能降级为首次。floor 数字为安全整数 >=1；store 强制精确 fields、版本/修订匹配。

`advance` 在配置 OS 锁内 CAS expected，next.version=old.version+1，next.revision>=old.revision；首次 expected=null、next.version=1。provider 拒绝下降或不匹配，成功返回 true；store 随后重新 read 确认实际 floor 已推进，不接受 no-op advance。Root/sdk_core provider 重读 strict secure JSON、比较 expected、检查单调规则，再 await NativeSecurity write。此处 OS 锁串行化同 scope 的合法 writer，不宣称 JS 或两个存储系统有原生跨介质事务。

持久一致性规则：

| enrollment | floor        | config 文件                                     | 结果                                                     |
| ---------- | ------------ | ----------------------------------------------- | -------------------------------------------------------- |
| false      | null         | null                                            | 真正首次，read null；首次 CAS 可登记                     |
| false      | 存在或有文件 | 任意                                            | enrollment-missing，拒绝盲目认领                         |
| true       | null         | 任意                                            | watermark-missing，关闭                                  |
| true       | 存在         | null                                            | record-missing，关闭                                     |
| true       | 存在         | 有效 sealed 文件 version/revision 与 floor 不同 | watermark-mismatch，关闭                                 |
| true       | 存在         | MAC/shape 有效且与 floor 完全相等               | store 可读，client 还必须验原 P256/scope/declaration/TTL |

首次 CAS：验候选与 expected→secure enroll→复查登记→advance floor→复查 floor→atomic file。后续 CAS 同样先 floor 后文件。取消、timeout、崩溃或磁盘失败若落在 floor 与文件之间，会保留不可用状态；不自动降低 floor/删除 marker/把旧空目录当首次。OS 锁保持到实际原生 read/verify/secure write/file write/release 完成，迟到 acquire token 在 finally 释放；dispose 等待这些物理操作。已发出的 atomic file 无撤销 API，若它在取消后完成且与 floor 一致，旧 client 不激活/通知，未来可信 client 仍可重验。

## 逐项复核结果

| 合同                   | 主机证据与结论                                                                                                                                         | 设备/集成边界                                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| 全合法 old file replay | 修复前可重现；修复后独立 secure floor 拒绝，新 OS 进程及真实 P256 client 冷实例回归通过                                                                | Root 必须实际恢复旧 pointer 文件，保持 secure floor，验证双端 storage-error/模块关闭                             |
| TTL 到期 kill          | valid cache 保留 signed kill；expiry 后全部受管业务关闭、默认 features；过期冷启仍重验原签名与 watermark                                               | 需真实等待 delivery/policy expiry，检查新 route 与新组合 launch，不能只看 label                                  |
| 启动 offline           | 未过期 cached config 原 seal/P256/scope/compiled declaration 逐次复验，不需要发请求即可恢复；无可信记录默认全关                                        | 双端真实断网/关 listeners、force-stop/冷启；native 持久不能由 Node 结果代替                                      |
| protected Recovery     | protected module 不受远端 kill、expiry、storage-error 默认关闭策略影响，service/schema 拒绝 protected kill；未知 module 默认拒绝                       | predicate 可用不等于页面存在；Root 必须映射 host-recovery 到实际内置恢复页，检查 failclosed 仍可进入             |
| same revision renewal  | 更换同 audience 有效短 reader 后，同 config/issuedAt 的 delivery expiry 可续期，revision不变但 secure version+1；服务上限为 min(policy,reader expiry)  | device 测新 credential 后真实更新；同 revision config/kill 改动被 client 拒绝，旧 version file 回放被 floor 拒绝 |
| OS 取消/迟到           | acquire 迟到、file write 取消、secure floor advance 取消、timeout 回归均释放锁；secure floor 已推进后取消不产生晚到 file，重开仍拒绝旧 file            | 需实际 NativeFiles/NativeIntegrity/security 队列，Bridge 失效/进程强杀释放与重启一致性待 Root                    |
| service 权限/CAS       | 有限 TTL scoped client/publisher/admin，client 写 403、撤销/过期拒绝；writer 在读完真实 streamed body 后再验权限；CAS/审计同事务，rollback 新 revision | HTTPS/正式部署、运维账号与 trust rotation 是环境门禁；loopback诊断不冒充 production认证                          |
| 发布 CLI/重启          | 实际 CLI 用 private access 经 HTTP history→CAS；重启保留 SQLite/私钥/revision/kill，过期内容以更高revision续发；不把generation重置回1                  | 两平台 all 是逐平台 CAS，中途失败检查各平台后重试；admin rotate 不撤销已签 envelope 的固有 delivery TTL          |

同 revision renew 不解除任何原 kill。更高有效 revision 可以解除；签名失败、scope/key/declaration 错或低 revision 新响应不会覆盖旧 signed kill。Expiry 有订阅 timer，同时 snapshot/入口即时检查；完全离线客户端不能预知服务最新 kill，旧有效配置的允许状态可持续到现有 signed expiry，这是明确的同步/TTL语义，不能把“已联网收到 kill 的回放防护”与“离线即时收到新 kill”混淆。

## 必须交 Root 的剩余门禁

1. **双存储 crash gap 的可用恢复。** floor-before-file 故意牺牲可用性以保持安全；client.refresh 在 bad cache 上 failclosed，不自动覆盖损坏文件。Protected Recovery 必须实际可达；受信修复需在同 OS 锁内取得并验证当前服务的完整签名/scope/schema、revision 不低于 secure floor，再按明确的单调恢复流程落盘。不能清 secure floor、凭旧文件、普通 logout 或无条件 reinstall 解除已知 kill。当前本包没有自动恢复写 API；Root 要明确恢复操作/门禁，不能将该 crash 情形描述为普通点击重试已解决。
2. **实际 NativeSecurity watermark/enrollment。** 两个 namespace 与 installationId 全隔离，strict JSON、失败不返回 null；真实 secureStore 持久 floor 与旧文件独立，签名/verifier/digest 的 raw key 不进 JS/日志。iOS 卸载旧 Keychain marker/floor 不能误认新 installation；同 installation 的缺文件/缺floor必须拒绝。测试 adapter 模拟了接口与 HMAC边界，未提供硬件 Keychain/Keystore证据。
3. **威胁边界。** 本期 first-party JS + 可信宿主 NativeSecurity provider；不承诺恶意 JS sandbox。恶意或系统快照同时回滚 secure floor/配置/安装身份，或提供伪造 provider，不属于单个文件回放防护能力。secure floor 是 OS 安全存储中的单调合同，不宣称硬件反回滚计数器。wallclock 仍由可信宿主提供；恶意系统时间回退不由签名/HMAC自动解决。
4. **真实入口统一门禁。** Root 需同时挡 route、新组合 launch、模块替换/重启入口，不能只显示 UI disabled。运行中的旧模块遵循 new-entry-and-next-restart，protected host/recovery 保留；Android/iOS 当前 build 的实际 screenshot/运行日志另存。Harmony实际 host/evidence另验。
5. **运维数据恢复与轮换。** config-api SQLite 单独从旧备份恢复会降低服务 policy pointer；已有客户端 secure floor 拒绝低 revision，这是安全阻断而非自动业务恢复。恢复环境要保留/修复发布最高 revision，重新发布更高有效 policy并审计；签名 key rotation 与已编译 trust 同步，不清 client watermark。诊断 admin/reader短TTL/loopback不等于生产密钥轮换、审计 retention、credential GC 或 TLS 部署已经验收。

## 可复验记录

新增 `packages/foundation-config/review.test.ts` 的 3 项实际 HTTP/P256/FS 回归：offline cold valid/expired + protected recovery + higher revision restore；same-revision reader续期/kill不变/伪造同revision内容拒绝；完整真实 signed/sealed old file 被独立 floor 拒绝。Native store 回归增至15，含独立新OS进程、先floor后file失败、missing/schema/no-op floor、旧同revision delivery、secure advance取消。已将最初“回放会被接受”的 characterization 改为真实修复后必须拒绝的回归，没有保留弱化成通过的假安全断言。

Node24.19.0 运行：

```sh
node --test services/config-api/service.test.mjs packages/foundation-config/*.test.ts packages/tooling/config-diagnostic-server.test.mjs
apps/mobile/node_modules/.bin/tsc -p packages/foundation-config/tsconfig.json
apps/mobile/node_modules/.bin/tsc -p packages/foundation-config/tsconfig.tests.json
```

全部36项通过（service5、client9、native15、runtime ABI1、fixture3、独立review3），source/tests严格TS与格式检查通过。这是主机合同回归的截点，不是C29或C01—C36/H01—H08全部交付声明。旧 native-config 文档的“marker不能阻止完整old file”是本次修复前状态；当前NativeConfigStore必须有独立secure floor，上述冻结接口/恢复边界优先。
