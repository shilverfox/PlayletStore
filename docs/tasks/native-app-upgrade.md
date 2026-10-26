# B12 / C30 原生发行渠道打开 provider

2026-10-14：新增Android FoundationAppStorePackage/Policy/Targets、iOS FoundationAppStore.h/.mm/Policy/Targets、Harmony独立FoundationAppStore.ets/Targets。新增 [可信目标生成器](../../packages/tooling/compile-app-store-targets.mjs) 与 [独立闭包测试](../../packages/tooling/compile-app-store-targets.test.mjs)。没有修改App/RootHost/PBX/MainApplication/Harmony registry、现有provider、C29/upgrade SDK/service或当前fixture。所有默认编译目标为空，合法请求返回E_UNSUPPORTED；没有猜测用户商店ID或将其他应用商店页配置成当前应用。

## 冻结 bridge

模块名`FoundationAppStore`，方法`openAppStore`接受精确8字段，无额外键：

```ts
{protocolVersion:1,appId,binaryAppId,environment,platform,channel,targetId,uri}
// actual OS accepts:
{schemaVersion:1,opened:true,platform,channel,targetId}
```

protocol必须数值1（boolean不接受）；其余非空string≤256，无控制字符。8字段与编译目标完全匹配，app/env/channel/platform/binaryAppId与编译scope一致且binaryAppId等于自身真实package/bundle。Native不从JS/服务学习新allowlist，不读取远端表、缓存或用户URL。每个OS打开操作只使用匹配后的编译URI，原请求不能替换其任何字段；列表重复id/错误分发类别/非HTTPS/credentials/hash均拒绝。internal不接受query，Android public必须当前binary自己的Play HTTPS listing，iOS public只接受编译提供的官方listing格式，其storeID与bundle关联由可信发行者提供。

稳定拒绝：E_INVALID_ARGUMENT/E_TARGET_REJECTED/E_UNSUPPORTED/E_BACKGROUND/E_BUSY/E_UNAVAILABLE/E_DISPOSED。错误仅固定消息，不包含原请求/URI/credential或系统provider错误。默认空表unsupported不会自动退化到通用外链。

Android在UI线程检查React instance有效、LifecycleState.RESUMED、当前Activity属于本包且未finishing/destroyed；真实Activity.startActivity(ACTION_VIEW+BROWSABLE)无异常才receipt。public明确指定com.android.vending，缺Play抛异常即E_UNAVAILABLE，不暗中换浏览器来冒认Play打开；internal用编译HTTPS页面的OS解析。不开NEW_TASK绕过前台Activity。

iOS主queue、UIApplicationStateActive才调用UIApplication openURL options completion；completion=false明确E_UNAVAILABLE，true才receipt。外部打开正常使host退到后台，不能因这个合法结果把receipt改假失败。provider失效后的late callback仅E_DISPOSED，不复活旧JSowner；native busy保留到真实OS completion。Android/iOS没有安装成功回执、网络页面加载回执或宿主版本改变回执，`opened`只表示OS接受派发，升级准入仍由客户端对新真实AppInfo重新判断。

Harmony仅内部HTTPS，UITurboModule/HostLifecycle实际前台ability与自身bundle检查，UIAbilityContext.openLink({appLinkingOnly:false})实际Promise完成才receipt，destroy后late不复活。缺handler/权限/OS错误统一E_UNAVAILABLE，默认空表unsupported。没有编辑Factory/C++注册，也没有Harmony设备或链接证据。

API依据2026-10-14核验：[Android package visibility官方](https://developer.android.com/training/package-visibility/use-cases)说明可直接startActivity并捕获ActivityNotFoundException，不需先queryIntentActivities或新增queries；[Google Play官方](https://developer.android.com/distribute/marketing-tools/linking-to-google-play.html)明确HTTPS listing与指定Play包；[Apple UIApplication.open官方](<https://developer.apple.com/documentation/uikit/uiapplication/open(_:options:completionhandler:)>)的completion false代表不能处理。Harmony本地锁定DevEco SDK官方`application/UIAbilityContext.d.ts`确认openLink Promise<void>、API12+及前台/不可见/无匹配错误，在线[官方API页面](https://developer.huawei.com/consumer/en/doc/harmonyos-references-V14/js-apis-inner-application-uiabilitycontext-V14)正文动态不可读，不将其冒称已完整在线核验或设备成功。公开AppGallery仍unsupported。

## 可信源码生成

输入只为编译可信纯catalog（与共享upgrade catalog同schema），带精确构建scope。不是runtime API，不能把远端下载catalog传入此工具。每个平台选取同app/env/channel/platform/binaryAppId的目标；不匹配明确失败，不默默生成空表。compileTargets返回不可伪造的当前进程编译对象，renderTargets拒绝伪造/跨平台对象。字符串经目标语言转义（特别是Kotlin `$`），输出原子替换、拒symlink路径。stdout只有目标数量、源SHA与catalogSHA，不输出URI/secret。生产URI和商店ID由配置者提供。

```sh
# /secure/trusted-upgrade-catalog.json 仅targets/reasons；不要传service配置/secret
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node packages/tooling/compile-app-store-targets.mjs --platform android --catalog /secure/trusted-upgrade-catalog.json --app-id playletstore --binary-app-id com.boilerplate --environment development --channel internal --output apps/mobile/android/app/src/internal/java/com/boilerplate/FoundationAppStoreTargets.kt
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node packages/tooling/compile-app-store-targets.mjs --platform ios --catalog /secure/trusted-upgrade-catalog.json --app-id playletstore --binary-app-id org.reactjs.native.example.Boilerplate --environment development --channel internal --output apps/mobile/ios/Boilerplate/FoundationAppStoreTargets.h
# Harmony同参数，实际binaryAppId由配置者指定，输出FoundationAppStoreTargets.ets
```

当前Android Kotlin namespace为本工程com.boilerplate；项目重命名时应同步生成器模板/原生package，不能把binaryAppId当作任意新源码namespace。本期工具针对这个宿主，不声称独立任意项目包名适配已完成。

显式清空（没有隐式默认渠道）后仍需重新构建/计算runtime身份；清空源码不能改已安装包内的旧常量：

```sh
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node packages/tooling/compile-app-store-targets.mjs --clear --platform android --output apps/mobile/android/app/src/internal/java/com/boilerplate/FoundationAppStoreTargets.kt
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node packages/tooling/compile-app-store-targets.mjs --clear --platform ios --output apps/mobile/ios/Boilerplate/FoundationAppStoreTargets.h
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node packages/tooling/compile-app-store-targets.mjs --clear --platform harmony --output apps/harmony/harmony/entry/src/main/ets/foundation/FoundationAppStoreTargets.ets
```

现有A/I runtime-baseline sourceInventory自动包含.kt及.h/.mm；实际当前表源码SHA已被 [native-inputs](../../artifacts/p1-batch12-app-store-native-inputs.json) 逐项核对。测试还用独立runtime目录调用**实际describeRuntime**，生成/改变目标→nativeDependencies及runtimeId变化，未改runtime工具或真正fixture。Harmony注册/编译及其新native输入身份更新由Root/Harmony owner续接，未用旧HAP指纹冒认这次provider。

## 实际验证层级与剩余门禁

| 层级                | 结果                                                                                                                                                                                                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node生成闭包        | 默认7/7通过；scope/URI/额外字段/伪造compiled对象拒绝、$转义、symlink/坏输入不覆盖原源码、真实CLI及A/I实际fingerprint闭包                                                                                                                                                  |
| 原生guard主机可执行 | opt-in Kotlin实际Policy+生成常量编译后JVM运行、Objective-C实际Policy+生成常量Foundation编译后macOS运行，均通过；包含完整错误tuple/自身app/类型/控制字符/空表/重复表和与恶意编译值匹配的坏URI，无OS外链派发                                                                |
| Android本工程编译   | Root有效JDK17+Gradle命令compileReleaseKotlin BUILD SUCCESSFUL；[日志](../../artifacts/p1-batch12-app-store-android-compile.log)，实际FoundationAppStore classes已产生。没有安装/启动App                                                                                   |
| iOS实际SDK对象      | 复用本工程实际Xcode clang参数编译FoundationAppStore.mm成功，生成[对象](../../artifacts/p1-batch12-app-store-ios.o)/[命令](../../artifacts/p1-batch12-app-store-ios-command.json)/[日志](../../artifacts/p1-batch12-app-store-ios-compile.log)；不是PBX已链接或App发行构建 |
| Harmony             | 独立ETS源码与本地SDK合同，未Factory/C++注册或实际编译/设备执行，保留门禁                                                                                                                                                                                                  |
| 设备打开/页面/安装  | 本批没有；Root后续注册、编译可信内部目标、完整原生构建与A/I实际打开/拒绝/后台/取消/迟到验收；opened不等于已安装。生产具体渠道未配置                                                                                                                                       |

```sh
# 默认纯host，无compiler要求
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node --test packages/tooling/compile-app-store-targets.test.mjs
# 当前Mac已有缓存Kotlin2.1.20/JDK与Xcode：9/9无skip
FOUNDATION_APP_STORE_NATIVE_TESTS=1 /Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node --test packages/tooling/compile-app-store-targets.test.mjs
```

[opt-in原生闭包日志](../../artifacts/p1-batch12-app-store-native-tests.log) 9/9；不用主机guard测试替代Activity/UIApplication/Ability的真实设备行为。B12共享原有27项与这些9项分开，不改统一verifier/全局完成计数。iOS官方URI可打开、Android商店安装、H能力/公开渠道、账户环境切换实际Host生命周期、二进制升级后的AppInfo检查仍由Root实际验收；不标C30全量已完成。
