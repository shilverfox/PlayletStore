# B15b Android candidate key/latch provider v1

> 历史 r1 说明，已由 [r2 修复与证据](b15b-android-candidate-key-provider-r2.md) 取代。下文原 FD 所有权解释错误，不能用于当前验收；精确原文/source/test/manifest 已另存 r1 archive。当前源文件是 r2。

状态：新的 native-private OS provider 源码与主机模型/SDK 编译验证完成，待 Root 独立复验。没有生产 Boot/Session/Host 调用入口，没有创建正式 Android key，没有执行设备入主。原 Store、prepared/composite、codec、policy、credential/possession helper 和共享 fixture 不改。

## 真实实现范围

`FoundationSessionCandidateKeyProviderV1` 的生产构造器只接真实 `Context` 和必填 `NativeProofValidator`。appId 取 `applicationContext.packageName`；不能传入自由 alias、keyId locator 或 JS key。

按 [Root 决策](b15b-candidate-key-enrollment-root-decisions.md) 固定 `appHash=SHA256(TEXT(actualAppId))`、`scopeHash=SHA256(TEXT(actualAppId)||TEXT(verifiedInstallation))`。candidate alias 为 `foundation.session.candidate.hmac.v1.<appHash>.<scopeHash>`；app-fixed latch prefix 为 `foundation.session.candidate.enrollment.v1.<appHash>.`，只允许各一条 `intent.<PsealedHash>`、`bound.<RsealedHash>`、`final.<finalBindingHash>`。不按可变 keyId 选择 key。

namespace 流式发现，不先 `aliases().toList()`：第二个 candidate、重复阶段、未知阶段、未知相邻 prefix、坏 hash、孤儿 key、缺 INTENT 的 BOUND、缺 BOUND 的 FINAL 全部 blocked。未配置 installation 时也能扫描 app-fixed namespace；`discover()` 的非空结果是已有受保护事实，不能将本地 Session/P/R 缺失解释为 fresh。空结果本身也不授予首次入主。

生产 backend 真实调用 AndroidKeyStore 和 KeyInfo：精确 alias、HmacSHA256、256bit、GENERATED origin、SIGN|VERIFY、唯一 SHA-256 digest、userAuthenticationRequired=false。KeyGenerator 使用同一配置。直接把 native SecretKey 交给已冻结的原生 Mac helper，不读取 encoded、不重建 key、不删除或替换 alias。KeyInfo 和 keyId 都不是 key 内容指纹；BOUND 后还必须核实际 possession。

生产锁是 app 私有 noBackup 下固定 `foundation-session-candidate-key-v1/provider.lock` 的 FileChannel 独占 **OS FileLock**，不是 Linux flock syscall。打开使用 `Os.open(O_CREAT|O_RDWR|O_NOFOLLOW|O_NONBLOCK)`，核真实 fd 的 regular/uid/nlink=1/0600、0700 root、canonical/no-symlink 与 inode/dev。锁内前后复核路径/fd；descriptor 交 FileOutputStream 后由其一次关闭，未转移所有权的异常路径由 Os.close 关闭。多进程未来锁顺序为 Boot→Session→provider；validator 在 provider 锁内运行，不得重取上游锁。

## API 与授权边界

所有操作都在锁内重新读取 OS namespace/key metadata，proof 回调没有默认/noop。scope、snapshot 是不可变值；target、expectedTag 和 credential input 给回调的访问器每次返回独立副本，不能改变随后真正执行的已校验输入。

| API                                                               | OS 与 native proof 门禁                                                                                                         |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `discover()`                                                      | 只读发现 OS key/latch；不宣称 source/C/session 已验证                                                                           |
| `ensureIntent(verifiedInstallation, planCipherHash)`              | 必须 native 验可信首次 P/C/source 或同一已有 intent；只追加准确 INTENT                                                          |
| `initialPossession(exact14Target)`                                | 只允许 INTENT 未 BOUND；mandatory native first-window evidence 后才允许建当前固定 key/绑定当前 key                              |
| `ensureBound(target, tag32, bindingCipherHash)`                   | native 验 durable exact R/P/C/source +实际 possession；只追加同一 BOUND                                                         |
| `verifyBoundPossession(target, tag32)`                            | BOUND/FINAL 下 mandatory native proof 与实际 key possession；不重新签发记录                                                     |
| `ensureFinal(target, tag32, bindingCipherHash, finalBindingHash)` | 必须同一 BOUND、实际 possession、native 稳定 target/successor proof；只追加同一 FINAL                                           |
| `credentialCommitment(enrollmentTarget, tag32, credentialTarget)` | 每次必须 FINAL + native current/pending/fence/expiry/四域等完整业务验证 +同一 enrollment possession，才调用旧 credential helper |

first-bind proof 是原生 discriminated evidence：

- `NoBindingRecord`：原生必须证明完整首次窗口仍成立，包括真实 P/C/source/floors 未变、没有 BOUND/FINAL/schema3/inner/after 授权发布事实、R 确实不存在且无历史授权。不能仅用 caller bool 或 `file not found` 代替。
- `ExistingBindingRecord(bindingCipherHash, exactPossessionTarget, tag32)`：原生先认证真实 R/P/C/source，再返回；provider 核 exact14 canonical 逐字节一致与实际 key possession，只返回原 tag。key 缺失、R/target/tag 坏，不得 create 或改签。

未 BOUND、无 R 且完整 first-window proof 仍成立时，可以绑定当前 key；不声称它等于最早生成的 key。已有 BOUND 后缺 key/同 alias 换 key 一律 blocked，不重入主。任何 create/marker 写发生未知回复都会拒绝当前调用，保留 OS 事实；下一次必须重读并重新证明，只承认相同准确对象，不 delete/recreate。

`finalBindingHash` 这里只保护 native 上层传来的准确 hash；本片没有擅定 final 对象编码。后续真实 orchestrator 必须重新计算并核 final 对象及 exact 初始 target/inner tx/完整 after floors/asset 或合法稳定 successor。纯 OS 成功、一个 hash、KeyInfo 或单次 HMAC 不能代替这些证据。

固定无材料错误为 `E_INVALID_REQUEST` / `E_CANDIDATE_KEY_BLOCKED`，不附原异常 cause，不输出 key、TAG、P/R/C 或 private input。没有泛用 MAC 或返回 key handle 的业务接口。`KeyBackend`/`Locking` 仅为 internal 主机测试 seam，生产 Context 构造器固定使用真实 AndroidKeyStore backend 和 Android OS lock。

## 实际验证与限制

`android-candidate-key-provider.test.mjs` 编译实际新 provider 和两个原生纯 helper，执行 **55 项** native JVM 模型反例/正例；同时对 production 文件执行真实 Android SDK 编译。包括：

- 流式 namespace 第二 candidate 提前拒绝，未知相邻 prefix、孤儿/坏序/重复阶段、精确 metadata 与真实 handle algorithm 不匹配；
- 每阶段 mandatory proof 拒绝、错误 evidence union、深拷贝隔离、existing R target/tag/key 缺失、BOUND 后丢 key/同名换 key、FINAL-only credential 的每次重验；
- INTENT/key/BOUND/FINAL 丢回复后的冷 provider 重读，silent missing readback 与坏 metadata readback 不假成功，不 cleanup/reset；
- 有效未完首次窗口可绑定当前 key，以及该窗口 proof 失败立即拒绝；
- 坏新 target /短 TAG 在 protected-state I/O 前拒绝；exact alias/hash 的独立 Node TEXT/SHA256 对照；
- 第二组两个独立 JVM 进程竞争同一真实主机 OS FileLock，后者等待前者后只留下 1 条相同 INTENT。

因此测试为 **2/2 suites、0 skip**，并非真实 AndroidKeyStore/KeyInfo 或 Android `Os.open/fstat` 设备验收。host 明确注入 synthetic KeyStore/KeyInfo backend、真实 JDK 文件锁；production AndroidLock 的路径/fd guard 与 Keystore API 本片只有实际 SDK 编译和源码审查证据。native proof 在测试中是显式 synthetic 模型，不证明真实 P/R/C/source 授权；真实 orchestrator、Boot early discovery 和生产调用仍待开发。不能据此开放 capabilities 或声明 Host ready。

运行：

```sh
FOUNDATION_ANDROID_CANDIDATE_KEY_PROVIDER_TESTS=1 \
  /Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node \
  --test packages/foundation-native-debug/android-candidate-key-provider.test.mjs
```

只有显式设置 `FOUNDATION_ANDROID_CANDIDATE_KEY_PROVIDER_EVIDENCE_DIR` 时，测试才把公共 synthetic case/锁竞争摘要写入指定 artifact 目录。默认跳过不算验收。临时模型目录由 after hook 精确清理；冻结源码、Root 决策/fixture 与依赖 SHA 前后复核。
