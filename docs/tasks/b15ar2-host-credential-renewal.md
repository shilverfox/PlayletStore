# B15ar2 Host 控制面凭据提前续期

状态：Root 双端新包与端上跨期验收通过。本项修复闭环，整体平台仍开发中。B15a 原有二进制及失败报告保留；冻结SHA和命令见 `artifacts/p1-batch15ar2-host-credential-renewal-source.json`，权威截点见 [B15ar2验收](../../artifacts/p1-batch15ar2-validation.json)。iOS 为模拟器 app，不是发行 IPA。

## 根因与最小修复

升级与配置两个Host原来都仅在 `credential.expiresAt <= Date.now()` 时重新provision。内部诊断provider签发600000ms凭据；`BootHost.tsx` 的轮询每次完成后再等待60000ms。真实服务 `services/config-api/service.mjs:210` 签名delivery的到期时间为 `min(policy expiry, credential expiry)`；升级API把current路由映射到同一Config服务，使用相同规则。

因此在第600秒之前的成功轮询仍得到相同credential到期时刻。Config的expiry timer和UpgradeController自身deadline会准确发布不可用；Upgrade admission已经entered时永久记restartRequired，Config已经running的lease记restart-required。稍后的poll虽可换新证、刷新相同revision，安全闭锁仍保留。这是两处Host缺少提前续期造成的可用性问题，不能通过解除闭锁修正。

新增 `apps/mobile/src/foundation/host-credential-cache.ts`，两Host复用：距离凭据到期不超过120000ms时，在下一次请求中重新provision。每个请求最多尝试一次；有效但短于120秒的凭据仍可使用，不循环换证。provider结果仍经两Host各自严格schema，cache再核对准确audience及当前有效期；abort/dispose后的迟到结果不会缓存或发送。

失败不会给旧签名delivery延长有效期：本次请求失败，由现有client保留尚有效的签名缓存，下一次正常poll再尝试。到真实expiry仍关闭；重新联网或后续续期成功仍不能复活已关闭realm。policy自己的到期、mandatory升级、签名、scope、revision/issuedAt、防回滚与持久化策略全部保留。120秒只是正常60秒poll的提前量，不保证进程被挂起、超过到期的网络阻塞或短TTL也能连续运行；这些场景仍应安全关闭并fresh realm。

cache不承诺独立无限并发或singleflight；实际两个消费者都经 `ConfigClient.operation` 拒绝busy重入，HostConfiguration另外序列化refresh/recoverTrusted。没有加入递归重试、自建后台定时器或秘密日志。dispose丢弃内存凭据，凭据不写入持久队列。

## 验证

新增 `packages/foundation-app-upgrade/credential-renewal.renderer.cjs`，16/16通过。实际调用Host factories、ConfigClient、UpgradeController/admission与ModulePolicyGate；native transport/persistence是明确的模拟边界，签名与MAC使用Node真实P256/HMAC，时钟/定时器可控。

- 两域分别复现旧expires-only cache：第600秒进入不可用/闭锁，换新证后闭锁不解除。
- 两域分别执行25个60秒poll跨多个旧10分钟边界，提前续期且实际admission/running lease无瞬时restart；revision及issuedAt保持不变。
- 两域分别验证renew失败时旧有效policy仍可用、真实expiry关闭、随后renew成功仍闭锁。
- 两域分别验证同revision改issuedAt被拒、短TTL一次请求只换一次证、错audience不发送policy请求、abort后迟到凭据不发送且不复活已dispose控制服务。
- helper独立验证过期凭据、错audience、取消和dispose；不把120秒margin当最短TTL。

完整app-upgrade renderer：4 suites、31/31。真实Config API隔离HTTP/SQLite/P256定向测试 `issuing credentials cannot exceed issuer permissions or lifetime; delivery validity is bounded by credential expiry`：1/1。mobile `tsc --noEmit`、三文件ESLint、Prettier通过。

```sh
PATH=<bundled-node>:$PATH apps/mobile/node_modules/.bin/jest --config packages/foundation-app-upgrade/jest.config.cjs --runInBand
PATH=<bundled-node>:$PATH node --test --test-name-pattern='issuing credentials cannot exceed issuer permissions or lifetime' services/config-api/service.test.mjs
```

上述模型测试不替代端上证据。Root 已独立完成新包与实际运行，结果如下：

- Android/iOS 完整 Release 构建、二进制和源码归档、保留数据覆盖安装通过。原生和共享运行时输入与 B15a 一致，本次仅 Host JS 变化；制品 SHA 独立记录。
- 正式匿名会话冷启动两端各 9 项通过。双端连续运行 693 秒，实际跨过原始两类凭据有效期，签名策略 revision/issuedAt 未改变，运行环境不变、失败计数不增，缓存得到新的有效期。
- Android 同一进程持续运行；最终实际 AX 中 A/B 均可见，没有重启提示。iOS 证明运行环境与签名缓存持续，遗留系统弹窗仍在，不宣称完成交互验收。
- 随后 Android 真实前台 VIEW 链接触发下载及同进程 RN 重载，Debug active 和模块 A 可见；再冷启动清除新增的 51 个调试文件，原有 204 个发布文件逐项哈希不变。
- 双端 generation 8 的原生健康 ACK、共享空队列和真实服务 SQLite 各一条对应 healthy 记录通过。未重置安装标识、密钥或安全水位。

证据：[跨期运行](../../artifacts/p1-batch15ar2-credential-soak/summary.json)、[前台调试](../../artifacts/p1-batch15ar2-debug-foreground/summary.json)、[冷启动清理](../../artifacts/p1-batch15ar2-debug-foreground/cold-cleanup-summary.json)、[健康记录](../../artifacts/p1-batch15ar2-health-readout/validation.json)。原 B15a 失败保持 failed。

追加发现：升级刷新失败提示会在之后成功刷新时仍保留。本次 r2 包不包含这项 UI 状态修复；Root 已在 B15b 源码中补清除当前刷新错误，保留其他打开动作错误，16/16 回归和 strict TS 通过，待后续新包验证。

## Release token链只读核对

`ReleaseHost.tsx:508–533` 每次启动resolve都重新provision；`:336–363` 每次health report尝试也重新provision，未共享这两个Host的10分钟credential cache，未发现相同的“长期缓存至到期才renew→entered升级admission闭锁”链。

Release `/resolve` 的独立artifact grant由 `services/release-api/service.mjs:131–134` 签发五分钟；下载服务还检查原签发credential是否revoked/expired（`:230–232`）。`validator.ts:441` 每次取文件grant检查原decision expiry。native installer每文件创建不可变headers快照，其 `context.request` 不会联网重新resolve一张新grant；长下载/到期可能失败，现有prepare走本地完整combo fallback。这里不是本次修复范围，不能把Host提前续期宣称为Release长下载grant续期已实现。本轮没有修改该链。

## Checklist

- [x] 根因确认、两Host最小接线、共享cache。
- [x] 旧行为反例、修复后实际controller/admission、失败安全边界回归。
- [x] 类型/静态/格式检查，源码SHA冻结。
- [x] Root 新包、保留数据安装、双端跨10分钟及 Android 前台调试/冷清理验收。
- [ ] iOS 实际系统弹窗/摄像头交互、物理设备与其余平台能力门槛。
