# B11/C12 真实 Host connectivity 验收 CLI

2026-10-14：新增 [脚本](../../packages/tooling/accept-host-connectivity.mjs) 和 [13项主机测试](../../packages/tooling/accept-host-connectivity.test.mjs)。没有修改 Host/native/provider/fixture，没有运行 ADB、simctl、设备启停或网络开关；设备结果由 Root 实跑归档。本 CLI 不生成/注入 native 报告、不模拟 UI、不关闭服务冒充系统离线。

## 默认只读

```sh
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node packages/tooling/accept-host-connectivity.mjs --platform android --output artifacts/p1-batch11-android-connectivity
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node packages/tooling/accept-host-connectivity.mjs --platform ios --output artifacts/p1-batch11-ios-connectivity
```

前置：Root 已安装当前内部 APK/App，并启动 core 诊断。这里只从实际设备读取 `staging/connectivity-diagnostic-report.json`；不自动重新启动诊断。报告没有 heartbeat，只在真实 observer 通知时写入，因此默认要求 observedAt 距当前主机时间≤90s，允许未来时钟偏差≤5s。可用 `--max-age-ms 1..300000` 明确调整新鲜度；仍 stale 应由 Root 获得新的真实报告，不能把旧文件复制/改时间。poll 单阶段默认15s，可 `--timeout-ms 1..60000`。

Android 默认 SDK adb 绝对路径，可用 `FOUNDATION_ADB` 指定；默认必须只有一台在线 device，可用 `FOUNDATION_ANDROID_SERIAL` 选定。iOS 采用 `FOUNDATION_IOS_SIMULATOR` UUID，未指定用 `booted`；App ID为 `org.reactjs.native.example.Boilerplate`。Android App ID为 `com.boilerplate`。iOS 全程仅 app container/文件读取，不改 macOS 用户主机网络。

Android 使用可靠 type/readability probe 与 `adb shell -T cat`，不相信此前发现可能 exit0 输出“No such file”的 `exec-out cat`。JSON最多512KiB；iOS lstat拒绝 symlink/非普通文件/超限。精确顶层字段：completed/history/observation/observedAt/platform/schemaVersion/serverReachabilityClaim。history≤128，所有state必须同realm、严格更大sequence，timestamp不倒退，最新 observation 内容等于history末项。跨poll允许重复读取原文件，但同sequence改内容、sequence/realm重置、重写重叠history均失败。closed、unknown和不支持状态明确失败/缺口，不注入online。

系统定义直接对照当前 [shared package](../../packages/foundation-connectivity/src/index.ts)、A/I native producer：Android constrained=null；unknown为unknown type/validation+null expensive，disconnected为none/no/null，connected有实际 type/yes或no/boolean expensive。iOS validated始终unknown，不冒认VPN；sequence0仅初始unknown/null flags，回调后expensive/constrained为boolean。connected只表示系统路径，`serverReachabilityClaim:false`必须同时在native报告和CLI结果中保持；不能据此宣称指定服务器在线。

## Android 显式 OS 切换

```sh
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node packages/tooling/accept-host-connectivity.mjs --platform android --android-toggle-network --output artifacts/p1-batch11-android-connectivity-toggle
```

只此flag授权切换，iOS拒绝它。必须先读到 connected；随后读取并持久保存 **实际原始** `settings get global airplane_mode_on/wifi_on/mobile_data`，当前工具只支持可明确还原的0/1值，null/2/其他值在修改前失败。调用 `cmd connectivity airplane-mode` 实际查询并与setting比对；命令不支持则失败。设备独占acceptance目录锁避免两次同设备切换并发，存在旧锁不能自动越过。

采用真实 `cmd connectivity airplane-mode enable`、`svc wifi disable`、`svc data disable`，观察同realm更大sequence的 disconnected；再依次恢复三个原始值（包括原来已关闭的radio），readback逐项比较，观察同realm继续增大的 connected。关闭所有radio仍无法 disconnected（例如模拟器默认以太路径）就失败/缺口，不能停HTTP服务或改报告替代。回调时间以首次OS mutation开始为下界，允许真实断网callback早于后续两个radio命令结束。

`finally`在部分命令失败、callback超时、非法/旧报告、realm更换、逻辑取消时仍独立尝试恢复每一项；单项失败不阻止另两项，证据写失败也不能阻止 OS restore。SIGINT/SIGTERM请求协作退出并走恢复，命令有20s物理超时。SIGKILL/主机崩溃无法承诺 finally，原始settings独立保存在run目录，应由Root按其数字值真实恢复并复核，不能声称自动完成；检查状态后人工处理stale锁。restore不确认则 exit1且显式 `original-os-settings-restoration-unconfirmed`，不当通过。

Android shell命令依据：[AOSP svc.sh](https://android.googlesource.com/platform/frameworks/base/+/refs/heads/main/cmds/svc/svc.sh) 将wifi/data转发到OS服务；[AOSP ConnectivityService ShellCmd](https://android.googlesource.com/platform/frameworks/base/+/465088ed2f4591d08738b2306f213c5149b3484b/services/core/java/com/android/server/ConnectivityService.java) 定义 airplane-mode 查询/enable/disable；[Android Settings.Global](https://developer.android.com/reference/android/provider/Settings.Global#AIRPLANE_MODE_ON) 定义全局setting。2026-10-14核验；这证明接口依据，不证明当前模拟器支持，实际命令和callback仍由Root门禁确认。

## 证据与验证范围

每次新建 `--output/run-<time>-<UUID>/`（0700），progress report通过private临时文件原子替换，同一run内更新；旧run与历史制品不覆写。首次 mutation 前以0600/wx独立保存 original-settings.json，report.json保留原始、命令成功/失败、OS回调报告、恢复readback和失败code。stdout只有platform/mode/passed/code/output，无raw provider错误/令牌。未修改 secure history或public config pointer。

```sh
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node --test packages/tooling/accept-host-connectivity.test.mjs
apps/mobile/node_modules/.bin/prettier --check packages/tooling/accept-host-connectivity.mjs packages/tooling/accept-host-connectivity.test.mjs docs/tasks/host-connectivity-acceptance.md
```

Node24.19.0 **13/13 passed**；syntax/格式通过。这些测试用可控host IO验证严schema/OS定义、顺序篡改、前置settings、只读不变网、真实命令适配合同、静态/noop不能pass、部分失败/realm变换/取消后的restore、restore异常及磁盘失败。它们没有操作任何设备，不算NativeConnectivityManager/NWPath实际结果。Root分别保存A/I只读实跑；Android可另跑toggle并核对原设置恢复；iOS切网/真机行为与Harmony仍应独立登记门禁，不扩写本CLI为三端都已通过。

## Root 实跑截点

2026-10-14只读复核 Root 已落盘证据：[iOS observe-only](../../artifacts/p1-batch11-ios-connectivity/run-1791926462564-f2a0ef16-2cdf-44fe-a3d2-a52553a3b7ff/report.json) 为 completed/passed=true，实际 NWPath 报告为 connected/wifi、validated=unknown、sequence=1；没有网络修改命令。这仅证明实际当前系统观察，不证明 iOS 断网/恢复或指定服务可达。

[Android settings 切换](../../artifacts/p1-batch11-android-connectivity/run-1791926462564-96e613b8-ff9a-497f-b0ab-b24cefa3031d/report.json) 为 passed=false、`os-disconnected-callback-not-observed`：三项真实切换命令完成，未观察到 disconnected，随后三项恢复命令完成，readback 确认 airplane/wifi/data 原始值 0/1/1。该失败与独立原始设置文件保留，不能将命令成功当成系统断网通过。

Root 的独立 [Android emulator radio 验收](../../artifacts/p1-batch11-android-connectivity-radio/report.json) 也为 passed=false、`disconnected-callback-missing`；真实 data unregistered 命令返回 OK，但未观察到 disconnected，finally 恢复 home 且系统设置仍为0/1/1。现有实际报告收到同realm sequence2→6 的 connected/cellular 更新，证明读取与回调，尚不能证明离线/恢复转换。CLI/provider保持原实现，不把开关状态伪映射 offline；Android离线转换、iOS断网/恢复、真机及Harmony门禁继续保留。
