# B10 / C29 显式受信恢复

2026-10-14。B9 已验证的正常 read/refresh、secure floor 和双端 online/offline/kill/expiry 门禁保持原有行为；B9 快照不包含本文新增恢复能力。本批仅修改 config package/tests/docs，未修改原生 ABI、Host/ConfigDiagnostics、运行 fixture 或端上状态，未启动工作区9800服务。Root/sdk_core负责显式恢复入口接线和 B10 双端验收。

## 已冻结最小接口

client 新增 `recoverTrusted({signal?}):Promise<Snapshot>`。正常 `refresh` 在缺失/坏/旧缓存上继续 failclosed，永不自动调用恢复。恢复必须由可信宿主的明确操作触发，不提供 clear/reset/downshift secure 状态的 API。

ConfigStore 增加两个可选能力，NativeConfigStore 实现：

```ts
type ConfigRecoveryFloor = Readonly<{ version: number; revision: number }>;
type ConfigRecoveryStore = ConfigStore & {
  readRecoveryFloor(
    key: string,
    signal: AbortSignal,
  ): Promise<ConfigRecoveryFloor>;
  recoverTrusted(
    key: string,
    expectedFloor: ConfigRecoveryFloor,
    next: Readonly<{ body: string; seal: string }>,
    signal: AbortSignal,
  ): Promise<boolean>;
};

// 上述 store 能力仅供可信 client 管线使用；UI/业务不得自己拼 body/seal。
await client.recoverTrusted({ signal: ownerScope.signal });
```

无上述 store 能力时返回 `recovery-unsupported`，不切换到内存/普通 KV，也不发请求。`NativeConfigStoreOptions.now?` 为本批新增可选测试/时钟注入，默认 Date.now，须与 client 使用同一可信墙钟。实际 Host 两者默认 Date.now，不需改原生接口。其它 B9 bindings、secure enrollment/watermark namespace/key 和文件路径不变。

## 受信管线与不变量

1. client 将恢复过程置于现有有界 operation（默认10秒/可注入1—60000），关闭业务入口、保留 protected Recovery。读取可信 store `readRecoveryFloor`；store 在配置 OS 锁内检查有效 secure enrollment + secure floor，返回只含 version/revision 的冻结对象，完全不读旧配置文件。缺 marker/floor、坏协议、同实例 floor 下降均拒绝。首次未登记的 scope 仍走普通首次 refresh，不以 recovery 建立丢失的历史。
2. **本次在线重新取配置**：调用编译 scope/origin 与安全 credential provider 的 transport，不读取本地旧 signed file作为来源。独立 verifier 校验 P256签名、编译key、完整 app/environment/channel/platform/runtime/audience、compiled declaration、schema和TTL。client 不知道网络物理状态，transport 合同必须实际请求受信服务，不得返回旧磁盘缓存或本地mock。诊断 loopback provision/synthetic audience 仍仅内部能力，生产用安全账户 credential provider。
3. signed revision 必须 >= secure floor.revision；内存尚持 last-good 时，同 revision 的 config/issuedAt 也必须保持一致。新 sealed body.version=floor.version+1，maxRevision为验证后的 revision，kills来自原 signed config。body/输出仍限UTF8字节，坏seal/不安全整数拒绝。
4. store 在 **同一真实配置 OS锁**内再次读有效 enrollment + floor，验证 expectedFloor精确相等。先验候选MAC/shape/version/revision/当前TTL，再调用 secure provider `advance` CAS；next version严格+1、revision不下降，成功后复查实际 secure floor。候选必须来自上述可信 client 管线，store本身不是 P256 verifier，不应向业务导出任意调用权限。
5. floor推进成功后再次查TTL/取消，然后atomic file；提交后检查协议/取消/TTL。文件只来自本次可信新 envelope，不信任缺失/坏/旧文件。client仅在完整持久成功且未取消/未过期后发布 fresh snapshot。更高有效 policy 可按正常服务策略解除业务 kill；任何 secure floor清空或下降始终禁止。

**同 revision 恢复的可信边界：** floor记录version/revision，不记录每个历史policy的digest/kill列表。冷实例恢复同 revision，依赖受信P256签名服务的不可变历史合同，而不是把坏文件当作相同内容的证明。config-api只有CAS新revision发布，publisher无法原地编辑旧revision；rollback也是新revision。实际HTTP回归尝试用旧expectedRevision修改kill得到409，当前signed policy/issuedAt/kill不变。同revision允许本次有效 reader 的交付TTL续期，不能用服务端旧备份较低revision恢复。若签名密钥/历史存储本身被恶意控制或同revision历史被管理者直接重写，不属于本期 first-party host/provider 信任边界；不得将签名当作抵御已失陷签名权威的保证。

## 竞争、故障、取消和恢复限制

- 两个恢复先读同floor、各自在线验签后竞争，只有一个expected-floor CAS可成功；另一方得到`storage-conflict`并保持关闭。明确重试可重新读新floor/重新在线验签，不降版本、不盲目覆盖。
- NativeStore沿用 lockTimeout10秒、operationTimeout15秒、maxConcurrent8与所有late IO锁保留规则。readRecoveryFloor/recoverTrusted与普通操作一样有界/响应取消；外层client operation也有deadline。OS锁必须保持到已经发出的secure write/file write实际终结，迟到 acquire token必须释放，dispose等待物理终结。底层永不返回的原生调用仍无法靠JS强行回收。
- secure floor先于file，不构成跨存储原子事务。advance后崩溃/取消/expiry/file failure可能留下 floor>file 或缺文件，**继续关闭**；这次新增的显式恢复可以基于仍有效的enrollment+floor再取在线可信策略、version+1完成下一次落盘，不需要降低或删除floor。
- 若已经发出的atomic write在取消后完成且与floor一致，它是合法sealed新文件；旧client不激活/通知，之后client逐次复验。若取消在secure advance内，advance可以最终完成，但check禁止后续晚到file；重开保持watermark mismatch，须再次显式恢复。
- 缺/坏 secure marker或floor不能由旧文件或网络较低revision凭空重建。恢复失败时defaults/features不开放业务；host-recovery仍可达。此类secure metadata故障需要可信运维恢复完整安全状态或独立迁移流程，当前API故意不提供erase/reset捷径。
- service从旧SQLite备份恢复低revision时，旧签名仍可能有效，但recover拒绝`stale-revision`，floor/file不改。服务恢复须保持最高revision并重新发布不低于其可信水位的策略，不能清客户端floor。系统快照同时回滚secure storage/安装身份与文件，或恶意JS/native provider不在此API的文件级反回放保证内。

错误通过稳定 ConfigError code呈现。raw transport/provider错误（可能带Bearer、secure payload、旧坏file字符串）转为`transport-unavailable`或`recovery-failed`；snapshot/订阅不含secret。无新日志输出、rawkey/credential、任意JS/URL控制字段。

## 本批主机证据

新增 `packages/foundation-config/recovery.test.ts` **9项**，使用真实Node24 HTTP config-api、SQLite（含实际backup恢复）、P256签名/独立验证、宿主FS、POSIX flock、独立HMAC测试secure-floor provider：

- floor-first文件失败形成gap，正常refresh仍拒绝，explicit online recovery version+1修复且kill保留，冷实例重验可读；missing/badfile恢复，缺marker/floor不登记且不发transport。
- 服务真实SQLite checkpoint备份→后续rev2 kill→恢复旧数据库→合法signed rev1，被securefloor2拒绝；坏文件和floor字节/水位保留。
- 两个client并发恢复同floor，OS锁+expected-floor CAS仅一个成功，另一方失败，最终无锁残留。
- 原签名坏、账户scope错、expiry错拒绝；transport/provider含secret的异常未泄露；不写坏配置/不推进floor。
- transport late cancel不落file/不推进；secure advance内cancel保持锁至物理完成，advance后的expiry不落file，之后新的有效policy显式恢复成功。
- 实际publisher试图同revision改kill收到409，服务当前policy不变；有效同revision恢复仍保留kill。pre-abort无dispatch、timeout有界、unsupported不发请求/不降级。

全C29主机截点 **45/45**（B9原36项+B10恢复9项），严格source/tests TS、Prettier通过：

```sh
node --test services/config-api/service.test.mjs packages/foundation-config/*.test.ts packages/tooling/config-diagnostic-server.test.mjs
apps/mobile/node_modules/.bin/tsc -p packages/foundation-config/tsconfig.json
apps/mobile/node_modules/.bin/tsc -p packages/foundation-config/tsconfig.tests.json
```

这些是主机合同证据，不冒充原生Keystore/Keychain或双端B10运行。Root/sdk_core仍需接实际明确Recovery操作，Android/iOS验证：保持securefloor而破坏/删除pointer→普通refresh持续关闭→在线explicit recovery重验并写新version→真实业务kill保持/恢复策略生效、protectedRecovery可达；离线恢复失败；缺floor/marker禁止恢复；竞争、取消/强杀gap后再次显式恢复。B9已有online/offline/replay/expiry设备证据不能自动计作B10 recovery证据。

## B10 Root双端实际恢复验收

Root已将显式recoverTrusted接到内部宿主真实操作与原生launch测试参数。普通refresh不触发恢复；显式操作等待正在进行的refresh结束，停止后续轮询，独立在线验签并推进缓存安全水位。仅可信内部参数可自动请求本次诊断恢复，生产宿主不能启用。

- [x] Android/iOS各missing、坏JSON、旧合法sealed全文件replay三类故障全部通过。只修改公共配置pointer，不改secure enrollment/floor/安装身份；普通冷启动storage-error关闭A/B并保留recovery，显式在线恢复fresh，新file version提高。
- [x] Android实际targeted encrypted metadata hash证明enrollment不变，普通失败启动floor不变；恢复后floor密文改变且新file version上升。iOS不dump Keychain，以严格native API条件及安装摘要/新file版本作限定推断，不能说读取了Keychain字节。
- [x] replay来源为同B10最终runtime/scope的实际历史合法文件，独立P256验签；native MAC/floor继续拒绝旧版本。恢复后未finally写回旧file，没有删除secure历史。
- [x] 真实ADB暴露stat引用与exec-out cat缺文件仍exit0问题，工具已修：可靠shell probe、shell -T读取/size核对、只有明确missing允许null。bad/replay替换保持App UID/mode/SELinux并App UID读回，不能以权限错误代替损坏拒绝。两次失败原证据保留，第二次缺pointer经真实recoverTrusted修复；不覆盖为pass。
- [x] 持久工具tests默认18pass+1ADBskip，Root启用独立临时文件ADB后19/19。B10完整共享源码冻结截点397/397，后续B11统一回归419pass/1skip另行记录。
- [ ] 本批仍是policy producer，未表示ReleaseHost/router/Debug/运行中业务module已被真正kill。离线显式恢复、缺secure元数据、平台级并发/取消/各提交点强杀完整矩阵和生产credential provider仍待，不用主机9项替代端上门禁。

复跑CLI：`node packages/tooling/accept-config-recovery.mjs --platform android|ios --fault missing|bad|replay --output artifacts/<unique-directory>`；replay需`--old-cache`指向同scope实际历史文件。前置需同已编译内部fixture、源测试开关显式启用、30秒内健康配置报告；本次验收后源fixture已恢复disabled，编译内部验收包仍含启用配置。不能为新环境重放随意旧scope文件。

证据：[B10验证截点](../../artifacts/p1-batch10-validation.json)、[Androidmissing](../../artifacts/p1-batch10-android-recovery-missing-v2/report.json)、[Androidbad](../../artifacts/p1-batch10-android-recovery-bad/report.json)、[Androidreplay](../../artifacts/p1-batch10-android-recovery-replay/report.json)、[iOSmissing](../../artifacts/p1-batch10-ios-recovery-missing/report.json)、[iOSbad](../../artifacts/p1-batch10-ios-recovery-bad/report.json)、[iOSreplay](../../artifacts/p1-batch10-ios-recovery-replay/report.json)、[ADB工具实际专项](../../artifacts/p1-batch10-config-recovery-tool-root-adb-test.log)。
