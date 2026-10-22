# B15b iOS candidate key enrollment 独立边界审查

状态：只读审查，2026-10-15。审查对象为 `b15b-candidate-key-enrollment-proposal.md`，SHA256 `c51bb5a75866022f51e96253fbca250ba552c1104fd9bca4a19ecdfdbac8aac2`。未修改该提案或任何 runtime、fixture、设备、服务；以下 API 是待实现接线建议，不是能力完成证据。

结论：Root 提议的五项收敛方向可实施。冻结时必须同时写入“可信签名构建与历史 access group 不变”前提；仅有 compiled group 字符串和一次查询结果，不足以证明历史 Keychain 不存在。无须引入远端系统，也不采用 iOS 私有 entitlement API。

## 1. access group 与 absence

Apple 主文档说明：显式查询未加入的 group 可以得到 `errSecItemNotFound`；不指定 group 的查询匹配全部可访问 group，Add 则采用默认 group。因而新协议的 Read/Add/Update 都必须显式使用同一可信 group，不能回退默认组或遍历任意 entitled group。[Apple Keychain sharing](https://developer.apple.com/documentation/security/sharing-access-to-keychain-items-among-a-collection-of-apps)、[kSecAttrAccessGroup](https://developer.apple.com/documentation/security/ksecattraccessgroup)。

Apple DTS 又说明 iOS 13 起未授权 group 的查询通常返回 `errSecMissingEntitlement`，更早版本可能只表现为无匹配。公开材料存在版本差异，协议不能依赖某个 OSStatus 来证明 entitlement；`errSecInteractionNotAllowed`、权限错误、坏结果、未知状态均 blocked，不按缺失处理。[Apple DTS](https://developer.apple.com/forums/thread/114456)。

本机 iPhoneOS27.0 SDK 实查：`Security.h` 的 `SecTask.h`、`SecCode.h` 引用在 `SEC_OS_OSX_INCLUDES` 内，iOS Security headers 未提供公开 `SecTaskCreateFromSelf`/`SecTaskCopyValueForEntitlement` 声明。本片不使用 `SecTask`、`csops`、私有声明或运行时符号查找绕过。SDK 公开的 SecItem Add/CopyMatching/Update、WhenUnlockedThisDeviceOnly 与错误常量可用。

最小可信构建门禁应验证**最终签名产物**的实际 `application-identifier`/App ID prefix、实际 `keychain-access-groups` 与 compiled exact group 一致；不要只验证项目 entitlements 源文件，也不要猜 `TeamID + bundleID` 就是实际 App ID prefix。[Apple App ID prefix 技术说明](https://developer.apple.com/library/archive/technotes/tn2311/)。Simulator 和真机签名产物分别验，不以模拟器通过替代发行签名。

这个门禁在“受信构建、group 自协议首次启用起固定”范围内可排除 wrong-group 查询误判。精确 Add INTENT 仍必须检查成功并原样重读；duplicate 只重读核同一计划，任何错误/未知结果不继续创建 key。但 Add 不能排除**历史组变更**：旧 G1 中已有 BOUND，新版合法签入 G2，G2 查询无结果且 Add 可成功，仍看不到 G1。发布门禁必须拒绝 candidate group、App ID prefix 或 app 定位域变更；未有显式迁移协议时为 unsupported。不能把这个范围外情况宣称为运行时自动发现。

## 2. app-fixed discovery 与 Boot 前置

同意 Root 后续给出的更小 iOS locator：key service=`foundation.session.candidate.hmac.v1.<appHash>`，account=`<scopeHash>`；latch service 仍固定 appHash/account=`state`。P 的 keyId 仅为绑定字段，不参与自由定位。无 installation/SessionRoot 时仍能精确查该 app 的 key service，避免扫描同组 SecureStore 的其它 service。Android appHash.scopeHash alias 不在此 iOS 取舍中改变。hash 输入继续使用冻结 TEXT 编码，不能把旧 source UUID 大小写规范化后再绑定。

具体 discovery query 为 GenericPassword + **exact service、exact trusted group、synchronizable=false** + ReturnAttributes + 数值 MatchLimit=2，不指定 account；0 个匹配只是候选 absence，仍须上述受信构建/历史 group 前提；1 个匹配校验返回 service/group/account(scopeHash) 格式；2 个匹配即多 scope/重复 blocked，不需要判断是否还有更多。后续读取 key 内容、Add 全部 exact account。不要批量 ReturnData、默认组 fallback 或 MatchLimitAll。数值上限与 attributes 查询由本机 SecItem.h 和官方公开 API 支持。[SecItemCopyMatching](https://developer.apple.com/documentation/security/secitemcopymatching(_:_:))。锁屏、查询失败、重复/畸形项都不进入 fresh；属性查询成功不等于受保护 key 数据可用，后者仍须精确读取验证。

实际 `FoundationBoot.mm` 的 `BootService()` 在 marker/ledger 都缺失时会生成新随机 service 并写 marker；`BootRead()` 会经 `BootHasKey()` 走到该分支。最小挂点应在 `BootLocked` 内、**任何 BootRead/BootService/BootKey(create)/BootWrite 之前**调用只读 app-fixed discovery gate，且覆盖 begin/snapshot/retry/reload 等能够触发 BootService 的入口。只在 Session.attach 后阻断太迟。

建议最小 private API（不暴露 RN）：

```text
CandidateDiscoveryBeforeBootInitialization(compiledContext)
  -> verifiedVirgin | existingEnrollment(stage, exactNativeLocator) | unavailable
CandidateRecoverBeforeSessionAttach(existingInstallationContext)
  -> verifiedFinalBinding | exactInitialPublishAuthority | blocked
CandidateLoadForCredentialMint(currentNativeSession)
  -> FINAL-verified private key operation
```

`verifiedVirgin` 只在受信固定 group 配置、完整 app-fixed discovery 和原 Boot/Session 已有历史检查同时成立时允许原有 fresh 路径。发现旧安装 latch/key，而 SessionRoot/secret/P/R 丢失，必须在新 Boot service/install 生成之前 blocked。正常既有 enrollment 则交 Session 锁内恢复，不让 Boot 误建新身份。锁顺序仍 Boot→Session；有 Module inventory 时 Module→Boot→Session，发现函数不能反向等其它域。

## 3. INTENT、BOUND、FINAL 权限切分

- INTENT 且尚无 BOUND：仅原提案第7节全部成立时允许首次绑定当前合格 key；不能称为“证明原 key 未变”。R 一旦存在就只验证，坏 R 不当缺失。
- BOUND 之后：P/R/key 缺失、替换、TAG 不符均终生 load-only blocked；不能以原 INTENT 重建。BOUND 只授权 exact 初始 C 发布及私有 possession 验证，**不授权正常 credential mint**。
- 正常 mint 必须 FINAL 且每次核验 P/R sealed bytes、固定 latch binding、当前 key possession、当前真实 Session/floor；仍另验业务 pending/fence/expiry/admission。
- FINAL 初始 commit version 相等时要求 exact 初始 cipher/tx/floor；后继 version 更高时依赖真实稳定 loader、完整 schema3、相同安装与单调受保护 commit，不把 public generation 较大当后继证明。历史 P/R/FINAL 的初始 floor 不要求永久等于当前 floor，避免阻断正常 successor 写入。

现 composite `FNCFinish` 会在 target 验证后删除 `outer.prepare`，因此 orchestration 必须明确这个真实 cut：C 已 GC、FINAL 尚未写。提案已有“目标已稳定、FINAL 缺失→核准确目标与 after tuple 补 FINAL”分支，应冻结为独立允许路径：认证 P/R/BOUND+possession、精确初始目标 cipher hash/inner tx/完整 after floors/asset 关系都成立时补同一 FINAL；该分支不能因 C 缺失去重建/重新发布 C。若无法获得全部 after 证据，则保留现场 blocked。仍需发布 before/prefix 时 C 缺失必 blocked。

## 4. 预算与最小验收

同意 P 完整 sealed≤64KiB、R≤8KiB、latch≤4KiB；P/R 正式文件与一个各自 atomic temp 的额外保留为 `2 × (65536 + 8192) = 147456` bytes，必须在写 C/P 或推进 OS INTENT/key/floor 前纳入现有 16MiB framework-owned 峰值。其它遗留 temp 仍按实际 bytes 计费，不能双计已纳入的固定项，也不能放宽 C、Session、普通 WAL 上限。Keychain 系统数据库物理占用不在可证明的 app 文件峰值内；latch 4KiB 指编码内容边界。

实施验收至少覆盖：wrong/缺 group、历史 G1→G2 构建拒绝、锁屏/错误不当 absence、exact service discovery 0/1/2 scope 与大量无关 SecureStore 项互不干扰；whole SessionRoot+Boot marker/ledger 删除时 Boot 零新 service/key；INTENT 首绑各 cut、R 存在 key 替换、BOUND 缺 key/文件全 blocked；目标提交后 C GC/FINAL 前 kill；FINAL 正常连续 successor 与旧 cipher 回放；147456B reserve exact/+1 在任何新 OS 状态前零推进。需要实际新 provider 与真实 Keychain 的后续证据；本次仅 SDK/源码/官方 API 审查。
