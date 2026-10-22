# Managed Host 只读运行验收工具

工具：`packages/tooling/accept-managed-host.mjs`。Node.js 24。仅接受 `--platform android|ios --output artifacts/<new-directory>`，输出目录必须不存在，私有权限，拒绝路径穿越和 symlink。

- [x] 可执行 OS 适配：Android ADB / iOS Simulator `simctl`，明确启动 `internal-tools` + `all`。
- [x] 在启动前保存旧文件名集合、旧 public boot ID；停止当前进程后启动新进程，120 秒内等候本轮 immutable public observation。
- [x] 按真实 `managed-session-readonly-v1` 协议验证 schema、platform/profile、9 个唯一检查、5 个资源绑定、ready 状态、合法 anonymous/authenticated Session、cleanupPending=false、同 boot/realm 和 identityKey。原生 fresh anonymous generation=0 合法。
- [x] 拒绝旧时间/旧 boot/旧文件名、错误 domain digest/sequence、重复语义状态、已到期认证、不同 realm、文件被覆盖、截图期间新状态及身份变动。截图结束重新验证有效期。
- [x] Android 读取真实 AX XML 与 screenshot；iOS 读取真实 screenshot。使用唯一文件名保存每次 capture，未伪造 UI 行为。
- [x] Native Boot envelope 和 Android Session cipher 仅保存 SHA-256/字节数；Boot 仅导出 public bootId/startedAt。不落私有健康状态，不解密、不宣称外部 MAC 验证。
- [x] iOS 读取真实 Session `anchor.json`，校验 installation/revision 与观察报告相同，只记录 anchor SHA/字节数和声明的 cipher digest。密文存在 Keychain，本工具无法独立读取；摘要明确 `rawCipherAvailable=false`、`externalMacVerification=false`。
- [x] 18 项独立测试通过：真实工具执行器使用注入 OS 边界测试，含旧报告、状态重复、错身份、幂等文件变化、过期及私有输出目录负例。这些是工具/协议测试，不是设备验证。
- [ ] 总控在新构建双端实际运行并验收产物；本工具交付者未操作设备、服务或安装状态。

## 使用

总控应确认已安装目标构建；工具不执行安装、数据清除、端口配置、raw diagnostic 启动或 ledger 写入。force-stop/terminate 与显式 managed profile 启动属于本次验收操作。输出 `summary.json` 的 `passed=true` 才算工具通过，进程失败返回非零。

```sh
FOUNDATION_ANDROID_SERIAL=emulator-5556 node packages/tooling/accept-managed-host.mjs --platform android --output artifacts/p1-batch14-managed-android
FOUNDATION_IOS_SIMULATOR=11FFA4D4-7E7B-44EA-89D6-1F1CB1120B52 node packages/tooling/accept-managed-host.mjs --platform ios --output artifacts/p1-batch14-managed-ios
node --test packages/tooling/accept-managed-host.test.mjs
```

ADB 路径可由 `FOUNDATION_ADB` 指定，否则采用 `$ANDROID_HOME/platform-tools/adb` 或本机 Android SDK 路径。Android 目标采用 `FOUNDATION_ANDROID_SERIAL`、`ANDROID_SERIAL`、默认 emulator-5554 的顺序；验收总控应显式指定目标。iOS 必须指定 `FOUNDATION_IOS_SIMULATOR`。Android 读取私有目录沿用现有验收工具的 root ADB 模拟器环境，非 root 设备不能读取时严格失败；工具不提升权限。

## 证据含义与边界

报告验证 JS 当前观察、native capability 检查和实际 HostSession 的 network/query 绑定，搭配真实原生启动 ledger 的 public boot ID 和密文/anchor 指纹。此证据不等于独立执行所有服务操作。摘要明确 `nativeServiceBindingsObserved=true`、`nativeServiceOperationsIndependentlyVerified=false`。本工具不证明 camera、账户恢复、生产认证、iOS Keychain 独立读取或发布真机能力。

失败会尽力保存真实截图、Android XML、native 输入指纹和最后已验证的 public report。早期目标/容器解析失败只输出错误并返回非零；不伪造报告。所有源文件保持不变，未触碰 SDK、native、App、fixture、运行服务。

## 工具修订 2

总控首次 iOS 执行因 app 已停止而收到 simctl POSIX ESRCH：status=3，domain=NSPOSIXErrorDomain/code=3，包含精确 bundle 与 `found nothing to terminate`。现仅对此系统返回确认“已停止”；其他 domain/code/status、未知 bundle 或含糊 not-running 字样仍拒绝。首次失败证据保留 `artifacts/p1-batch14-managed-ios/summary.json`，不得覆盖。修订 2 的 15/15 工具测试包含该分支及负例；修订者未操作设备。

## 工具修订 3：明确主机与原生时间域

总控 Android 首次失败保留 `artifacts/p1-batch14-managed-android`：工具错误地使用主机时间比较设备墙钟，实际 device 比 host 慢约 568–676ms。总控独立采样确认 `adb shell date +%s%3N` 可返回严格 13 位 epoch 毫秒（一次 hostBefore=1792055629463、device=1792055628795、hostAfter=1792055629480、往返17ms）。此修订不添加任何容许 skew，不调整设备时钟。

- Android 停止进程后、启动前执行实际 `adb shell date +%s%3N`；未知格式、秒精度或不支持 `%3N` 直接失败。
- `startedAt`/`startedAtHost` 是主机 epoch，`observationStartedAtNative` 是独立设备采样阈值。原生 Boot startedAt、JS observedAt 和认证 expiresAt 均使用设备 epoch 比较；每次候选校验及截图后再次实际采样设备时间。采样时间倒退严格拒绝。
- iOS Simulator 明确使用同主机 epoch 的 Date.now 采样，记录 domain；不声称物理 iOS 设备时钟已测量。
- 实际 120 秒超时使用主机 `performance.now()` 单调时钟，与任意 epoch 分开；摘要 `clockEvidence` 包含域、来源、hostBefore/After、nativeEpoch、往返耗时、偏移区间及相对首次采样的漂移区间。
- 原 baseline 文件排除、新 boot ID、同 boot/realm、只读报告、9 检查和截图后复核不变。18/18 工具测试新增真实 Root 样例解析、慢设备时钟、旧 boot、旧报告、错误跨域时间、原生认证过期及时间倒退负例。

修订 2 的 iOS 实际运行由总控完成并通过，证据 `artifacts/p1-batch14-managed-ios-r2`；修订 3 双端实际运行仍由总控执行。此处未操作设备或服务。
