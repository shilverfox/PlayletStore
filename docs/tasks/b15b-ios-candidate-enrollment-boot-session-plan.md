# B15b iOS Boot / Session 入主接线最小计划

只读审计与下一片实施输入，不修改当前冻结 retention 5 headers、FoundationBoot/Session/AppDelegade、设备或服务。当前实现/79项结果见 [retention 窄片](b15b-ios-candidate-enrollment-retention.md)。本计划不改变 frozen wire，不开启生产，不把当前组件已验收等同于完整 Session v3 可运行。

## 实际调用链与必须提前的切点

`AppDelegade.swift:44` 在 RN 启动前调用 `FoundationBootLedger.beginHostBoot()`，其现有 native recovery UI 已处理 `recoveryRequired`。不必先改 RN Host 或给 JS 提供任意入主参数。

`FoundationBoot.mm` 当前链：

```text
beginHostBoot -> BootLocked -> BootRead
  missing state -> BootHasKey -> BootService -> BootSaveInstallation
  existing state -> BootTag -> BootKey -> BootService
```

`BootHasKey` 不纯只读：`BootService` 在缺 marker 时可生成随机 service 并写 `foundation-boot-installation.id`，即使随后 BootRead 决定 fresh。故 app-fixed candidate discovery 放在 BootRead/BootHasKey之后已经太晚。`BootLocked` 本身调用 BootRoot创建目录/state.lock；该互斥锁可保留为无身份含义的同步设施，但新增 fresh service/key/install/state动作必须在候选门禁之后。

`FoundationSession.mm` 当前链：

```text
attach -> FoundationBootLedger.withSessionGate -> FSLocked -> FSLoad
 FSLoad: read secret/bootstrap/anchor -> FMCRecover -> stable v2 decode
 attach: if nil -> create marker+secret+anonymous state
         else -> change bootId/realmId, clear refresh, revision+1 -> FSSave
```

因此 Session 入主恢复必须在 **第一次 FSLoad/FMCRecover、任何 fresh source 创建、任何 attach bump** 之前。单纯在 FSLoad返回之后检查会提前 GC inner 或用新 realm/source破坏准确 P/C绑定。Network、Debug 与 inspect/execute也直达 FSLoad；不能只改 attach 而让其它入口先吃掉 retained WAL。

## 最小文件 / 私有 API factor

建议新增小型 declaration-only `FoundationCandidateEnrollmentGate.h`，由 Boot调用，不将 Session static FS实现复制进 Boot TU：

```text
FoundationCandidateEnrollmentPreBootCheck()
  // disabled -> legacy path (no enrollment methods exposed)
  // enabled -> actual compiled native context + app-fixed provider discovery
  // never calls FoundationBootLedger snapshot/withSessionGate/BootService

FoundationCandidateEnrollmentBeforeSessionLoad(existingRoot, purpose)
  // caller already holds Boot -> Session
  // purpose attach/recovery vs old-v2-business are native enum, not JS string
  // pending enrollment: unique resume BEFORE ordinary recover/attach
```

C/ObjC-compatible declaration 可放新 header，真实实现放 FoundationSession.mm 的 FS helper定义之后，或者将同一 helper块 factor到 internal private header再由专用 .mm引用；优先前者以免大规模搬动 frozen FS算法。实现可直接复用新 FSCEP1Publication，无需 Boot include依赖 FS静态定义的 C++ header。新 C入口不 export React，不增加任意 source/key/locator参数。

需要 factor：

- BootLocked 在工作 block前、BootRead/BootService之前统一执行 preBoot check；覆盖 beginHostBoot/snapshot/reload/retry/getState/withSessionGate，不能只在 AppDelegade首次调用处加一次。对 BootService 的内部直接调用可加“本次 gate已通过”的 native scope约束；该信息仅同步作用域，不永久缓存 absence。
- 分开 Session 的 `FSExistingRootPath`（只规范可信 OS base、追加managed组件、lstat，不 mkdir）与创建式 FSRoot。候选预检不得因探测而先创建 Sessionroot/secret/bootstrap。Boot发现 OS latch/key但 source丢失时直接 unavailable，不能让 FSLocked先构造一个新空 source再判断。
- 在每次旧 FSLoad/FSSave普通恢复前加 enrollment barrier。active enrollment时旧v2 consumer拒绝，唯一 native attach recovery入口显式 resume；不能让旧 FMCRecover自动 GC。不能以“旧 decoder最后会拒schema3”替代此 gate。
- 已FINAL的稳定读取通过真实 readonly `configForEnrollmentStableSuccessor`+原 P/R/actual FINAL，不要求已GC的C。普通 FSP3 route保守拒永久 P/R可保留，不能为接线绕成裸 metadata writer。

## 启用与可信配置

默认仍 disabled，既有 v2应用不自动创建 P/R/OS candidate key或迁移。只有由可信构建配置提供 exact enabled/group/prefix/policy hash且最终 signed-artifact gate通过的包，才能走 enabled分支；没有配置或配置畸形不能降级为“候选不存在”。不增加 SecTask/csops 私有 API，也不把 policyHash字符串当运行时签名证明。

沿已冻结4个 Info标记：`FoundationCandidateKeyProviderEnabled`、`FoundationCandidateKeyAccessGroup`、`FoundationCandidateKeyAppIdentifierPrefix`、`FoundationCandidateKeySigningPolicyHash`。实际 Context必须来自 native可信构建输入，Info与编译输入同源且发行gate核最终签名；不得让 RN、启动参数或网络配置覆盖。跨发行历史 group/prefix/appId pinned且禁止由已启用状态降级为不受保护的legacy包；当前 gate尚未接真实CI发布，不能声称该发行门禁已运行。

建议 helper返回 typed Disabled / Absent / ExistingEnrollment，不向外发私有 P/R/credential/key；任何 SecItem错误、权限不明、多scope、missing protection均固定 blocked。不得捕获异常后返回 Absent。

## enabled preBoot矩阵

app-fixed query不需要 installation，准确固定service+compiled group即可发现整个 Sessionroot已丢之后的 OS orphan。provider锁释放后再取任何 Session锁，禁止 provider→Session逆序：

| OS / source现场 | preBoot结果 |
| --- | --- |
| 无latch/无key、无旧Session材料 | 允许继续既有首次启动；仍不在preBoot自动入主 |
| 无latch/无key、可信旧v2材料 | 允许Boot现有历史校验；是否首次入主由受控native Session分支决定 |
| key但无latch、多scope、坏latch/属性、SecItem错误 | 阻断，保留，不创建Boot service/install/key/state |
| INTENT/BOUND/FINAL，但Sessionroot/secret/bootstrap/P/R关联缺失 | 阻断，不新建source或清OS材料；INTENT允许R尚未创建的合法first-window，不能把缺P/C当首次 |
| 可信INTENT/BOUND/FINAL、完整原source或已提交target | Boot不重写其Session事实；同Session.attach事务按实际phase恢复，再考虑realm attach |

preBoot在Boot OS锁下查询provider，释放provider后检查只读现有Session材料；必要时使用已有Session OS锁的 **load-only** 分支读取，并在Session→provider序内重验。不要从持provider锁的discover callback等待Session。进入attach仍必须再次核准确OS状态/材料，不能用早前absence的缓存抵抗跨进程变化。

对“无latch无key但存在P/C/temp”同样不能当fresh：准确 pending prepare只有在真实source稳定且能完整恢复准确字节时才入主；否则 blocked保留。不能先BootService fresh写 marker再走这个判定。

## 同 attach前恢复和schema3限制

`FSCEP1Publication.resume` 已按真实OS phase分派：absent先prepare/bind，INTENT只bind，BOUND/FINAL直接publish/resume。它会保持旧source public fence/credentials/receipts、完成FINAL再GC；不得在其前重建 boot/realm 或令generation/revision跳变。

恢复完成并不意味着旧 attach能运行：旧 FSCheckState/FSSave仍v2-only，新 FSP3.writeV3仍严格metadataOnly，**不能复用该writer放宽写public fence**。下一片需要明确的 native schema3 attach reducer，至少固定同installation/environment、generation不变、revision准确+1、新boot/realm、原 public/credentials/receipts/resources全部保留，refresh/pending处理沿 frozen生命周期语义。该 reducer需真实fullcodec/受保护普通commit，并单独验收。只有 native可信输入可以调用，不能桥接任意before/after JSON。

在 reducer及四域producer/cleanup/ACK尚未齐的阶段，允许先交付 enabled preBoot+early recovery的安全门禁，但schema3业务attach应明确 unavailable/unsupported并保留target，不给旧Host假ready，不接旧v2 arrayACK。此为下一可独立验收切片，不是完整v3运行完成。

## 下一回归矩阵

- 调用真实 BootRead/BootService/BootLocked：whole Sessionroot丢失且OS INTENT/BOUND/FINAL或orphan key时，Boot installation marker/service key/state与Session新secret均零创建；错误不可Absence。
- App cold / retry / RN reload / getState二次realm都过同门禁；旧Boot健康/故障计数、release health/cancel协议不变，不凭重建Root重置历史。
- Session.attach真实调用：在原source/原realm下完成准确resume，强杀每个入主cut后新进程仍在bump前恢复；旧Network/Debug/execute/inspect并发不能抢先ordinaryGC。
- INTENT R尚无时允许真实first-bind；已有R丢key、BOUND缺source、FINAL缺P/R、whole-root loss严格拒绝且不新建；FINAL无C/WAL只永久P/R+真实stable校验。
- 两真实进程OS锁图 Boot→Session→provider；source检查与provider重验跨进程变动不误判fresh，没有provider→Session等待。
- 默认disabled与未配置包不自动入主；enabled但坏compiled policy/group权限错误必须blocked。真实签名gate与设备Keychain另验，不能用host模型标作端上结果。
- schema3 attach reducer单列，旧v2消费者前置拒绝与新capability未就绪保持；真实SDK编译、同source snapshot与独立FS/SwiftCrypto故障回归必需。

本页只落可实施切点与限制。Root审阅后再解除对应Boot/Session源码 ownership；当前79项冻结输入保持不变。
