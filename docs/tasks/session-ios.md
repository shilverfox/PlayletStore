# C10 SF-03 iOS session v2 原生实现

2026-10-14：源码与 SDK 编译检查交付，**尚未由本任务执行 iOS Keychain/宿主运行验收**。Root 注册 PBX、全量链接与模拟器/设备运行。本任务未改 PBX、AppDelegate、App 或 Android。

## 接入文件

- `apps/mobile/ios/Boilerplate/FoundationSession.h` / `.mm`：自动注册 RN `FoundationSession`，strict v2 `getCapabilities` / `attach` / `execute` / `inspect` 四方法。
- `FoundationSessionCrypto.swift`：CryptoKit AES.GCM，ObjC 类名 `FSSessionCrypto`。PBX Sources 加 `.mm` 与 `.swift`；`.h`可注册但非 Sources，不需要改 bridging header。
- `FoundationBoot.h/.mm`：新增 `+[FoundationBootLedger withSessionGate:work:]`，在既有 BootLocked 内核对 BootCurrent 并完成整个 session 锁事务。没有在读取 snapshot 后释放 Boot 锁再写 session 的窗口，prepareReload 使用同一个 Boot 锁。
- `FoundationSecurity.mm`：generic read/write/delete 对 `session-v2*`、`foundation-session-v2*` reserved namespace 全部拒绝；新 session Keychain service 不使用 generic secure service。

输入环境白名单 development/staging/production；本批 `begin.nextEnvironment` 必须等于当前环境，**不提供跨环境转换事务**。所有协议数字排除 CFBoolean、NaN/Infinity、负数、小数和超过 JS MAX_SAFE_INTEGER。ticket、pending、原始 cleanupPrevious、公开状态、凭证、receipt/order 在每次解密加载和保存前校验；不能将 NSNumber 截断后当合法代次。

## 持久介质与失败边界

Application Support 的 `foundation-session-v2` 目录排除备份；目录0700、文件0600，文件读写使用 nofollow、普通文件校验、有界读取与临时文件→fsync→rename→父目录fsync。独立 `installation.secret` 为原生 SecRandomCopyBytes 32字节，永不返回 JS；installation 为其 SHA256 摘要。`bootstrap.marker` 是是否曾开始初始化的持久证据。

Keychain service 为 `foundation.session.v2.<bundle>.<installation>`、account=`ledger`，Synchronizable=false，AccessibleWhenUnlockedThisDeviceOnly。保存的是 CryptoKit AES-GCM 密文，AAD 绑定协议域/bundle/installation；明文凭证不落普通文件。随机nonce由CryptoKit生成。anchor只保存安装域、revision、密文SHA、pending/committed与HMAC，不保存凭证/Keychain密文副本。

提交顺序是：校验持有 Boot/Session锁和当前owner → 生成完整新密文 → 原子写 pending anchor（新revision/hash）→ SecItemAdd/Update → 原子写 committed anchor。读取要求 material、anchor、Keychain三者一致；pending anchor仅在Keychain密文hash、解密账本revision全部匹配时可完成同一提交。不存在“读取旧文件后降floor”路径。

| 故障点 | 重启行为 |
|---|---|
| 首次 marker 已写但 material/Keychain/anchor 任意未完成 | unavailable；不能静默 fresh |
| material/anchor/Keychain 单项丢失，或 marker 存在但 material/anchor 双丢失 | unavailable；不创建新key或重置revision |
| pending anchor完成，Keychain写未完成/失败 | 新floor与旧cipher不匹配，blocked；保留证据，不能回滚floor |
| Keychain新cipher完成，最终anchor写失败 | 再读验证pending新hash/revision后完成commit；inspect返回原receipt |
| material错误、AAD改变、cipher/tag篡改或anchor MAC错误 | 拒绝解密/加载 |
| 锁屏Keychain不可访问/权限/IO错误 | unavailable，不当errSecItemNotFound，不创建匿名账本 |
| 卸载清空整个沙盒而Keychain旧item保留 | 新安装随机材料与新service域，不自动登录旧身份；不枚举旧秘密 |

pending floor已推进而Keychain仍旧的恢复目前只能安全阻断；**本批没有提供人工修复/重新认证重建账本的管理API**。这是保守的可用性限制，不能通过删除marker/material/anchor过验收。系统或授权代码同时删除所有安装证据等价新沙盒，无法宣称硬件单调计数器防整安装回滚。

## 状态机与realm门禁

固定锁顺序：实例同步gate → Boot NSRecursiveLock/flock → session flock；锁内没有 JS、网络或清理hook等待。invalidate 同步取得实例gate并标closed；已进入事务必须在invalidate返回前结束，其后的排队操作拒绝。另一 native实例在同boot不能抢占realm；native Boot轮换后，新实例attach转交owner并递增revision，旧实例所有操作被BootCurrent拒绝。重复attach必须同boot/environment。

begin generation/revision递增，先持久credentials=null、transitioning和pendingCleanup，再直接响应 ticket、cleanupPrevious；restoreCandidate仅第一次直接响应可含秘密，不保存到receipt。已有未完成pending时继承原始cleanupPrevious，避免先前账号在崩溃后变成null目标。

ACK要求恰好network/query/images/debug/storage五域且没有重复，ticket及owner完全匹配；commit要求ACK完成、凭证有效期未过、正常schema。logout/expire/revoke的commit只能anonymous。fail保留旧清理目标、清凭证、generation递增、blocked/acked=false。cold attach后旧pending owner不变，不能拿旧ticket和新fence继续ACK/commit；必须新begin保留旧目标并重新清理。

refresh单ticket，60秒单调时钟期限；同boot/realm/ticket与全fence匹配才提交新凭证，过期返回EXPIRED，旧refresh不可写回。attach会清refresh ticket；恢复仍需共享层在线validate。refresh fail也可持当前refresh ticket生成blocked tombstone及旧账户清理目标。

receipt最多256条FIFO，保存requestHash、公开receipt以及begin的公开cleanupPrevious，**从不保存restoreCandidate/credentials**。同operationId+同完整输入hash返回同receipt且不再返回秘密，异hash拒绝；未知/淘汰operation inspect拒绝，shared进入outcome-unknown不重发。inspect直接返回SessionReceipt，不包`receipt`对象。拒绝操作可保存receipt但不推进public revision；成功操作才递增，以免拒绝本身使调用者fence不断落后。

## 真实编译和密码学证据

Xcode当前模拟器SDK：iPhoneSimulator27.0，deployment target arm64-apple-ios15.1-simulator。

- `xcrun swiftc -emit-object -emit-objc-header-path /tmp/FoundationSessionCrypto-Swift.h -module-name FoundationSessionCrypto -target arm64-apple-ios15.1-simulator -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" apps/mobile/ios/Boilerplate/FoundationSessionCrypto.swift -o /tmp/FoundationSessionCrypto.o` 成功。
- 生成ObjC ABI与手写声明核对为 `seal:key:aad:error:` / `open:key:aad:error:`。
- `xcrun clang++ -c -fobjc-arc -fmodules -std=c++20 -Wno-nullability-completeness -target arm64-apple-ios15.1-simulator -isysroot "$(xcrun --sdk iphonesimulator --show-sdk-path)" -I apps/mobile/ios/Pods/Headers/Public -I apps/mobile/ios/Pods/Headers/Public/React-Core -I apps/mobile/ios/Pods/Headers/Public/ReactCommon apps/mobile/ios/Boilerplate/FoundationSession.mm -o /tmp/FoundationSession.o` 成功；Boot/Security同参数 `-fsyntax-only` 成功。nullability警告抑制针对现有Boot头，不掩盖类型错误。
- **真实macOS CryptoKit执行**（同Swift helper，不是加密mock）输出：`CryptoKit roundtrip, AAD isolation, ciphertext tamper: passed`；`CryptoKit wrong installation material, invalid key length, nonce uniqueness: passed`。输入固定32byte测试key；验证错误32byte key、31byte key、不同AAD、密文末字节翻转全部抛错；同明文两次密文不同。测试不输出token/key/cipher。

上述证据不包含iOS Keychain访问、OS终止后的跨介质持久性或完整RN链接。Root必须继续四方法宿主实测、双实例/冷boot、锁屏/重装、每个介质故障点kill、旧realm迟到写与receipt重放矩阵。尤其不能把编译通过写成C10完成。

实现依据：[Apple CryptoKit AES.GCM](https://developer.apple.com/documentation/cryptokit/aes/gcm)、[SecItemUpdate](https://developer.apple.com/documentation/security/secitemupdate(_:_:))。卸载语义来源及生产门禁见同目录 `session-native-fencing.md`。

## B10 Root 原生宿主与冷启动验收

2026-10-14。Root已完成 Android MainApplication 注册、iOS真实PBX目标注册/Swift链接与双端最终内部Release构建、安装。`SessionDiagnostics`仅在原生内部测试参数显式启用时执行，普通配置诊断不再触发合成会话写入。

- [x] 两端首次真实四方法诊断各22项通过：严格能力、当前boot、同fence唯一胜者、持久tombstone、五域未ACK禁止commit、operation重放不再返回candidate、inspect直接receipt、旧fence拒绝、错误与整数校验、blocked无凭证。
- [x] 两端实际写入合成authenticated测试会话后终止App进程，冷启动初始phase仍authenticated；安装域相同、boot变化、revision递增，随后各23项通过，包含一次性cold restore candidate。最终保留blocked/pendingCleanup，未留下有效测试授权。
- [x] 报告只含公开状态与检查结果；凭证仅存在原生加密账本与短期测试内存，未写入报告。Android隔离Instrumentation的加密/OS锁证据另行归档，不冒充生产宿主跨进程CAS。
- [ ] 这些是**nativeProtocolOnly / operatorACK**诊断：五域ACK由测试操作者提供，未证明真实Network/Query/Image/Debug/Storage已经清理；合成凭证未访问实际业务认证服务。
- [ ] reload旧原生实例竞态、完整跨进程状态机、256条receipt压力、每一提交点kill、iOS锁屏/重装/介质故障、应用级环境事务与生产认证门禁仍待。整项C10未完成。

证据：[Android冷启动](../../artifacts/p1-batch10-android-session-cold/report.json)、[iOS冷启动](../../artifacts/p1-batch10-ios-session-cold/report.json)、[杀进程前记录](../../artifacts/p1-batch10-session-cold-window/)、[Android最终构建](../../artifacts/p1-batch10-android-final-release.log)、[iOS最终构建](../../artifacts/p1-batch10-ios-final-release.log)、[二进制摘要](../../artifacts/p1-batch10-final-build.json)、[397项B10截点回归](../../artifacts/p1-batch10-foundation-verify.log)。诊断可复跑：`node packages/tooling/accept-mobile-diagnostics.mjs --platform android|ios --mode session --output artifacts/<unique-directory>`。

补充实际重启：两端正常诊断落blocked tombstone后再次终止并冷启动，初始phase均blocked，各22项再次通过，旧credentials未成为restore candidate。证据：`artifacts/p1-batch10-{android,ios}-session-blocked-cold/report.json`。
