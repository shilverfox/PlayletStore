# C34 本地新项目生成器

状态：CLI/临时目录回归及真实工程复制已冻结；没有宣称全新机器或三端完整构建通过。没有修改当前 App、SDK、原生基线或 fixture。

## 命令与输出

Node 24，无新 npm 依赖：

```sh
node packages/tooling/create-project.mjs \
  --source /absolute/path/PlayletStore \
  --target /absolute/path/new-project-container \
  --name sample-app \
  --android-id com.example.sample \
  --ios-id com.example.sample \
  --harmony-id com.example.sample \
  --environment production
```

目标必须不存在；生成器独占创建容器，项目放在 `<target>/project`，避免 rename 覆盖用户目录。父目录须已存在且路径每级不能是 symlink；macOS `/tmp` 是 symlink，测试用实际 `/private/tmp`。不接受未知或重复参数，不允许 source/target 嵌套。环境只接受 development/staging/production，默认 production。ID 使用至少三段小写合法命名，名字用于 package/displayName；内部 RN/Xcode scheme 名仍 Boilerplate，避免不完整地重命名注册类/目标。

输出 `foundation-project.json` 是公开配置及模板来源，不存凭证。`GENERATION.json` 列复制输入/输出源文件路径、SHA256 和模式；templateVersion 是输入规范清单 SHA256，无 Git 也可复核。源文件复制后再次完整摘要比较，变化则失败并清理自有临时目录；不会尝试冻结 Root 的并行编辑。

## 三端适配与依赖

Android applicationId/namespace/Kotlin 包及路径替换；iOS PRODUCT_BUNDLE_IDENTIFIER（包括设备覆盖）和显示名替换，清除 DEVELOPMENT_TEAM；Harmony AppScope bundleName 与代码中的旧 bundleName 替换。保留真实原生基础代码及 demo-a/demo-b 模块例子。Android 去掉继承的 debug keystore 指定与 release debug 签名，交付签名需项目自行配置。没有复制 keystore/provision/private PEM。

mobile yarn.lock、Gemfile.lock、Podfile.lock 与 Harmony npm/ohpm lock 保留。mobile 直接 dependencies/devDependencies 按现有 yarn 锁精确版本改写，并将精确 selector 加入原版本 stanza（不重新解析依赖）；Harmony manifest 已固定版本，修改 package-lock 根 name 与 manifest 一致。未声称已在无缓存网络环境验证 frozen 安装。

初始化命令：

```sh
cd <target>/project
node packages/tooling/create-project-init.mjs
cd apps/mobile
corepack yarn install --frozen-lockfile
# 按本机 Ruby/Xcode 配置执行 bundle install、bundle exec pod install
cd ../harmony
npm ci
# 使用所支持 DevEco SDK/ohpm 安装 harmony/ 内锁定依赖
```

init 只解压随模板复制的固定 curl 8.22.0 / MbedTLS 3.6.7 官方归档，先验证固定 SHA256，目标 src 必须不存在；不会下载代码或使用私钥。真实初始化已在生成目录执行成功。归档本身包含上游公开测试向量/测试密钥，并非应用私有凭证；源码和许可证保留。cacert.pem 是固定公共 CA 快照，保留且由原生 CMake 校验。私有调试信任公钥不继承。

## 默认安全边界

不复制 node_modules/Pods/oh_modules、构建输出、artifacts、.state、research、机器日志/产物、隐藏目录、rawfile 旧 bundle、应用签名材料。保留 LICENSE-RNOH、UPSTREAM-LICENSE、curl/MbedTLS/Mozilla CA 许可证。排除旧解压 native-deps/src，通过固定归档恢复，避免机器 configure 结果混入模板。

installation/release/config fixture 与 Harmony host-config 递归清除公钥、runtime ID、runtime fingerprint、运行时 origin/URL，enabled/allowHttp=false；iOS/Harmony内部host默认 false，Android内部标志仍默认 false。应用运行时新指纹、服务信任、原生签名和发布 enrollment 必须新项目独立建立；无旧签名可直接激活。未知文件若包含私钥标记、典型诊断 P256 公钥或绝对用户目录路径则拒绝，而非静默复制。此扫描是额外误用检测，不是任意数据秘密识别保证。

环境写入公开项目配置和关闭的 fixture，生产正式后端/认证/发布配置仍需项目接线；没有动态信任注入，也没有自动启用内部诊断。自部署 release/config/telemetry 服务作为独立部署工作，不在此生成器复制范围，C35 不计入本任务。

## 验证与证据

`node --test packages/tooling/create-project.test.mjs`：5/5。包括三端身份及默认关闭、公钥/旧 runtime 清除、锁版本、许可证、已有目标保护、symlink、源变化清理、未知私钥拒绝。

真实源码生成 `/private/tmp/foundation-generator-final/project`：435 个模板源文件，mobile 直接依赖未固定数量 0，5 个上游许可证文件保留。模板版本 `sha256:712c54052f43207123224ac15832fa4318d536d29ff8fd9ce7722b567c06824d`（Root 后续源变动会产生新版本）。此前同一实现生成目录已成功验证固定归档解压；此目录只是临时验收产物，不是用户发布项目。

剩余验收：Root 稳定源码后再生成；fresh JS 安装、Pod/Gradle/ohpm 锁实际解析、A/I/H 完整编译、三端更换身份启动、签名与新 runtime/发布端到端闭环。当前证据不覆盖这些路径。

## C34 独立安装与 A/I 构建验收增量

本节更新前述“未完整构建”状态：已在独立目录 `/private/tmp/foundation-c36-build/project` 完成真实依赖安装和 A/I Release 构建；未安装/启动设备，不代表运行验收。最初目录无 node_modules/Pods/原生 build，使用机器已有 Yarn/Gradle/CocoaPods 下载缓存；修复后由重新生成的源码覆盖该测试目录，复用已安装依赖和构建缓存。不是全部依赖从公网重新下载，也不是最终修复后完全无缓存构建。

实际缺口与修复：

1. **默认启动进入诊断实验室**：复制原 App 会挂 ModuleLab；清空 fixture runtime 后又导致 BootHost runtime 校验失败。生成器现在输出 `GeneratedStarter.tsx` 并修改生成目录 index.js 入口，确认原生 Boot shell-ready 后显示项目/环境/未配置 runtime trust，不执行模块、账户认证或诊断。原基础源码与例子仍保留以供接线。Harmony 默认入口去掉 NativeDiagnostics，保留真实 Boot shell-ready；没有将 shell-ready 宣称成会话 auth-ready。
2. **Android 首次构建失败**：锁定实际 Reanimated **4.2.2** 的 CMake 指向 Worklets 的旧 `intermediates/cmake/release` 路径，而 Worklets 0.7.4/当前 AGP 输出为 cxx 与 prefab_package。新增 `create-project-prepare.mjs`，生成 mobile package 的 postinstall 调用它；仅接受 4.2.2 与唯一匹配的旧 CMake 字符串，改为真实 prefab_package 路径，未知版本或布局拒绝。幂等。没有修改原工程 node_modules/native 源码。修后 `:app:assembleRelease -PreactNativeArchitectures=arm64-v8a` 成功，489 tasks（453 executed），输出 app-release-unsigned.apk；aapt 确认 package=com.example.c36probe、SDK24/35。原调试签名未继承。
3. **iOS 首次 `pod install --deployment` 失败**：原工程 RN prebuilt 本地 podspec source 包含原绝对路径，重定位后 React-Core-prebuilt、ReactNativeDependencies、hermes-engine 三项 SPEC CHECKSUMS 不同。正常 pod install 成功；diff 仅三项 checksum，所有 pod 版本未变。新增 `create-project-pods.mjs` 执行 pod install 并严格审计锁差异：只允许上述三项 SHA1 checksum 改变，版本/其他字段变化则恢复原锁并失败。这不是静默宽松重算所有依赖。

推荐初始化补充：

```sh
# 在生成项目根目录；初次 mobile 安装触发受控 postinstall
cd apps/mobile
npm exec --yes --package=yarn@1.22.22 -- yarn install --frozen-lockfile --non-interactive
cd ../..
node packages/tooling/create-project-pods.mjs
```

mobile packageManager 固定 yarn@1.22.22。本机 CocoaPods 可用且版本与锁兼容，尚未单独验证干净 Ruby bundle 环境。初次 Pods 下载了 RN/Hermes tarball，也复用了机器 CocoaPods 缓存。iOS 使用 Root 已修正的 Network.framework app phase，`xcodebuild -workspace Boilerplate.xcworkspace -scheme Boilerplate -configuration Release -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath /private/tmp/c36-ios-derived CODE_SIGNING_ALLOWED=NO ARCHS=arm64 ONLY_ACTIVE_ARCH=YES build` 得到 BUILD SUCCEEDED。产物 CFBundleIdentifier=com.example.c36probe、CFBundleDisplayName=c36-probe、FoundationInternalHost=NO。

证据日志（本机临时文件）：`/private/tmp/c36-yarn.log`、`c36-yarn-postinstall.log`、`c36-ts-fixed.log`（strict app tsc 无错误）、`c36-android-fixed.log`、`c36-pods-audited.log`、`c36-ios-build.log`。Harmony `npm ci --ignore-scripts` 完成，仅证明 npm lock 解析/安装；未完成此新工程 ohpm/Hvigor/设备构建，不能当鸿蒙端验收。其 npm 产生依赖弃用与 audit 提示，未在本任务无依据升级锁定依赖。

7/7 生成器测试通过，新增安全 starter、固定兼容补丁幂等/未知版本拒绝、Pod checksum 允许边界与版本漂移锁恢复。新增 helper 也只位于 `packages/tooling/create-project*`，未修改主工程 App/native/SDK/fixtures。仍待：最终稳定模板全新无构建缓存复跑、真机签名配置、三端设备启动及基础功能、runtime/服务/认证生产接线。

编号校正：项目/模块生成器对应权威清单 **C34**。历史临时目录、日志与探针中 `c36` 仅为旧证据名称，保留原路径以便复核；不能据此宣称 C36 三端质量门禁/真机矩阵完成。

## C34 review 修复：JNI 重命名与 manifest 工具闭包

Java/Kotlin 点号包名替换不足以修改静态 JNI 函数。现生成器将 `Java_com_boilerplate_` 转为目标包名的 JNI mangle：每个 `_` 先编码 `_1`，`.` 再编码 `_`。测试复制真实 FoundationFileTransactions.cpp 并指定 `com.example_app.native_probe`，验证符号 `Java_com_example_1app_native_1probe_FoundationFileTransactions_moveNoReplace` 与 Kotlin 路径一致。NDK27 `aarch64-linux-android24-clang++ -shared -fPIC` 编译独立新生成源码成功，导出符号日志已归档；这是编译/符号证据，尚非运行调用。

增加 runtime-baseline.mjs 与 check-module-manifests.mjs 到复制白名单，根 scripts 增加 modules:manifest/modules:verify。未复制内部 sign-ios-simulator 或 fixture 私钥。实际独立工程已执行 build-modules、check-modules、generate-module-manifests、check-module-manifests，Android/iOS × demo_a/demo_b 四制品均通过；前置为 mobile JS 安装、A 原生 autolinking/codegen、iOS pod/codegen。runtime baseline 是 build-inputs 描述，必须在原生源码/依赖/生成输入稳定后重新生成，不等于二进制签名或三端运行认证。

最新回归 9/9。日志已按 Root 要求复制到 `artifacts/p1-batch11-generator-*`，包含 yarn、pods、A/I build、JNI symbol、模块 build/check/manifest/manifest-check 与测试。日志不含私有凭证。独立 generated app 正准备直接 JNI move + 已存在目标 NO_REPLACE 源/目标字节校验探针；Root 正占用设备前台，此时尚未安装/启动，不改变主包状态。探针仅属于临时 generated app，不写入生成器默认 Starter。

### C34 JNI 实际运行追加

Root 释放设备前台后，已将临时签名 `/private/tmp/c34-jni-probe.apk` 安装到 emulator-5554，独立包 `com.example.c36probe`。真实 JNI 直接调用：先把 source 的 `first-bytes` 移至新 destination；重新写 source=`second-bytes`，再次调用同 JNI 到已存在 destination，要求 IOException 含 destination-exists，随后读取 source=`second-bytes` / destination=`first-bytes`。三项原生布尔均为 true 后 JS 才继续验证 NativeFiles staging→installed 移动与读回，全部成功才显示 PASS。没有用符号存在替代调用，也没有仅靠桥接层“目标存在”前置检查冒充 syscall NO_REPLACE。

UI XML/截图实际显示 `JNI DIRECT PASS: move, NO_REPLACE, both bytes preserved; bridge move readback cleaned`。已归档 `artifacts/p1-batch11-generator-jni-{ui.xml,ui.png,activity.txt,probe-source.tsx,probe-native.kt,runtime.json}`。runtime.json 明确证据是原生布尔门控 UI，非单独持久化原生响应。普通包名 JNI 已真运行；带下划线包名当前仅有生成回归 + NDK 编译/符号证据，未混称其设备运行。

采证后仅 force-stop com.example.c36probe，保留安装与证据；执行正常 `am start -n com.boilerplate/.MainActivity` 恢复 Root 前台。没有清理/修改主包数据或服务。临时测试应用中的 probe 不进入生成器默认 Starter；本条不代表完整 C36 三端真机矩阵验收。
