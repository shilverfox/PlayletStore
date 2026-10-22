# B15b iOS Boot / Session candidate enrollment 安全门禁

本片已接真实生产入口，默认关闭，等待 Root 对本轮冻结输入独立验收。它恢复已有受控入主事务并保护启动身份，不提供 schema3 业务 attach、自动首次入主、四域 ACK 或完整 v3 capability。

## 实际接线

`FoundationBoot.mm` 的 `BootLocked` 在取得真实 Boot OS flock 后，先调用 `FoundationCandidateEnrollmentPreBootCheck()`，再执行原工作 block。因此 begin/snapshot/reload/retry/session gate 的 `BootRead → BootHasKey → BootService` 均位于检查之后。此前只允许创建没有身份含义的 ApplicationSupport / foundation-boot 目录与 state.lock；候选异常现场不得新建 Boot service marker、OS key 或 state.json。

`FoundationSession.mm` 实现两层入口：所有原 `FSLoad` / `FSSave` 首句调用旧消费者屏障，先于 ordinary WAL recover / GC；只有实际 `attach` 在 Boot→Session 锁内、原 FSLoad / fresh marker / secret / realm bump 之前调用唯一早恢复入口。恢复使用原 key、精确 P/R/C、真实 FSP3 / retained-inner / provider，不复制 Session 实现或重封已有 C。成功完成 native FINAL 后返回 `Schema3BusinessUnavailable`；旧 bridge 固定报 `E_SESSION_UNAVAILABLE`，不会继续按 v2 更新 schema3 或让 Host ready。

实现位于新 declaration `FoundationCandidateEnrollmentGate.h` 与依赖原 FS helper 的 `FoundationSessionCandidateEnrollmentGateV1.h`。没有 React export 或 JS 输入。既有 FMC/FSP/FNC/codec/provider/publication 五个已验收组件算法与默认行为未改。

## 配置与信任边界

真实配置读取 `NSBundle.mainBundle.infoDictionary` 的四个固定键：`FoundationCandidateKeyProviderEnabled`、`FoundationCandidateKeyAccessGroup`、`FoundationCandidateKeyAppIdentifierPrefix`、`FoundationCandidateKeySigningPolicyHash`。全部缺失，或单独实际布尔 false，才为 disabled。enabled 非布尔、partial、坏 group/prefix/hash均 fail closed。默认工程没有开启该功能；没有远程、RN、启动参数覆盖入口。

Info 是受信签名构建输入，不是运行时 entitlement attestation。须由真实最终 codesign gate 核对这些输入与 trusted pinned policy / 实际各 slice entitlements，历史 appId/group/prefix 不变，且不能从已启用版本发行降级为无门禁包。当前签名 gate 尚未接实际发行 CI，不能据本片宣称生产发行链已具备此保护；不使用未公开 SecTask/csops，也不以 policyHash 充当最终产物签名证明。

测试配置宏仅用于本地实际源码 harness，不存在 production 环境变量读配置路径。

## 读取 / 恢复规则

- 每个 Boot scope 重新 app-fixed discovery，不缓存 absence；provider OS锁释放后才读取 Session 文件，不在 provider callback 获取 Boot / Session 上游锁。恢复由真实 Boot→Session→provider 顺序串行。
- 规范真实 OS ApplicationSupport base 后追加受控 Session 目录，读取阶段不创建 Sessionroot。OS base 尚不存在的首次 Boot 先创建无身份同步目录，随后可正常发现 absence。
- OS latch/key 存在但 Sessionroot / 原 secret / bootstrap / 精确 P/R/source 不符立即阻断；whole-root loss 不重建安装材料。key 无 latch、多 scope、权限/未知 SecItem结果不得当作 absence。
- 无 latch/P但存在准确 C formal/temp，必须完整验证原稳定 v2 source、原 floors、native target、峰值和原 C bytes，才能在 attach 独有恢复。未知或坏 temp 保留并阻断。
- INTENT 合法 first-window允许 key/R尚未产生；R 已存在则只读取旧 key、比较旧 TAG，不重新生成。BOUND 需要精确 C/inner 现场；active-after 缺 inner仍拒。FINAL 有 staged C孤儿拒绝；FINAL 无 C/WAL使用永久 P/R + 原 OS possession + 实际稳定 schema3 / 历史 asset / 单调 protected floor，不能要求复活旧候选内存。
- preBoot本身不推进 Session事务；attach重新验证并按实际 phase resume。正常 enabled fresh/v2路径保留既有 v2行为，不自动启动首次入主。

## 本轮证据与复跑

所有测试仅新建隔离 host tempdir，实际 OS flock / FS / fsync / SIGKILL / Swift CryptoKit；SecItem是显式主机模型，不能称真实 iOS Keychain 或设备结果。新 gate harness 抽取真实 BootLedger与 Session bridge方法，测试配置与 React typedef仅为host编译适配。另独立完整生产TU编译使用原 `.mm` 文件、实际 React/Pods/Xcode response与 iOS Simulator SDK，没有方法替身，不进行 app链接/签名/安装或设备启动。

```sh
FOUNDATION_IOS_CANDIDATE_GATE_TESTS=1 node --test packages/foundation-native-metadata/ios-candidate-enrollment-gate.test.mjs
FOUNDATION_IOS_CANDIDATE_GATE_TU_TESTS=1 node --test packages/foundation-native-metadata/ios-candidate-enrollment-gate-tu.test.mjs
FOUNDATION_IOS_CANDIDATE_ENROLLMENT_PUBLICATION_TESTS=1 node --test packages/foundation-native-metadata/ios-candidate-enrollment-publication.test.mjs
FOUNDATION_IOS_CANDIDATE_RETAINED_TESTS=1 node --test packages/foundation-native-metadata/ios-candidate-retained-commit.test.mjs
FOUNDATION_IOS_CANDIDATE_ENROLLMENT_TESTS=1 node --test packages/foundation-native-metadata/ios-candidate-key-enrollment.test.mjs
FOUNDATION_IOS_SESSION_V3_PERSISTENCE_TESTS=1 node --test packages/foundation-native-metadata/ios-session-v3-persistence.test.mjs
FOUNDATION_IOS_NETWORK_COMPOSITE_TESTS=1 node --test packages/foundation-native-metadata/ios-network-legacy-composite.test.mjs
FOUNDATION_IOS_METADATA_TESTS=1 node --test packages/foundation-native-metadata/ios-commit.test.mjs
```

新门禁13项涵盖真实首次目录缺失、INTENT/BOUND/FINAL与orphan key整目录丢失零Boot身份创建、坏策略/OS错误、准确C temp无P恢复、真实attach恢复后不bump且不ready、enabled fresh仍v2、重复scope重新discovery、旧读写/Debug屏障、坏材料、强杀后新进程恢复、两真实进程锁图、实际 synthetic Bundle Info三种配置读取。完整生产 Boot/Session各 arm64/x86_64 对象编译4项另列。旧回归18 publication +4 retained +14 P/R +15 FSP3 +20 composite +16 metadata均按本轮输入重跑，证据与旧冻结档分别保存。

因为新生产 Session slice 会提早引入组件header，现有4份组件harness及publication harness将其故障注入 / SecItem模型声明移到该slice之前，保证原cut仍实际作用于同一生产header；原断言未弱化。本轮 manifest包含这些测试适配变更，不以旧hash冒称新证据。

仍待：真实 iOS Keychain / 完整新app链接与设备运行、schema3 Session reducer和producer/cleanup、可信发行CI开启。此处源码默认disabled，未修改任何正式 app/设备/服务或生成fixtures。
