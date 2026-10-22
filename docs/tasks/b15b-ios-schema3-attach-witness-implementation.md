# B15b iOS schema3 typed attach witness：私有闭环第一片

本片实现真实 schema3 ordinary attach 事务的构造、认证持久化、只读切点识别与唯一恢复。调用方只能给原生 Boot/realm，不能给 before/after payload、摘要或候选密文。实际 public `FoundationSession.attach` 目前只恢复准确旧事务，随后仍返回 `E_SESSION_UNAVAILABLE`；尚未增加实例 attach attempt 的创建/重入调用。生产开关默认关闭，未开放 Host、四域 ACK 或 schema3 业务能力。

## 源码与顺序

- 新 `FoundationSessionAttachV3.h`：fullcodec 原生数值校验、typed immutable delta、无写 builder、AEAD witness、真实 FS/OS 锁调用下的 native role peak、retain/recover/exact GC。
- `FoundationSessionCandidateKeyProviderV1.h`：新增 FINAL-only `withFinalSessionSuccessor`，同一次 provider 锁内真实 possession 与前后 native proof；不导出密钥，回调不取上游锁。
- `FoundationSessionCandidateEnrollmentGateV1.h`：preBoot 优先只读识别已 FINAL 后的合法 ordinary cut；attach 在 Boot→Session 下恢复，不先走 stable-only/旧 FSLoad。
- Boot.mm/Session.mm 的已验生产入口未改，旧 v2-only 屏障与默认关闭规则保持；新增头由真实入口包含。

格式沿 [已批准 wire](b15b-ios-schema3-attach-witness-wire.md)：新 purpose `session-schema3-attach-v1`，正式 `session-attach-prepare.enc`、至多一个对应 UUID temp；body exact 10 字段，内含一份 exact WAL1 plan，不重复存 sealed inner。whole witness ≤2MiB，metadata ≤16KiB。先 fullcodec 校验原对象，再固定 ASCII key 排序、noSlash UTF8 编码；仅顶层 fence/refresh 从 immutable projection 排除。typed 变化仅新 boot/realm、revision+1、refresh=null，其他 public/secret/receipts/pending/resource/coverage/pin 全保留。

顺序：原生稳定 source + 永久正式 P/R + 真实 FINAL/possession → no-write candidate/普通 WAL 实际编码预检 → witness 文件及目录耐久 → 同 plan/tx/candidate 的 explicit retaining ordinary commit → exact target/full floor/stable → 精确 inner GC/root sync → witness GC/root sync。缺 inner 仅 active-before 合法 prefix 可按同 body/tx/candidate 重新 seal；不宣称 nonce 相同。active-after 缺 inner 只验准确 stable 后收尾，不复活 WAL。foreign inner、第三值、假 digest、未知 temp 不采纳/不按名删。

无 witness 的完成重试仍在永久 P/R、FINAL、真实 stable/current/历史 asset 验证后显式 root sync。旧事务的 target boot 不要求等于本次 Boot；本片先完成旧事务，后续实例 caller 再决定新 attach。只读 preBoot 不恢复、GC 或创建身份。

## 容量与文件安全

16MiB 计入 Sessionroot 全部真实文件/未知 stale bytes；只有已认证准确角色可扣除。reserve 包含 147456B P/R、准确 witness、一份 2MiB ordinary WAL、最大正式 anchor 与最大下一 temp（覆盖 revision 9→10）、marker 正式/temp。原 rawcipher 1MiB、普通 WAL 2MiB 上限不变；原 ordinary JSON slash 膨胀若超限即在 witness/floor 前拒绝。Keychain 系统 DB 物理占用不属于 Sessionroot 可控预算。

根目录及 immutable asset parent 捕获 dev/ino/owner/0700，关键操作和 sync 前后复核。FIFO/符号链接快速拒绝。完整 durable temp 在异常/未知响应后保留并精确认证恢复；部分 temp blocked 保留。formal 重试再次 file+parent fsync；unlink 后未知响应的缺 slot 重试再次 sync。readonly getter 不写。

## 本轮真实执行

本轮最终源码输入共 **97/97、0 skip**：

| 检查 | 数量 | 环境变量 | 文件 |
|---|---:|---|---|
| 新 typed witness/FS/故障矩阵 | 22 | FOUNDATION_IOS_SCHEMA3_ATTACH_TESTS=1 | ios-schema3-attach.test.mjs |
| 完整生产 TU SDK object compile | 4 | FOUNDATION_IOS_CANDIDATE_GATE_TU_TESTS=1 | ios-candidate-enrollment-gate-tu.test.mjs |
| provider 回归 | 30 | FOUNDATION_IOS_CANDIDATE_PROVIDER_TESTS=1 | ios-candidate-key-provider.test.mjs |
| formal P/R 回归 | 5 | FOUNDATION_IOS_CANDIDATE_FORMAL_TESTS=1 | ios-candidate-enrollment-formal.test.mjs |
| 真实 Boot/Session gate 回归 | 13 | FOUNDATION_IOS_CANDIDATE_GATE_TESTS=1 | ios-candidate-enrollment-gate.test.mjs |
| publication 回归 | 18 | FOUNDATION_IOS_CANDIDATE_ENROLLMENT_PUBLICATION_TESTS=1 | ios-candidate-enrollment-publication.test.mjs |
| bound action 回归 | 5 | FOUNDATION_IOS_CANDIDATE_PUBLICATION_TESTS=1 | ios-candidate-bound-publication.test.mjs |

各项命令均为设置表中环境变量后运行 `node --test packages/foundation-native-metadata/<文件>`，需要 macOS/Xcode 与本仓真实 Pods/React 编译 response。精确命令、源/依赖/日志 SHA 在 `artifacts/p1-batch15b-ios-schema3-attach-witness-source.json`。

新 22 项实际调用生产 header、原 Session/Boot 函数与 Swift CryptoKit，覆盖普通 floor/publish/retaining/GC 11 个 SIGKILL 切点、witness file/fsync/rename、未知响应、短写/ENOSPC、两进程真实 flock、旧 owner/pins/refresh 保留、16MiB exact/+1 同计划与 9→10 anchor 增长、AEAD duplicate/精度/UTF8、foreign WAL、parent 替换及 FIFO/symlink。pending 复杂输入由明确 fixture 的原生 FMC+fullcodec 创建，不宣称已有真实业务 reducer。容量 exact/+1 使用同一个 test-only 密文计划，避免随机新 candidate 改变 anchor JSON 长度；该测试接口不进入生产。

边界：FS 为真实独立临时目录，CryptoKit 为真实实现；SecItem 是显式 host 模型，不是端上 Keychain 授权。4 项编译为实际 FoundationBoot.mm/FoundationSession.mm 的 arm64/x86_64 完整 TU、真实 SDK/Pods/React headers，未链接/安装 App。未操作正式设备/服务/现有 fixtures，未把字体资源或工程注册算作整 App 构建。旧历史报告与归档均保留。

## 尚待后续

- [ ] 实例原生 attach attempt caller、冷启动后本次新 attach/同实例重入语义。
- [ ] 真正 schema3 Session 业务 reducer 与 producer/cleanup authority 接线。
- [ ] 四域真实 ACK 与 Host capability；生产签名开关/端上授权验收。
