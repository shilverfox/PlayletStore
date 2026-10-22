# B15b iOS BOUND / FINAL 正式 P/R 前置

本片修复静态 durable-postcondition 缺口：原 `stableBindingMappings` 的 reader包括唯一认证temp，BOUND/FINAL可能用sole P/R temp继续发布或stable-successor。没有声称已观察断电损坏或授权绕过。旧104项源码/日志/归档保持历史，新manifest另列。

- `FSCE1Sidecars.formalIntentBytes()` 只读真实 `candidate-key-intent.enc`，相关p-temp存在即拒。
- `formalBindingMappings()` 要求真实正式P+R、完整P/R关系；相关p/r-temp即使与formal同bytes也拒绝保留。
- provider的 `intentProof` 必须P正式；recordBound的native proof要求P+R正式。准备阶段的准确C/P temp校验仍是只读历史证明，不授provider权限；它先显式recover/fsync正式P才可写OS INTENT或继续key/binding。
- INTENT first-window唯一完整Rtemp仍计作ExistingBindingRecord，读取原key验证旧TAG后，明确recoverExactTemp原bytes为正式R，然后才能BOUND；不变absence、不重签。
- BOUND publication / FINAL stable successor / C promotion以及实际Boot gate都接同formal guard；BOUND/FINAL不自动adopt相关temp，不发布asset/inner、不GC旧lineage。
- 原unbound temp readers保留其明确first-window角色，不重命名为永久正式证明。新attach入口后续也必须沿此formal guard，不能直接用旧union reader。

本轮新5项实际生产header/Boot/Session方法+host SecItem模型/真实FS/CryptoKit回归包括：BOUND/FINAL正式P/R移动为合法temp、formal与matching temp同时存在、INTENT原TAG的Rtemp明确恢复、OS INTENT Ptemp preBoot拒而显式恢复正式P后才授provider proof、FINAL仍持C/inner时bad mapping零GC且字节保留。旧publication18（含初始P/C temp和R temp所有cuts）、gate13、retained4、P/R14、完整production Boot/Session TU双架构4项，合计本轮58/58、0skip。

```sh
FOUNDATION_IOS_CANDIDATE_FORMAL_TESTS=1 node --test packages/foundation-native-metadata/ios-candidate-enrollment-formal.test.mjs
FOUNDATION_IOS_CANDIDATE_ENROLLMENT_PUBLICATION_TESTS=1 node --test packages/foundation-native-metadata/ios-candidate-enrollment-publication.test.mjs
FOUNDATION_IOS_CANDIDATE_GATE_TESTS=1 node --test packages/foundation-native-metadata/ios-candidate-enrollment-gate.test.mjs
FOUNDATION_IOS_CANDIDATE_RETAINED_TESTS=1 node --test packages/foundation-native-metadata/ios-candidate-retained-commit.test.mjs
FOUNDATION_IOS_CANDIDATE_ENROLLMENT_TESTS=1 node --test packages/foundation-native-metadata/ios-candidate-key-enrollment.test.mjs
FOUNDATION_IOS_CANDIDATE_GATE_TU_TESTS=1 node --test packages/foundation-native-metadata/ios-candidate-enrollment-gate-tu.test.mjs
```

无正式设备/真实Keychain/服务操作，未开启生产。新attach codec/builder/action是另一WIP，本片provider保持旧104同SHA，未将该WIP混入完成证据。
