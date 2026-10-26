# Permissions 运行验收

工具仅接受应用标识 `org.example.permissionsconsumer` 的可调试 APK，安装前离线校验标识及对应的 CAMERA 声明。`--consumer` 必须指向通过最终归档实际安装的消费者，SDK 必须是物理目录。安装使用普通 `adb install -r`，安装后重新读取设备 APK 比对哈希；不清数据、不修改 APK、不通过 shell 授权或撤权。

先启动专用 Android 模拟器，再分别运行，输出目录必须不存在：

```sh
python3 tools/runtime-acceptance/android-permissions.py \
  --apk /absolute/PermissionsConsumer-android-default.apk \
  --consumer /absolute/PermissionsConsumer \
  --profile default --serial emulator-5580 --port 8098 \
  --out-dir /absolute/fresh-default-evidence

python3 tools/runtime-acceptance/android-permissions.py \
  --apk /absolute/PermissionsConsumer-android-camera.apk \
  --consumer /absolute/PermissionsConsumer \
  --profile camera --serial emulator-5580 --port 8098 \
  --out-dir /absolute/fresh-camera-evidence
```

Node 24 必须在 PATH。工具创建临时 Metro 工程，只读取消费者已有依赖，使用相同字节的 `permissions-probe.js` 和公开 SDK。默认模式验证 unavailable；camera 场景要求实际状态为 not-determined，不通过重置数据制造条件。Android API34 英文权限界面的按钮从实际 UIAutomator tree 按系统资源 ID 定位。使用其它 OS／语言时应先检查真实 UI，不盲点坐标。

camera 完整场景执行一次真实拒绝和一次使用期间授权，最后保留授权及历史标记。对已经请求过的同一应用，该初次申请场景不能直接重跑；报告会拒绝前置状态。应保留历史结果，并为后续场景编写适合当前实际状态的测试，或使用独立授权的另一个薄壳身份。

每阶段记录截图、UIAutomator tree、Activity 与 package dump；报告关联 runId、realm、PID、原生事件、APK／SDK／执行工具哈希及 Metro 响应。实际 JavaScript 从 multipart progress 中分离后比较，冷启动与首次加载须相同。测试 JS 不进入任何产品包的发布白名单。

`finally` 停止本消费者，恢复原开发偏好文件，移除本次 reverse／远端 XML、临时 Metro 工程和服务；保留应用数据与共享依赖。工具不负责停止既有模拟器。由本次任务启动的专用实例可在验收结束后正常关闭，保留 AVD 数据。

当前结果见 [默认模式](../../artifacts/foundation-v2/permissions-delivery/runtime/android/default-r2/runtime-report.json)和[相机模式](../../artifacts/foundation-v2/permissions-delivery/runtime/android/camera-r2/runtime-report.json)。它们证明实际 Android RN 桥和记录范围内的 OS 行为。`Request and cancel now` 在 SDK 微任务派发前取消，不能证明弹窗期间的物理锁；`Dispose provider` 不等同原生模块销毁。扫码竞争、物理 UI 取消／迟到回包、Harmony、真机及原生版本升级另验。iOS独立结果及限制见下。

首轮 Metro 嵌套依赖解析失败及首轮 camera 按钮文字不匹配均保留失败记录与执行源；通过批次分别为 default-r2 和 camera-r2，未覆盖旧报告。

## iOS Permissions 运行验收

本工具针对专用消费者 `org.example.permissionsconsumer`，组件名为 `PermissionsConsumer`。输入是实际安装公开归档后完成原生构建的报告，要求 SDK 与原生库均为 `0.1.0-next.0`，并核对安装目录中的 SDK 字节。它不修改 SDK、权限库、原生宿主或已归档产品。

```sh
python3 tools/runtime-acceptance/permissions-ios-runtime.py \
  --build-report /absolute/installed-consumer/verification.json \
  --output /absolute/fresh-ios-runtime-evidence
```

需要现有物理 npm 消费者依赖、Node 24、Xcode、CocoaPods 自带的 xcodeproj Ruby gem，以及工具中明确列出的专用 iOS 26.5 Simulator `173917FB-915D-4908-9823-3574ED1DBF52`。工具校验设备名称、应用标识、Simulator 平台及原产物哈希后，才允许安装或启动。更换设备或包版本前应审查相应准入条件。

工具解开输入报告中的默认 Production 和 Camera Release `.app`，只替换内嵌 `main.jsbundle`，核对其余文件以及完整原生二进制和各架构 `__TEXT,__text` 的字节未变。测试 JS 使用固定副本的共享 probe 和实际安装的公开 SDK，另调用真实原生 `cancel`（无活动请求），避免把 SDK 的无活动快捷返回当作原生调用证据。普通 unsigned Simulator 产品实际可安装启动，无须重签或修改签名策略。默认与 Camera 是同一版本的宿主能力策略变体，不是库版本升级。

独立 XCTest runner 只操作该消费者、Home 和系统 Settings。验证真实四方法可见性、状态／请求／取消／设置、后台前台、dispose 后拒绝、新 provider 及进程冷启动的新 JS realm。HTTP 事件是实际 RN 报告；异步发送的到达次序不保证等于 JS sequence 顺序。截图、xcresult、命令、执行开始时源哈希、包和 bundle/map 哈希均保留。源码映射另核对实际公开 SDK dist 内容。

当前 iOS 26.5 Simulator 的 Camera 真实返回 `unavailable/canRequest=false`。默认版请求和设置返回 `E_UNAVAILABLE`；Camera 版请求返回 unavailable，但设置可真实打开系统 Settings 后返回。该结果不证明相机授权弹窗、允许／拒绝、扫码竞争、弹窗期间取消／迟到结果或真机能力。`Request and cancel now` 只验证 SDK 派发前取消；dispose 不等同原生模块销毁。

首轮保留测试工具 `.xctestrun` 移动位置导致相对 `__TESTROOT__` 错误的红档；第二轮修正测试路径和 collector URL 解析后，从头完整通过四阶段。当前工具的执行源哈希对应第二轮报告，不能将首轮描述为已执行修正工具。

工具结束时停止自己的 log stream／collector，停止消费者，只关闭自己从 Shutdown 启动的专用 Simulator，并删除本轮临时工程和 UI DerivedData；不清 TCC、不擦除数据、不删除设备、不清共享缓存。输入消费者工程保留到批次审查后，再按其拥有者授权统一清理。发生失败后重新运行前，应先核对并删除该工具添加的三个文件 `permissions-ios-shared-fixed.js`、`permissions-ios-entry-default.js`、`permissions-ios-entry-camera.js`，不要改其它文件；输出必须使用新目录。

当前证据见 [完整第二轮运行](../../artifacts/foundation-v2/permissions-ios-runtime/runtime-r2/runtime-report.json)，首轮失败保持原文。测试工具及 JS 不进入公开包的发布白名单。

## Harmony 默认状态与进程冷启动

```sh
python3 tools/runtime-acceptance/harmony-permissions.py \
  --out /absolute/fresh-harmony-runtime-evidence
```

此工具只使用已封存的原始未签名 HAP（固定 SHA、应用 `org.foundation.permissionsconsumer`、`EntryAbility`），不替换 JS、不构建、不改变签名策略。HAP 内已包含实际公开 `PermissionProvider` 调用原生 `getStatus` 的默认页面。运行前拒绝所有既有 Emulator/qemu 进程及已连接的专用目标，只能启动明确拥有的 `Foundation_H18_API23_R1` / `127.0.0.1:12084`，并验证实际 API23。

新装模式会先确认该应用不存在，再使用正常 `hdc install`。如果上次原包已经成功安装，默认拒绝替换；本次受控续验使用：

```sh
python3 tools/runtime-acceptance/harmony-permissions.py \
  --out /absolute/fresh-harmony-resume-evidence \
  --resume-report /absolute/original-runtime-r1/verification.json
```

续验绑定旧执行快照里的原 HAP SHA、真实成功安装命令与日志 SHA、同实例配置及 `bm` 应用标识、版本、安装时间、uid、模块和 Ability 信息，不重新安装，不清数据。这是正常安装记录和稳定系统元数据的归属证据，不声称从设备重新读取 HAP 字节。工具保存首次与 force-stop 后冷启的不同 PID、原图、布局树、按实际 PID 读取的 hilog，以及 SDK source-map 和 NativeLifecycle 唯一 canonical 编译绑定的原档哈希。

当前默认页面在 API23 上截图显示相机 unavailable；但此 RN Release 界面的布局树仅有 RootView，无 Text 子节点。顶端文本与系统状态栏重叠，Vision OCR 也无法完整准确还原 JSON，因此 raw OCR 不补字、不改造成通过结果。首轮树解析失败保留 FAILED；第二轮的进程冷启动通过，完整 `permission:camera/status:unavailable/canRequest:false` 需结合两张原始截图独立人工核定，不称可访问性文本验收通过。原界面布局未作修复。

工具只停止自己的应用和启动的官方 Emulator launcher，保留实例和所有应用数据；已有 AppInfo 应用的前后 `bm` 元数据必须保持一致。无卸载、wipe、旧应用启动或私有数据读取。本轮只限默认 `getStatus` 及进程冷启动；四方法、相机授权、物理 UI busy/cancel/迟到结果、API12、真机、原生升级和 Lifecycle 事件均不在范围。

证据见 [Harmony 第二轮](../../artifacts/foundation-v2/permissions-harmony-runtime/runtime-r2/verification.json)及[核验报告](../../artifacts/foundation-v2/permissions-harmony-runtime/verification-r1.json)。这些结果不更改已封存的构建和 Android/iOS 批次。
