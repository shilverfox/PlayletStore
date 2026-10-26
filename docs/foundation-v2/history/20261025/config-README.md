# Foundation Config · C29 / B9-13

跨端无Node/RN依赖的严格TS策略实现，必须注入真实transport/verifier/digest/**integrity**/atomic store；没有unsigned、内存或普通KV隐式fallback。接口见`src/index.ts`，数据schema见`src/schema.ts`，服务HTTP见`services/config-api/README.md`。

```ts
const client = await createConfigClient({
  scope: {appId, environment, channel, platform, runtimeId, audienceId},
  declaration: compiledDeclaration,
  trustedKeyIds: compiledKeyIds,
  digest: nativeSHA256,
  verifier: trustedNativeP256Verifier,
  integrity: {
    seal: (scopeKey, body) => native.seal(scopeKey, body),
    verify: (scopeKey, body, tag) => native.verifySeal(scopeKey, body, tag),
  },
  store: atomicSealedStore,
  transport: ({scope,signal}) => getCurrentFromCompiledOrigin(scope,signal),
});
await client.refresh({signal: moduleScope.signal});
client.snapshot();
client.isModuleEnabled('demo-a');
const remove = client.subscribe(snapshot => reconcileRoutes(snapshot));
remove(); client.dispose();
```

固定scope是完整app/env/channel/platform/runtime/**audience**，由可信宿主提供，不由网络响应改变。账户/环境改变时取消旧factory/refresh、dispose旧实例并创建新scope；不得只替换transport token。factory可传signal；timeoutMs默认10秒（1—60000），maxTtlMs默认24小时（1—86400000）。digest初始化、缓存读取、transport、verification、seal和CAS有整体deadline，底层自身仍必须有界/响应取消，不能靠JS强行回滚已开始原生原子提交。

scopeKey为SHA256(domain+完整scope+declarationSha256)，签名payload的declarationSha256必须等于编译声明的规范SHA256（包括modules/protectedModules），native HMAC/完整性scope正是这个64hex。配置缓存只存`{body,seal}`；body canonical JSON内含schemaVersion、scopeKey、version、maxRevision、last原signed envelope、kills。read后先verify完整性，再严格验证原签名/可信key/context/schema/TTL；unsigned version/kill不能可信，修改body即拒绝。读缓存过期原签名仅恢复水位和kill历史，不启用过期features。

store合同：`read(key,signal)`仅在**真正首次**不存在时返回null；已使用scope记录丢失/损坏、key失效必须throw。`compareAndSwap(key,expectedVersion,{body,seal},signal)`必须真实OS/process锁内CAS，version匹配且未取消才将body+seal原子提交；强杀时不可留下半record。不要用普通JS Map lock冒充native跨进程锁。可复用root既有FoundationFiles CAS wrapper，并将其外层revision映射到body.version；读时只返回body/seal。完整性可包装existing NativeIntegrity；所有raw HMAC key保留native。

HMAC解决篡改、跨scope移植、unsigned水位，不是硬件单调计数器；**恶意重放整个旧的合法sealed备份**不能单靠HMAC在新进程识别。storage必须保护正常状态不回退/不把已有scope删除伪装首次，恢复流程同步恢复高水位/查询可信当前服务。设备/系统级rollback威胁或持久marker/secure-watermark迁移由native store实现及验收，不能以Node测试宣称解决。在线旧revision必拒绝；同实例检测存储水位消失/下降并failclosed。root需要以真实native seal/CAS/强杀/冷启动复验此合同。

运行策略：

- 首次未获可信配置：compiled默认features，所有受管业务module关闭；protected host/recovery始终保留。
- 有未过期last-good且网络不可达：cached features/kill继续可用。
- signature/schema/scope/key/revision被拒：features回compiled默认，最后可信kill保留；不写入坏配置。
- policy/credential交付有效期到期：默认features、所有受管业务module关闭；保留maxRevision与原kill，直到获取有效配置。snapshot和入口检查即时检查时钟，订阅有expiry timer。
- 缓存/完整性/存储失败：storage-error、业务入口关闭，不回退unsigned或盲目覆盖损坏记录；受保护恢复页可处理问题。
- 更高有效revision可以明确解除kill；回退必须由服务发布新revision。同revision只允许相同config/issuedAt，credential续期可更新交付expiresAt，但服务不延长policy本身期限。

mode固定new-entry-and-next-restart。`isModuleEnabled`是入口/新launch门禁，不提供运行中卸载任意JS的能力；router和组合Runtime整合由root进行。protected modules不被expired/kill阻断；未知module拒绝。features声明仅typed boolean/有限number/枚举string；不执行表达式/JS、不动态改SDK endpoints/capabilities/trusted keys。wallclock必须由宿主提供可靠时间，不能把签名当作抵御恶意系统时钟回退的保证。

listeners只收冻结的公开snapshot，不收token/URL/原signature异常；dispose取消进行中请求、timer和订阅，保留sealed高水位以防下次账号重入降级。Node测试使用实际P256/HMAC和主机FS，仅是测试adapter，未宣称native持久验收。严格检查`tsc -p packages/foundation-config/tsconfig.tests.json`；无新npm依赖。

B10 原生 store 可选恢复能力提供显式 `client.recoverTrusted({signal?})`：在线重新验 P256/scope/decl/TTL，基于独立 secure floor 单调推进后修复缺失/坏文件；普通 refresh 不自动恢复。必须已有完整 enrollment+floor，缺安全元数据拒绝重建，不提供 clear/downshift。冻结接口、同 revision 历史信任边界及验收见 [`config-recovery.md`](../../docs/tasks/config-recovery.md)。
