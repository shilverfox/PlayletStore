# B15b iOS 私有入主发布、retention 与 FINAL 收尾

本片接续已由 Root 独立验收的 [P/R 窄片](b15b-ios-candidate-enrollment-pr-sidecars.md)。生产默认关闭：没有 Boot/Session import、React export 或 Host capability；没有操作正式设备/Keychain/服务。新 native-private glue 已实现现有可信 stable schema2 到 partial schema3 的显式准备、绑定、发布、FINAL 与收尾，实际验收仅计生产 helper/真实 FS/Swift CryptoKit+明确 SecItem 主机模型，不能外推真实端上 Keychain 或完整四域 Session 接线。

## 源码与入口

| 文件 | 本片变化 |
| --- | --- |
| `FoundationSessionCandidateRetainedCommitV1.h` | 独立 retaining prepared/engine primitive、准确 observed inner/outer 完成验证、受 provider 锁内 FINAL 驱动的 exact GC |
| `FoundationSessionCandidateEnrollmentPublicationV1.h` | `FSCEP1Publication` 实际 P/R/原 provider/真实 FSP3 providers 的 native glue；`prepareFirst` / `bindFirst` / `publishOrResume` / `resume` |
| `FoundationSessionCandidateKeyEnrollmentV1.h` | exact P/R mappings、同 FS 原 C bytes promotion、source/destination parent inode/owner/0700 复核 |
| `FoundationSessionCandidateKeyProviderV1.h` | 新 `withBoundCompositePublication` 显式 action；旧 r2 方法不变 |
| `FoundationSessionPersistenceV3.h` | native-private exact C config 与 readonly stable successor config；普通 private route 遇永久 P/R、staged C 或专用 temp 保守拒绝，避免误 autoGC |

原 `FoundationRecoverableMetadataCommit.h`、`FoundationNetworkLegacyCompositeV3.h` 的普通 Commit/Recover/CommitPrepared/ALREADY/GC 算法与 serialization 均未修改。旧三枚举语义不变；新 retaining API 不返回 ALREADY，active-after 丢失 inner 即 blocked。原 Session rawcipher1MiB、ordinary WAL2MiB、outer4MiB、P/R64/8KiB、16MiB 全域文件峰值不扩大。修改前 P/R snapshot/source archive 与旧 provider r2 证据保留，新清单另建。

所有新入口由 native caller 持 Boot→Session OS 锁；发布时继续持 provider OS 锁。不会在 provider callback 中反向获取 Boot/Session 或 public provider 锁。

## 真实阶段顺序

1. `prepareFirst(template)` 先 fullcodec 预检，真实 app-fixed provider discovery；拒旧 unknown latch/orphan scope。只复用已认证 staged C/P temp，或者调用原 no-write C builder一次 seal 并 staging。P 只在准确 C/source/floors 固定后 seal/耐久；本阶段不创建 OS candidate item，C 不成为 active outer。
2. `bindFirst()` 由实际 P/C/current/source/floor/峰值 validator 固定 INTENT；typed first evidence 来自真实 R reader。无 R 才允许 NoBindingRecord；存在 formal/temp R 则完整映射+原 TAG+原 key load-only，不能补 key/re-sign。R 准确 fsync/recover 后记录 BOUND，engine outer/asset/inner 此时仍未发布。
3. `publishOrResume()` 从真实永久 P/R 派生同一 expected FINAL；在 provider 的 `withBoundCompositePublication` 同次锁内：binding proof→独立 publish action→retained completion proof→FINAL durable/readback→stable successor proof→独立 collect action。proof 不偷偷发布。已有 FINAL 不调用 publish/completion action；FINAL write unknown 抛错且不 GC。
4. `resume()` 先读实际 OS phase，absent 才运行 prepare+bind，INTENT 才 bind，BOUND/FINAL 直接发布/恢复。不会因冷启动机械重跑 source-before/unbound 方法。

provider 的新 action 只有 native mandatory callbacks，实际 glue 全部由真实 P/R/crypto/FSP3/inner/floor/asset验证实现，没有 Boolean/noop 授权。底层 generic primitive 不单独证明 OS BOUND/FINAL，不能跳过 glue 和 provider 锁用于生产。

## Promotion 与精确恢复

只把原 staged C 原 bytes 同 FS rename 到 active `outer.prepare`，不调用 FNCEncode，不复制第二个长期 C。准确 raw hash、regular/nlink1/owner/private file、source/destination parent dev/ino/owner/exact0700 固定；rename 后以及每个父目录 fsync 前后重新 lstat/full parent-chain 检查，同一 parent inode 才能继续。rename 后还核原 file inode/dev/bytes、source 消失。unknown dual path、替换 parent/symlink、foreign outer 全保留拒绝。

新 retaining primitive 认证 expected inner 的准确 body/tx/candidate/fixed floor 与仍耐久 C，foreign inner 在 candidate/outer authority callback 前拒绝。只允许 after-prefix/before-suffix；每个 after protected floor核原 tx。active-before 且 inner 缺失时只按仍认证 C/full source恢复同 body/tx/cipher。active-after且 inner 缺失必须 blocked，不能借 intended C tx 伪造实际 commit lineage。

full target 发布、所有 floor/readback、committed anchor、实际 asset/ref、准确 retained inner/outer共同成立才可 FINAL。GC 先准确 inner，再准确 outer，每次 durable remove/fsync；两个 GC 中间强杀由实际 FINAL 再认证后收尾。普通未授 FINAL 的 private route不会自动吃掉 lineage。

## FINAL 之后冷启动不依赖 C

P/R 永久保留；C/inner/outer GC 后，新进程的 `publishOrResume` 没有 C 输入，也不尝试重建随机 assetId、旧 candidate cipher 或旧 C。它只从永久 P/R 重建同一 expected FINAL tuple，通过真实 provider FINAL+原 key possession，调用不带 ordinary recovery 的真实 stable-v3 accessor：

- fullschema3/installation AEAD、实际 current protected hash/anchor/marker、实际历史 immutable asset全部认证；
- current asset 的 source cipher/full floor 对永久 P.source；
- 当前 protected version 不低于 initial；等于 initial 时完整 tx/candidate hash必须等原 FINAL；
- 更高版本只由真实当前 stable loader判定合法 successor，不强求一直等最初 floor，也不造旧 tx 现场。

若出现新 ordinary WAL、C缺失但没有实际 FINAL、P/R/asset损坏或 key丢失，全部拒绝，不先 autoRecover，不 create/覆盖材料。`FSCR1CollectExactAfterFinal` 的无 outer 分支仅是同调用持有原 C 的清理重试辅助，不承担冷重启。

永久 P/R 使普通 FSP3 route长期保守拒绝；本片提供 readonly successor accessor供新原生授权层。测试的合法 metadata successor使用实际 fullcodec/原 native FMC+真实 floor/Keychain provider，并只改变既有允许的 head revision/digest；这不表示已对生产普通 writer开放新授权。

## 测试与边界

```sh
FOUNDATION_IOS_CANDIDATE_ENROLLMENT_PUBLICATION_TESTS=1 node --test packages/foundation-native-metadata/ios-candidate-enrollment-publication.test.mjs
FOUNDATION_IOS_CANDIDATE_RETAINED_TESTS=1 node --test packages/foundation-native-metadata/ios-candidate-retained-commit.test.mjs
FOUNDATION_IOS_CANDIDATE_PUBLICATION_TESTS=1 node --test packages/foundation-native-metadata/ios-candidate-bound-publication.test.mjs
FOUNDATION_IOS_CANDIDATE_PROVIDER_TESTS=1 node --test packages/foundation-native-metadata/ios-candidate-key-provider.test.mjs
FOUNDATION_IOS_CANDIDATE_ENROLLMENT_TESTS=1 node --test packages/foundation-native-metadata/ios-candidate-key-enrollment.test.mjs
FOUNDATION_IOS_SESSION_V3_PERSISTENCE_TESTS=1 node --test packages/foundation-native-metadata/ios-session-v3-persistence.test.mjs
```

全链 harness 的 candidate SecItem 属性/数据与 Session SecItem 分别持久到私有主机模型，真实 provider生成 candidate32B key并真实 HMAC，R不再是公开 synthetic TAG。它不借系统/正式 App Keychain，也不把该模型计作端上能力。独立 arm64 iPhoneOS SDK对象编译仍不等于运行。

覆盖：无 expected-C 文件/旧 candidate内存的独立进程 FINAL resume、8次 protected metadata successor、P/R/asset/key损坏；absent/INTENT/BOUND/FINAL native dispatch；匿名/空/12000旧hash+最大转义credentials；准备/绑定/实际provider写/内层floor/发布/FINAL/GC切点独立进程 SIGKILL；R temp存在时缺原key拒重建；active-after缺inner拒；FINAL未知不GC；parent目录被换inode/symlink均拒且保留原C；旧 provider30/P-R14/FSP315独立回归。

剩余：真实 signed App Keychain验收、Boot pre-service/pre-install app-fixed discovery、Session.attach bump前唯一恢复入口、whole-root丢失处理正式接线、四域 producer/reducer/capability。原 wire不变，不用组件测试把这些标绿。源清单与独立命令结果见本轮 retention manifest。
