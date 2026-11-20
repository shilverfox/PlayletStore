# Changelog

## Unreleased (Session Lite Tri-Platform Protocol 4)

- Add HarmonyOS Protocol 4 Session Lite owner, authority, scoped storage/network host (`SessionLite.ets`), UITurboModule (`FoundationSessionLite.ets`), and standalone RNOH package (`FoundationSessionLitePackage.ets`), preserving `FoundationSessionPackage.ets` V2 compatibility.
- Add iOS Protocol 4 Session Lite Objective-C++ owner, authority, CommonCrypto-namespaced scoped storage/URLSession host, and `RCTEventEmitter` bridge module (`ios/lite/FoundationSessionLite*.{h,mm}`), compiled and exercised via macOS ObjC++ contract tests. Xcode iOS simulator/device and DevEco Harmony HAR builds remain tracked separately.

## Unreleased (Session Lite P3b)

- Wire portable Image/Debug/Release cleanup and real native IO to the Lite authority; V3 projection is temporary and removed in P3c. Independent Image keys, cancellation and physical drain do not create Session business facts.
- Expose the configured Lite network origin as a module constant so the JS host can reject a mismatched site origin.

## Unreleased (Session Lite P3a foundation)

- Add a realm-bound Lite identity port and pre-open cleanup-domain registration; no V3 runtime switch.

## Unreleased (local Session Lite P2a)

- Add explicitly selected Android protocol-4 Lite integration; existing default V3 exports and production selection remain unchanged. No release coordinate is published in P2.

## 0.1.0-next.17

- Android Debug cleanup keeps physical verification and fresh protected full-head CAS, runs the original clear/finish rules and capacity checks, then publishes one final head through the existing cleanup fact. Preserve escrow, canFinish, old pending recovery and actual postcommit readback. No new format or timeout change; device verification is pending.

## 0.1.0-next.16

- Add default-off, fixed-name Android timing attribution for domain/actions, reduced changed/no-change results and envelope/body/dynamic preflight stages. No request values, identifiers, persistence, authority, timeout or bridge changes. This is diagnostic instrumentation; the R25 GUI timeout is not fixed or qualified by this version.

## 0.1.0-next.15

- Extend the existing synchronous Android action memo with exact-byte envelope parsing, canonicalization and Base64 facts. Keep fresh material/key/AAD/AEAD, plaintext matching and every dynamic authority check; clear owned bytes on every exit. No persistence, bridge or execution-budget change.

## 0.1.0-next.14

- Android: reuse only an exact plaintext's pure decoded snapshot inside one synchronous origin scope, after every fresh key, AEAD, application, installation and root check. Dynamic floors, witness and Current authority remain fresh; owned plaintext is cleared on scope exit.
- Replace three fixed ASCII identifier/digest regex languages at their original validation sites with equivalent character checks. Storage formats, first-failure order and 15/60-second deadlines remain unchanged. Device execution qualification is pending.

## 0.1.0-next.13

On iOS, append parsed JSON UTF-16 code units into an owned local buffer instead of using per-character NSString formatting. Preserve strict UTF-8, escape, surrogate, duplicate-key, numeric and typed payload validation; no authority, persistence format, cache, bridge or deadline change. Bounded codec comparisons do not establish system startup or OTA performance qualification.

## 0.1.0-next.12

On Android, encode canonical JSON recursively into one owned StringBuilder instead of allocating intermediate strings for every field and subtree. Preserve sorted keys, quote-before-get and array access order, the existing UTF-16 rejection, unchanged uint/Number semantics and canonical bytes. No authority/cache/timeout/persistent-format/public-protocol change. Canonical calls appendQuoted directly; a standalone quote-wrapper microbenchmark does not establish all-input speedup or application bootstrap-budget success.

## 0.1.0-next.11

On Android, validate UTF-16 surrogate pairs in the existing quote escape loop instead of allocating a UTF-8 encoder and its temporary buffer. Preserve canonical bytes and MalformedInputException inputLength=1 rejection; no authority cache is added. Combine the existing Debug finish transition and confirmation fact in one typed WAL commit, retaining separate clear, complete validation, cancellation and physical readback. RN wire, declarations, storage formats and budgets remain unchanged. Pure-fixture CPU results do not establish application latency or a passed bootstrap deadline.

## 0.1.0-next.10

For Android typed V3 script execution, use the already frozen native domain owner rather than re-entering legacy schema discovery or the owner factory. Keep all three fresh Current checks, signature/file validation and rejection paths. The new helper is native internal; RN wire, TypeScript declarations and the public error allowlist are unchanged. For candidate-enabled legacy or not-FINAL state, typed execute now reports the first real Current rejection rather than the old standalone discriminator, so the refusal code can differ. Candidate-disabled still rejects with E_DEBUG_V3_REQUIRED. No system latency benefit is claimed.

## 0.1.0-next.9

Withdraw the escape-free Regex quote branch after the bounded actual ART comparison showed regressions for small, mixed and large public fixtures. Restore the exact retained quote implementation, including UTF-8 validation and escaping. Keep the reviewed same-realm reducer-proven no-op guard; no budget, bridge or persistence format changes.

## 0.1.0-next.8

Android same-realm execution reuses only an exact reducer-proven no-op result under fresh native Current and the held module lock; script verification and exactly-once checks remain. Add an escape-free JSON string fast path; retain existing UTF-8 validation and escaped-string fallback. iOS, Harmony, bridge wire and TypeScript declarations are unchanged.

## 0.1.0-next.7

- Pair exact first-party dependencies/optional peers with the NativeStorage .next.3 Android parsing fix. This package changes dependency metadata rather than implementation; rebuild and verify the actual consumed graph. Independent Harmony HAR coordinates remain unchanged.

## 0.1.0-next.6

- Update exact first-party dependencies/optional peers for NativeHTTP .next.3 and its matching Session/network graph. This package does not add public API or alter platform behavior; native consumers must rebuild. Harmony HAR coordinates remain independent.

## 0.1.0-next.5

- Update exact first-party dependency/peer coordinates for the NativeFiles Android stage-publication fix. Public API and platform implementation are unchanged in this package; native consumers must rebuild the matching dependency graph. Harmony HAR coordinates remain independent.

## 0.1.0-next.4

- Android/iOS 安装模块策略将 Main 诊断资源与通用公开宿主隔离：只有编译为 internal 且 manifest 明确声明保留模块 `host-native-diagnostics` 的宿主读取对应 Main fixtures；仅 `debug-host` 的公开消费者不依赖这些资源。
- 保持既有公开原生/RN API、签名清单验证与缺策略拒绝语义；属于原生实现修复，Android/iOS 消费者必须重建。Harmony HAR `0.1.0-next.2` 与旧归档不变。

## 0.1.0-next.3

- 修复 Android/iOS 正代际首次 Debug/Network enrollment：采用独立原生事实类型，将覆盖 head 与 enrollment 原子写入同一 typed WAL，并保留旧事实精确重放。
- iOS 接受真实 Keychain 非同步属性的整数零及原有缺省语义；拒绝其他非布尔值。Android 复用已验证的私有解码结果，保持授权、恢复与受保护账本校验。
- 必须重建 Android/iOS 原生消费者；公开 wire/API、旧事实重放语义和 Harmony HAR `0.1.0-next.2` 保持。新私有 WAL 类型不被旧二进制识别；回退前必须由支持新类型的宿主完成待恢复事务，不能声称任意待处理状态都可双向回退。

## 开发中（未发布）

- Android/iOS 增加同一 Session authority／Network owner 下的受控 Release 文件、签名下载接收、同步脚本执行和真实关闭排空；宿主只配置策略与平台 evaluator，不借用 Debug 授权。
- 新增原生只读 Source2 凭据验证协议。锁外验证真实后端，回锁后重查原密文、完整 fence 和凭据，再写入现有 P/R/FINAL 链的类型化来源证明；无 provider 时保留旧数据并拒绝迁入。
- 保留原中断事务身份与密钥；补齐首次恢复回执、业务 WAL 发布预算和 RN 模块注册。历史未知来源与真实后端／端上资格仍按文档区分。

## 0.1.0-next.1

Fix Harmony file-lock contention retry for both documented contention codes and guarantee descriptor closure when unlock fails. Preserve storage, key, AAD and protected floor formats. Added failure-path regression coverage. Exclude compiler-generated Harmony BuildProfile from the source publication boundary.

## 0.1.0-next.0

- Extract the complete Android/iOS Session owners into an independently consumable Gradle library and Pod, preserving persistent formats and restricted native HTTP/Debug services.
- Add Harmony native Session protocol 2 with authenticated Boot gate, HUKS-sealed persistence, WAL recovery, protected sequence/hash floor, durable receipts and fenced native service access.
- Publish explicit native source/API boundaries and host initialization contracts. Keep unsupported candidate/schema3 business behavior closed.
- Build integration is included; tests, devices and same-install upgrade acceptance were deferred by user instruction.
