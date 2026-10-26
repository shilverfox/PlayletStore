# NativeAppStore 外部消费者构建

```sh
python3 tools/runtime-acceptance/app-store-installed-consumer.py \
  --packages-ledger /absolute/packages-candidate-r1.json \
  --out /absolute/new-external-consumer-evidence \
  --retain-workspace
```

工具核验 23 档冻结清单、每个归档的 regular-file／bytes／SHA512，再从归档实际安装 `@foundation/native-consumer@0.1.0-next.4`，生成独立应用 `org.example.appstoreconsumer` / `AppStoreConsumer`。消费者只安装本次需要的 Connectivity、NativeLifecycle 和 NativeAppStore 原生包；它没有通过源码相对路径或 workspace symlink 获取实现。测试 JS 只有直接 `NativeModules.FoundationAppStore.openAppStore` 的按钮、Promise receipt/error 映射，不使用尚未公开的 Upgrade／Config 源码。

Android／iOS 使用标准 autolink。先构建默认空目录，再在相同应用标识下通过可信原生初始化注入 `example.invalid` 测试目录。Android 主宿主只增加配置调用，仍由零参 autolink 注册一次；iOS fixture 只增加公开配置头的 bridging 设置与启动配置，不改变生成器的 RN factory 签名或 Scene 生命周期。实际 Android Debug APK 需 Metro；iOS unsigned Simulator `.app` 已内嵌测试 JS。空默认的合法请求预期分别为 Android `E_UNAVAILABLE`、iOS/Harmony `E_UNSUPPORTED`，构建本身不证明 OS 返回。

Harmony 使用独立 RN0.84.1/RNOH0.84.4 工具链：实体 npm 源先构建 HAR，CLI4 的标准 `--lifecycle-har` 负责原始 Lifecycle 接线。CLI4 **没有** AppStore 选项，测试宿主另外添加最小 ETS factory／C++ delegate 注册、HAR 依赖和 include；可信目录以显式 class 实现公开接口，避免跨 HAR 对象字面量推断。编译消费者前隔离生产者和消费者的全部三个 npm Harmony 源目录，再正常 OHPM 安装二进制 HAR。实际编译配置须只有一个 canonical NativeLifecycle，指向二进制安装目录。SDK12 配置标签不是 API12 运行证明。

本批历史按原文保留：首轮四个移动产物成功，默认 HAP 也已构建，但后置收集器寻找 `projectConfig.json`，而实际文件是 `.hvigor/cache/project-config.json`，整轮记录 FAILED。H-only 第二轮又因错误要求 release `.so` 的静态符号而 FAILED；release 静态符号表已被 strip。第三轮只续跑 H 默认与 fixture，使用 `llvm-nm -D` 的实际动态 RTTI，加上 Ninja `PackageProvider.cpp.o` 对已安装公开头的真实编译依赖，两 ABI 完成验证。默认/fixture HAP 的 JS bundle 和桥 `.so` 相同，而原生 ABC 只有 fixture 包含测试配置类与 URI。

这个受控 H-only 续验命令只适用于上述首轮已成功建立、仍保留的 owned 工作区；它严格绑定原报告、候选 SHA、owning marker、同一 appId、已安装包字节、二进制 OHPM 解析及 source quarantine：

```sh
python3 tools/runtime-acceptance/app-store-harmony-followup.py \
  --r1-report /absolute/installed-r1/verification.json \
  --out /absolute/new-harmony-followup-evidence
```

路径／动态符号收集逻辑已修入工具，但本批验收是明确分层组合，不能称修正后从起点重跑了一次全三端绿。见 [组合报告](../../artifacts/foundation-v2/native-app-store/external-consumers/verification-combined-r1.json)。未验证第二应用身份、真实市场跳转、fixture 外部 UI、原生版本升级或真机；测试 URI 也不是批准的生产目录。

默认结束删除 owned 临时工程；显式 `--retain-workspace` 仅用于协调运行或审查，须在使用者释放后按生成的 `owned.json` 及精确临时目录核验再清理。外部 iOS DerivedData 会删除，主工程固定 DerivedData、共享 Gradle/SDK 缓存和所有设备数据不变。日志和产品留证据目录，node_modules、Pods、OHPM/CMake 工程树不能作为归档证据保留。
