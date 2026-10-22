# B15b iOS native-private candidate OS provider

状态：独立 provider 已实现，尚未接入生产 Session/Boot/Host，也未开放 capability、自动入主或迁移。设计依据为 [Root 决策](b15b-candidate-key-enrollment-root-decisions.md) 与 [独立边界审查](b15b-ios-candidate-key-enrollment-review.md)。本片只改新 header、新 native harness 与本文；既有 Session、Boot、codec、WAL/prepared/composite 算法和纯 canonical helper 未改。

源码：[FoundationSessionCandidateKeyProviderV1.h](../../apps/mobile/ios/Boilerplate/FoundationSessionCandidateKeyProviderV1.h)。密钥保留在 C++ class 私有方法内，不提供 key getter、任意 MAC、React export、删除/重置/替换 key 入口。调用冻结的 FCKP1 possession 与 FSCV3 credential helper，不另造 canonical。

## 可信配置与 OS 边界

`FSCK1BuildContext` 显式提供 `appId/accessGroup/appIdentifierPrefix/signingPolicyHash/configurationEnabled/installation`。启用默认 false，group/prefix/policyHash 缺失为固定 `E_KEY_ENROLLMENT_UNSUPPORTED`，且先于锁文件或 SecItem I/O。appId 必须匹配实际 `NSBundle.mainBundle.bundleIdentifier`。installation 可为 nil 以支持 whole SessionRoot 丢失后的 app-fixed 只读发现，所有 mutation/密码操作要求准确安装上下文。

`signingPolicyHash` 是编译前已知的可信 CI policy 摘要，不是签名产物 hash，不构成运行时 entitlement 证明。provider 不读取 SecTask/csops，不把传入字符串当最终签名验证；后续受信 compiled 配置必须受独立**最终签名与跨版本固定 group**发行门禁约束。外部 artifactEvidenceHash 不回填 binary。目前没有生产配置构造器或现有入口 import，因此默认不可用。[最终签名 gate 的 Info 字段由 Root 负责，provider 不自动读取不可信 JS/运行参数。]

定位精确遵循 Root：

```text
key service = foundation.session.candidate.hmac.v1.<appHash>
key account = <scopeHash>
latch service = foundation.session.candidate.enrollment.v1.<appHash>
latch account = state
appHash = SHA256(TEXT(appId))
scopeHash = SHA256(TEXT(appId) || TEXT(installation))
```

TEXT 为 U32BE 长度与原样 ASCII Id bytes。所有 OS 查询/更新/创建都使用 GenericPassword、精确 service、显式可信 group、synchronizable=false；除 discovery 外均精确 account。key/latch 的返回 service/group/account、accessible 属性必须正确；accessible 缺失或不是 WhenUnlockedThisDeviceOnly 均拒绝。返回 sync 若存在必须 CFBoolean false；SDK 未保证非同步项总返回该属性，缺失时依赖明确的 `synchronizable=false` 查询约束，不虚构一个模型专属必返字段。key 返回数据必须 NSData32。

discovery 对 exact key service 使用 ReturnAttributes+数值 MatchLimit=2，无 account、不批量 ReturnData、不跨 group、不扫描其它 SecureStore service。公开 [SecItemCopyMatching](https://developer.apple.com/documentation/security/secitemcopymatching(_:_:)) 支持数值大于1的匹配上限，本机 iPhoneOS27.0 SDK SecItem.h 亦定义 CFNumberRef maximum results。0/1/2 为候选 absence/唯一合法 scope/多 scope blocked；1 项仍核 account 为 scopeHash，且有 latch 时必须对应其安装。`discoverApp` 的结果只是发现事实：历史 latch 但缺 key 仍返回历史，绝不据此授权使用或重建；Boot consumer 还未接入。

所有非预期 SecItem 状态、锁屏/权限错误、解析错误、畸形/弱保护属性均 blocked。`errSecItemNotFound` 只表示本次受信固定 group 下的候选缺失，不能独自证明 group 获授权或旧不可见 G1 没历史；发行 gate 必须阻止无迁移协议的 group/prefix/app locator 变更。[Apple access group 说明](https://developer.apple.com/documentation/security/sharing-access-to-keychain-items-among-a-collection-of-apps)。

## 私有 API 与阶段授权

| 方法 | provider 本身保证 | 必填受信 native adapter 的责任 |
| --- | --- | --- |
| `discoverApp()` | 精确 app-fixed latch/scope 发现；没有 fresh/ready 授权 | Boot/Session 处理实际历史、无安装及权限错误 |
| `recordIntent(latch, initialCheck)` | 仅无 latch/无 orphan key 时 Add，或同 INTENT 精确幂等；不回退阶段 | 认证准确 P/C/source/floors、预算、初次权限与孤儿文件 |
| `ensureFirstKey(intent, firstWindowCheck)` | 只有同 INTENT、尚无 BOUND/FINAL；精确 load 或 SecRandom32+Add；未知写结果拒绝 | 原提案第7节全部 first-binding 条件，R 已存在时不得迎合新 key |
| `firstPossession(target,intent,targetCheck)` | 只有 INTENT，key不外露，返回冻结 canonical 的 TAG | 认证 P/C 并核准确 target；不能只查阶段布尔 |
| `recordBound(bound,target,tag,bindingCheck)` | 仅 INTENT→BOUND 或同 BOUND，精确 key possession 验证再 Update | R sealed bytes hash、P/R target/tag 精确对应与耐久读回 |
| `recordFinal(final,target,tag,targetCheck)` | 仅同 BOUND→FINAL 或同 FINAL，完整 floor/tx/hash 关联及 possession | 初次稳定目标全部 after 事实，或已 FINAL 的合法稳定 successor；C GC 后不得重建 C |
| `verifyBoundPossession(target,tag,latch,bindingCheck)` | 同 BOUND/FINAL load-only；缺/替换 key 失败 | 重新认证原 P/R 与 exact target/tag、sealed binding |
| `credentialCommitment(target,possessionTarget,tag,final,bindingAndSuccessorCheck,currentAuthorityCheck)` | 必须准确 FINAL、同安装/app，现 key possession 成功才计算固定 credential commitment | P/R、当前真实稳定 Session successor，以及当前 pending/fence/expiry/四域准入 |

Binding 回调显式接收 immutable latch、准确 possession target 和 TAG；credential 回调接收准确 credential target。所有回调必填且在 provider OS 锁内执行，不得获取上游锁或重入 provider。未实现真实 P/R/source/C orchestrator，回调类型不是授权证明，任何生产接线都必须提供真实 adapter，不能用 noop。

Add duplicate 仅精确重读核同一对象；首次 key duplicate 仅在仍符合 INTENT 初绑窗口时 load，不能声称证明原 key 未变。Add/Update 返回未知或错误，即使 OS 可能已提交，也不假成功；后续独立调用重读实际状态，只有准确同阶段/同对象才幂等。已有 BOUND 后 key 缺失/变更永不 create/recreate；正常 credential 操作必须 FINAL。无 delete/update key API。

## latch 与锁

Latch 采用原提案 exact 字段，`bound/final` 显式 null；FINAL 保存完整 iOS protected commit tuple `{formatVersion:1,version,digest,transactionId}`，version 为 safe 正整数，digest/tx 必须准确对应初始 candidate hash/session tx。新 tx 使用小写 UUID。已有 base 字段不换计划，BOUND hash 不改，FINAL 不回 null、不换另一 tuple。

只持久 sorted-keys/noSlash canonical JSON，完整≤4096B；读前大小/UTF8/noBOM，exact schema 与精确数值校验，再重编码逐字节相同。拒绝相同值重复键、escaped 等价键、trailing、扩展表示、非法 UTF8、布尔版本与 rounded NSDecimalNumber；clone 前检查原 NSNumber 精度。raw JSON 的非 canonical 空白/科学记数亦拒，因这是无旧兼容负担的新 private purpose。

provider 使用原 SessionRoot 外的可信 OS ApplicationSupport base，只规范该 OS base，再追加受控 `foundation-candidate-keys-v1/provider.lock`。受控目录/文件拒 symlink、特殊文件、宽权限、非 owner/hardlink；lock fd 使用 NOFOLLOW/NONBLOCK、fstat regular 与 flock 三秒单调时限。整个操作在进程 mutex+真实跨进程 flock 内 fresh 读取、验证、推进、readback，finally 释放。顺序 Boot→Session→provider；涉及 Module 则 Module→Boot→Session→provider。root 丢失时 provider 不新建安装/secret；只有独立锁目录可能创建，Boot 前置历史阻断仍待接线。

## 可复现验证与证据范围

```sh
FOUNDATION_IOS_CANDIDATE_PROVIDER_TESTS=1 node --test packages/foundation-native-metadata/ios-candidate-key-provider.test.mjs
```

新 harness 编译并调用**同一生产 header**，包含 exact SecItem 主机模型、真实 host filesystem/fsync、CommonCrypto、真实两进程 flock 与四阶段 SIGKILL。模型的 native proof 文件逐项验证原 target、binding hash、初始 floor 与 credential request；刻意拒绝坏 proof。它仍是模型，不是实际 P/R/source/C 或完整授权链。

另以不映射任何 SecItem 的新 TU 对 arm64 iPhoneOS27.0 SDK 编译真实 provider，确保真实 Security 声明/类型可用。SDK compile不执行Keychain。没有操作 host Keychain、设备、模拟器或正式 app/service。

验证覆盖：disabled/缺 group/prefix/policy；discovery0/1/2及1500无关 service；旧安装无 installation/orphan scope；随机32B与 first-window 重试；INTENT/BOUND/FINAL 退回拒绝；每次正常 mint FINAL 门禁；same/wrong duplicate；权限/锁屏/未知错误；实际返回属性；BOUND/FINAL 缺 key、变 key/短 key；必填证明与 exact target/Rhash/业务 request；跨安装/计划/tx；canonical 重复键/数值/字节错误；unknown reply 与四个真实 SIGKILL cut；两进程 key 创建、stale first-window；lock FIFO/symlink/OS base alias；随机、Add、Update 失败零新推进。测试错误只含固定码/公共计数，失败比较也不打印 key/TAG/private bytes。

尚未完成：真实 Keychain 端上本轮验证、实际最终签名发行配置、Boot 前置接线、P/R/source/C orchestrator、147456B 文件预留集成、真实 Session/producer 授权与自动迁移。旧 B15a Keychain 实验不作为本片证据。
