# B15b 首次入主私有持久化格式与提交顺序

Root 批准的实施输入，接续 [入主决策](b15b-candidate-key-enrollment-root-decisions.md) 与 [初始 P/R 字段](b15b-candidate-key-enrollment-proposal.md)。只新增 native-private purpose，不改冻结 core、Session payload、credential/possession canonical 或既有 C/普通 WAL 格式。本页不是功能验收，生产默认仍关闭。

## P/R 格式

P body 沿初始提案 exact 13 字段，R body 沿初始提案 exact 15 字段（包括 `possessionTag`）。除下述受约束的 `source.authentication` 扩展外禁止额外字段、JS key/locator 或自引用；所有新原生 UUID 为小写36字符，历史 `source.fullFloors` 的旧事务大小写、anchor payload/tag 原样保留。普通 Id、Hex32、UInt 沿既有规范；native NSNumber/BigDecimal 原值必须在任何 clone/序列化前验证，不能舍入后再校验。

两份新文件共同使用 exact envelope：

```text
{ formatVersion: 1,
  enrollmentTransactionId: lowercaseNativeUUID,
  cipher: canonicalBase64(existing-installation AEAD bytes) }

AAD = ASCII(purpose) || LF || ASCII(actualBinaryAppId) || LF
   || ASCII(verifiedInstallation) || LF || ASCII("session") || LF
   || ASCII(enrollmentTransactionId)
P purpose = session-candidate-key-enrollment-v1
R purpose = session-candidate-key-binding-v1
```

outer/body enrollment tx 必须相等，app/install/algorithm/canonical version 必须匹配真实 native context；跨 purpose 不能解密。Android 使用原安装 Keystore AES load-only，iOS 使用原安装 material 对应 CryptoKit，不能在缺 key、坏 secret/bootstrap/anchor 时 create 或 fallback。

新私有原文采用严格 UTF-8、无 BOM、exact canonical JSON 读回一致；未知/重复 decoded key、非法 surrogate/精度/语法/trailing/base64 全拒绝。原生完整编码与 AEAD 输出决定容量：**整个 raw envelope** P≤65536B、R≤8192B。若合法字段最大组合达不到硬上限，验证真实最大输入与 raw 超上限拒绝即可，不用未知 padding 假造 exact 边界。

native proof 必须逐项确认：

- P.source.sessionSchema=2；P.source.sessionCipherHash/fullFloors 与真实稳定源及 C.source 完整相同；
- P.compositePrepareCipherHash=SHA256(Craw)，P.sessionTransactionId/candidateHash 与 C 准确 inner tx/candidateHash 对应；
- R.planCipherHash=SHA256(Praw)，其余 app/install/keyId/enrollment tx/challenge/source hash/C hash/inner tx/candidate hash 与 P/C 完全对应；
- R.possessionTag 是冻结 possession canonical 的32B HMAC；OS INTENT 固定 SHA256(Praw)，BOUND 固定 SHA256(Rraw)。

codec、AEAD 和文件读回成功只证明格式/材料一致，不能替代当前源、四域资源或业务授权。

## Source2 来源认证扩展

新 P 的 `source` 在原 `sessionSchema/sessionCipherHash/fullFloors` 之外增加 typed `authentication`，原 R 和 OS FINAL 仍绑定整份 P 的原始摘要；不增加 journal。该字段只有以下七项：

```text
{formatVersion:1, purpose:"session-source2-authentication-v1",
 mode:"anonymous"|"authenticated", originalCipherHash:Hex32,
 normalizedCipherHash:Hex32, authenticationDigest:Hex32, fullFenceDigest:Hex32}
```

`normalizedCipherHash` 必须等于 `source.sessionCipherHash`。认证摘要编码 `{accountId, credentials}`，fence 摘要编码完整原生 fence，两端都使用严格共享 canonical JSON。摘要不携带明文凭据。

宿主已有的 native authentication provider 可选择实现 Android `SessionSource2AuthenticationProvider` / iOS `FoundationSessionSource2AuthenticationProvider`。新增方法只读验证捕获的旧账号、原 token 和有效期，返回完全一致的 verified credentials；不得刷新、重发、换账号或接受 JS 声明。未提供此扩展、拒绝、超时或已过期时，旧登录数据保持原状并拒迁；匿名来源由 native 锁内核对无账号/凭据后生成 `anonymous` marker，不要求后端。

顺序固定为：ModuleStorage→Boot→Session 锁内捕获原 ciphertext/SHA、完整 fence、凭据；释放全部锁及 Bridge instance monitor；锁外调用真实 provider（最多30秒、一次终态、迟到结果丢弃）；回锁精确重查原值并消耗一次性 approval；仅执行既有不改变身份/认证的确定性 normalization；再次核对 auth/fence，绑定 normalized cipher SHA，写原 C/P/R/FINAL。Bridge 退出及 boot/fence 改变均不能重用旧批准。

若已留下 C 而 P 尚未落盘，冷 attach 先在真实当前 Boot 控制锁下捕获仍存的旧 Source2 fence，锁外重新验证；回锁沿用同一 C、migration id、事务和 candidate，不产生第二套 UUID。完成原 publication 后才走既有 native attach 的 boot/realm 更新。只有 P/C/FINAL 完整可信映射才能免除再次验证。

来源 marker 证明首次准入。首次 protected commit floor 必须匹配原 candidate 的 auth/fence；后续已通过原生业务事务的登录、账号切换及 token 更新，不要求当前凭据再等于首次来源，因此新匿名安装后登录和新旧 token 刷新均不会锁死冷恢复。旧无 marker 的 P：仍保留 C 且可证明原 candidate 无认证，或当前仍可证明匿名时兼容；旧 authenticated candidate 或 C 已清而当前 authenticated、无法证明来源时拒绝并保留原数据。不得由 P 存在、floor 增长或 auth 字段非空推断来源已获批准。

此扩展只授予来源迁入资格，不生成 Candidate 票据、Current、模块授权或四域 completion。实际业务登录仍需原生 provider、domain enrollment/cleanup/admission 和既有 typed reducer/WAL。

## 准确 C staging 与保留提交

BOUND 前 C 只写 Sessionroot 的 `candidate-key-composite.enc`，不能提前成为 `network-legacy-v3/outer.prepare`。C 使用原 engine 编码的完整 raw envelope，准确 seal 一次，P 固定其 raw hash；禁止发布时重新编码、重新加密或另分配 tx/candidate。

BOUND 后在 Module（需要 inventory 时）→Boot→Session→provider 锁顺序内执行独立 publication action。action 与只读 proof 分离；同 FS 准确 rename 到 active outer 时核 source/destination parent、dev/inode/hash/regular/nlink/permissions，fsync 两个父目录，保留错误现场。未知 dual staged/active 状态不能覆盖猜测。

新增 **private retaining-inner commit + retaining-outer engine** 入口；旧默认 Commit/Recover/ALREADY/GC 行为与预算保持。FINAL 前必须保留并真实读回准确 inner body/tx、Craw、active candidate、完整 after floors/anchor、asset/ref，才写 OS FINAL 并 readback。FINAL 确认后才 exact GC inner/outer；未知 FINAL 写结果不 GC，已 FINAL 重试只验证和收尾，不重新发布。

新 retaining mode 缺 inner 且 active-after 时保守 blocked，不借旧 ALREADY 构造已完成事务；active-before 的合法前缀仅凭仍耐久的准确 C/fullsource authority恢复同一 body/tx/cipher。Android commit alias 本身没有 tx，不能把 afterfloor 或 C 意图说成 OS 实际事务记录。

正常旧 loader 在未 FINAL 的 enrollment 期间会提前恢复/GC，必须由新的 native 入口首先阻断或转交唯一受控恢复。此门禁与 Boot 新身份前 app-fixed discovery 未全部接好前，不启用生产迁移或 Host capabilities。

## Android FINAL binding hash

Android 的 add-only FINAL marker 保护以下 exact record 的摘要，不新增 completion 文件：

```text
record = {
  formatVersion: 1,
  purpose: "session-candidate-key-final-v1",
  appId, installation, enrollmentTransactionId,
  planCipherHash, bindingCipherHash,
  sessionTransactionId, sessionCandidateCipherHash,
  targetCommitFloor: { version, digest }
}
finalBindingHash = SHA256(
  ASCII("foundation-session-candidate-key-final-v1") || NUL
  || canonicalSortedJSON(record)
)
```

canonical 为递归对象键按 ASCII 字典序排序、数组保留顺序、无空白 UTF-8 JSON，数值是经过验证的十进制安全整数。target floor 的 version=P.source.fullFloors.commit.version+1（null 源按0），digest=R.sessionCandidateCipherHash；到达安全整数上限须拒绝，不能溢出或换安装绕过。写 FINAL 前仍须真实 retained C/inner/current/全部 after 向量的 native 验证，不能单凭可重建 record 授权。

P/R 永久保留，故 FINAL 后可从原 P/R 与受保护 INTENT/BOUND 重建该记录并核 marker，无需已 GC 的 C/WAL。正常 successor 仍须完整原生稳定 loader/单调受保护提交和业务门禁，不要求当前 floor 永远等于初始 floor。

iOS 继续使用 provider r2 已冻结的完整 latch.final 和真实 targetCommitFloor `{formatVersion:1,version,digest,transactionId}`，不为跨端统一而删 tx 或扩字段。

## 文件预算与验收范围

固定 P/R/Cstage 文件和独立 owned temp 采用 add-only/准确恢复规则，拒 symlink、FIFO、hardlink、权限或未知多副本；R 或可认证的唯一 R temp 已存在就不能当 NoBindingRecord。坏/缺证明不覆盖、不重签迎合当前 key。

在写 C/P 或推进 INTENT/key/floor 前，native 枚举实际全 Sessionroot 占用并计算各阶段峰值。P/R 正式+各一份 temp 未来预留 **147456B**；C 4MiB、普通 WAL 2MiB、Session 1MiB、全框架16MiB上限不变。同一已认证固定项准确去重，其它现存 temp 实际计费。Android 必须另计原 state.enc 与 target 原子写临时文件；iOS 的 active/candidate 在 Keychain 系统数据库，不能混用 Android 文件公式或声称控制其物理块。

实施顺序与用例见 [iOS 窄片计划](b15b-ios-candidate-enrollment-persistence-plan.md)。先验收实际 native codec/AEAD/FS/SDK，再验收 retaining 模式与真实 native proof/orchestrator；主机 SecItem/KeyInfo 模型不得冒充实际 Keychain/Keystore、正式包或三端整体验收。
