# C10：Android / iOS NativeNetwork v2 会话边界

本批实现原生 provider，接入合同为 `apps/mobile/src/foundation/host-session-network.ts`。正式 Host 的五域清理、认证服务接入和设备验收由总控合并，本页不将编译或模型测试当作设备运行证据。

- [x] `getCapabilities({protocolVersion:2})` 返回严格的 `nativeRequestFence:true`、`durableIdentityRetirement:true`、`credentialInjection:'native'`；v2 独立入口，无 v1 回退。
- [x] `requestFenced` 校验严格字段集合、真实 binary appId、五字段 identity，以及 SessionFence 的 installation / bootId / realmId / environment / generation / revision 全部六字段。generation 支持匿名初始值 0。
- [x] 拒绝 JS 任意大小写 Authorization。`native-session` 只在原生 Session 为 authenticated、精确身份匹配且未过期时读取加密凭据并注入 Bearer；token 不作为桥返回值。`none` 同样校验当前完整 fence、身份和退休集，不携带原生凭据。
- [x] 按 Boot gate → Session OS lock → provider task lock 顺序，在 OkHttp enqueue / NSURLSession resume 和 Promise 结果发布两个线性化点重新校验；网络等待不持有 Session 锁。
- [x] `retireIdentity` 首次只接受当前原生 transition pending 的 exact cleanupPrevious（包括匿名 accountId:null）。先将精确 identity 摘要持久化，再同步登记取消本 provider 可达任务、拒绝其 Promise，最后返回无秘密 receipt。
- [x] 冷 realm 对既有退休 identity 重放为幂等；退休集合不包含 boot/realm，因此旧 identity 清理可跨冷启动完成。不同账号、generation、installation、environment 或 binary 均不混用退休条目。
- [x] Android 将 `networkRetirements` 存入原有 AES-GCM Session 密文，并用独立 AndroidKeyStore monotonic floor 绑定完整退休集合摘要。floor-first → 原子 Session 密文写入 → 清理旧 floor；旧有效密文回放、缺 floor、坏摘要或中断 publication 均 fail closed。容量在更新 floor 前预检。
- [x] iOS 将同一字段存入原有 Keychain 加密 Session，沿用 anchor pending → Keychain cipher → anchor committed 事务；增加 cipher 上限检查，在写 anchor 前拒绝超限。
- [x] 保留原 SessionFence/revision、operation receipts 和所有既有会话状态；网络退休不伪造 Session transition/cleanup ACK，不删除或重置原生安全材料。
- [x] 保留原 v1 公共 request、download/upload、精确 owner cancel/cancelScope；会话业务入口应使用 v2 provider。
- [x] Android 当前源实际 Kotlin SDK 编译通过：RN 0.84、Android SDK 36、JDK 17；FoundationNetwork / Session / guard 与当前 BootLedger 同次独立编译。
- [x] iOS FoundationNetwork.mm 与 FoundationSession.mm 使用实际 CocoaPods 头文件和 arm64 simulator SDK 编译对象通过。
- [x] 实际 Kotlin / Objective-C guard 共用对抗 corpus 通过，覆盖完整 fence、身份/账号代次、匿名、到期、原生凭据、JS Authorization、退休 mapping/replay。Android 实际 floor helper 的旧集合回放、缺失/畸形 floor、重复/坏 key、空集合冒充初始化负例通过。
- [x] 实际 Objective-C guard 加真实文件/flock 的宿主协议模型通过：多进程退休幂等、冲突 CAS、冷读取退休集、旧结果拒绝、新账号保护、坏/缺 ledger 拒绝。该模型采用显式合成明文状态，不能证明 AndroidKeyStore / iOS Keychain 的设备行为。
- [ ] Root 完整 Android/iOS 构建和 `session-network` 设备验收：匿名、原生注入、refresh revision、在途请求退休、B 账号、旧退休重放及 logout。
- [ ] 正式认证服务、五个真实清理域、业务账号切换与异常恢复整体 C10 验收。

边界：enqueue / resume 表示原生已授权分派，不能撤销已发送的数据包或服务端副作用。退休后的持久 publication/dispatch fence 对所有进程生效，本 provider 取消自己可达的精确任务；不承诺强停另一活进程的 socket。对外响应也属于服务器提供的数据，不构成 JS 沙箱。

退休集最多 12,000 个精确摘要，并受 Session 原有 1 MiB 密文上限约束，达到容量时拒绝新退休，不能清空或遗忘旧 receipt。floor-first 之后发生磁盘故障会保留明确失败状态，修复需受信恢复流程；不得删除 floor、Session 密文或 receipt 来让测试转绿。

验证命令：

```sh
FOUNDATION_NATIVE_FENCED_TESTS=1 node --test packages/foundation-native-network/native-fenced.test.mjs
```

该 opt-in 需要本机 Kotlin compiler/JDK、macOS Foundation/clang；缺少工具链时不产生虚假的 native 通过。普通运行保留显式 skip。证据目录为 `artifacts/p1-batch13-native-network/`，SDK 编译日志、guard 测试日志与 compile-evidence.json 分别记录验证范围，不含实际凭据。
