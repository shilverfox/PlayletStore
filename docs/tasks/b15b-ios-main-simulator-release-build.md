# B15b iOS 主 App 完整 Simulator Release 构建

本片实际运行主工程 workspace/scheme 的完整 Release build/link，使用全新独立 DerivedData；不是仅编译 4 个 TU。`xcodebuild` exit 0 / `BUILD SUCCEEDED`，主 App arm64 与 x86_64 各完成实际链接并合并。产物未签名、未安装、未启动，不计 physical device、Keychain provider 授权、RN 运行或生产发行通过。

证据目录：`artifacts/p1-batch15b-ios-full-release-r1/`。实际命令在 `command.json`，完整日志 `build.log`，原 Xcode 结果包 `Build.xcresult`，解包验证 `validation.json`，源/配置前后 `inputs-before.json` / `inputs-after.json`。

## 构建输入与副作用

- 显式 Node **24.19.0**：`/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node`。
- Xcode 27.0 / iPhoneSimulator27.0 SDK，Release，generic Simulator，`ONLY_ACTIVE_ARCH=NO`、arm64+x86_64、`CODE_SIGNING_ALLOWED=NO`。
- 复用已安装 node_modules、Pods/Manifest.lock、原生成 codegen 和 Pods 内预置 RN/Hermes frameworks/cache；没有执行 pod install 或下载依赖。没有复用/覆盖旧 DerivedData、formal archive 或 App 安装态。
- 先审实际项目脚本：RN bundling 输出到新构建目录；Pods/codegen 生成物单列；旧 Start Packager 脚本仍会写既有 node_modules `.packager.env`，本次最终字节一致。设置 `RCT_NO_LAUNCH_PACKAGER=1`，不探测/启动 Metro 服务。清理 `FOUNDATION_MODULE/SKIP_BUNDLING/ENTRY_FILE/BUNDLE_CONFIG/...` 的继承覆盖，Release 确实打包主 JS。
- **546 个受控 source/config 输入前后 SHA 全部相同**，构建脚本/依赖配置一致，现 codegen 字节变化 **0**。无需改工程、源码、配置、wire 或默认开关。

## 实际包验证

对真实 `.app` 归档后解包，逐项比对全部 **67 文件**的字节与模式，随后核对：

- Universal 主可执行文件 **21,424,248B**，SHA `1e29ba55268b56b9b82be9f102fa80d9c08c930141f949c61fd199ef20800b9f`；两 slice 的 Mach-O build platform 均 Simulator。
- 最终 Info `UIAppFonts=[StintUltraCondensed-Regular.ttf]`。TTF 与 OFL 许可分别与源资源 byte-for-byte 一致；TTF sfnt header 与 OFL 文本存在。没有把静态资源存在当成字体实际渲染验证。
- 最终 Info `FoundationInternalHost=NO`，四个 candidate provider 配置键均不存在，保持 default disabled；不把缺配置当运行时授权通过。
- 实际 `Assets.car` 用 Apple `assetutil --info` 解析，包含 AppIcon / SplashIcon；**20 PNG** 逐项检验签名、chunk CRC、IHDR 宽高与 IEND。
- 实际 `main.jsbundle` **5,215,493B**，Hermes bytecode magic 正确，SHA `2a099cd64947d8e69e0c7bd44686643804eb33c486bd258ded11d618313da5d6`。只证明打包，不宣称 RN 启动或远程模块运行。

App 归档 `Boilerplate-Simulator-Release.app.tgz`：18,969,075B，SHA `60343d9df3d91015d82923d0141fc38c0ca3f426bcac2fa823f79a57231ed6a1`。完整包清单、PNG、资源/JS/可执行 SHA 在 `validation.json`。

## 诊断与边界

实际编译无 error；完整日志保留 **881 条 compiler warning diagnostics** 和 4 条 build script warning，分类与原生路径列表在 `warnings.json`。主工程涉及旧 nullability、deprecated RCTAppDelegate、尚未接业务的 static helper unused、Network implicit self 等；本片没有顺带修改这些源码。Pod warnings 同样完整保留，不称零 warning 构建。

首次包检查 artifact 脚本错误地假设 `Ld` 直接输出 `.app/Boilerplate`；实际 Xcode 在 `Objects-normal/<arch>/Binary/Boilerplate` 链接后合并，已按真实路径修正。失败的只读检查日志保留 `package-validation-first.log`，App 构建本身从未失败；最终 12 项包检查全通过，归档后字节/模式一致。

- [x] 主 App 双架构完整 Release build/link。
- [x] 默认开关、TTF/OFL/PNG/Assets.car/JS bundle、解包与哈希归档。
- [x] 源码/配置与生成物前后核对。
- [ ] 真机/模拟器安装启动、RN 运行、字体视觉验收。
- [ ] 正式签名、provider Keychain、schema3 Host/四域业务能力。
