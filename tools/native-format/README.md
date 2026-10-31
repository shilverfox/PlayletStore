# 原生源码格式化

`python3 tools/native-format/format.py --check` 检查已登记的生产长行文件，以及新增的超过 400 字符生产原生文件。`--write` 应用相同格式。也可显式传入包内生产源码路径。`--report <新JSON路径>` 保存逐文件哈希和语言结构证明。test-tools、生成源码和历史执行快照均排除；明确登记的测试原生源码范围是 `tests/consumers/native-consumer/session-runtime-fixture/`（本轮仅新增格式化 `SessionRuntimeHost.mm`）。工具不安装依赖、不构建 App、不操作设备。

## 工具安装

Kotlin 使用 Maven Central 的官方 `com.facebook:ktfmt:0.64`，JDK 17。首次安装：

```sh
mkdir -p "$HOME/.cache/foundation-native-format"
curl -fsSL https://repo.maven.apache.org/maven2/com/facebook/ktfmt/0.64/ktfmt-0.64-with-dependencies.jar \
  -o "$HOME/.cache/foundation-native-format/ktfmt-0.64.jar"
shasum -a 256 "$HOME/.cache/foundation-native-format/ktfmt-0.64.jar"
```

工具启动时强制验证 SHA256 为 `5b3d5286fd2defcc7dc8e28c21ddf156cc6b2d8682bdcd929ce4333e7a6201f2`。它与同目录官方 `.sha256` 一致。可用 `KTFMT_JAR` / `JAVA_HOME` 指定位置。Java 适配器只在临时目录编译，结束删除；保留默认共享工具缓存。

ObjC/C/C++ 使用 Xcode 自带 clang-format 21.0.0，默认工具目录 `/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin`，可用 `NATIVE_FORMAT_XCODE_BIN` 指定。

ETS 使用当前根依赖 Prettier 3.8.1 的 TypeScript parser，再由 DevEco Studio 的真实 ArkTS parser（TypeScript 4.9.5-h1）验证。后者默认位于 `/Applications/DevEco-Studio.app/Contents/plugins/openharmony/ace-server/node_modules/typescript/lib/typescript.js`，可用 `ARKTS_TYPESCRIPT` 指定。纯 JS SDK runner 不具备这些原生工具时应在独立原生工具链任务运行该命令，不能假称普通 Prettier 已检查 Kotlin/ObjC。

## 写入前的保证

- Kotlin：实际 Kotlin PSI 树一致，忽略空白、注释和语句分隔符；完整原 import block 保留，不执行 import 清理，关闭 trailing comma 管理。
- ObjC/C/C++：实际 clang raw-token 的 token kind 与 spelling 一致；只排除空白和注释，关闭 include 排序、字符串拆写。存在 `#define`、`__LINE__` 或 `__FILE__` 的文件拒绝自动处理，须另证。
- ETS：实际 ArkTS AST 一致，仅忽略无语义的括号节点；parser 必须无诊断。字符串按 parser 的值比较，未以删除所有空白来冒充 token 验证。
- 三类均要求格式化幂等，失败不写该文件。格式变化仍改变发布文件字节；版本、API 快照和新交付归属由发布流程另行处理，旧归档不改写为新源码的构建证明。

文件清单在 `files.json`。不可断开的单个字符串可以超过宽度限制，逐文件报告保留实际最大行长度，不通过拆改字符串来凑数字。

## 旧 preservation 测试的单次格式迁移

`preservation.mjs` 和 `fixtures/preservation-format-pairs.json` 仅服务旧源码保留测试，不进入发布包。26 项仅覆盖确实需要的 Boot/Session/Permissions/Lifecycle/Connectivity 文件，保存原文/原 SHA、格式后 SHA 与本轮实际 Kotlin PSI/Clang 证明。当前整文件 SHA 必须精确等于已证明格式后字节（或原字节），才返回原文并继续执行原来的 extraction adaptations。它不是通用语义比较器，不删除任意空白；未知变更直接失败，已有 AAD/门禁 mutant 与新增标识符、未登记空白 mutant 均保留拒绝。

后续若改变格式规则，必须重新跑实际语言证明，新增明确的格式迁移记录；不能直接改 afterSHA 让测试变绿。既有 extraction 原始 capture 和历史运行 source snapshots 始终不改。测试 fixture 的格式化也不能追溯为此前设备执行的是新源码。

## 新增能力之后的保留边界

`beforeNativeFormatting()` 仍只接受上述26份历史 before/after 的准确 SHA，不接受后来新增行为的整份源码。`preservation.test.mjs` 现在通过固定的真实 formatter 从原 capture 重建历史 after 并核对原 SHA；不会把 current SHA 写进历史 fixture。后续源码不在旧 allowlist 时必须明确拒绝，不能借此反推“全部旧 body 未变”。

Boot 的保留测试改为显式声明列表：Android 的旧 crypto/storage/boot recovery 方法及11个原桥方法；iOS 的旧 crypto/storage/recovery UI 方法及9个原桥方法。iOS 两个 begin-release 方法、两端 validator/failure transition 已因 failure journal 新能力发生变化，改走 `release-failure-journal.test.mjs` 的实际原生方法和显式 authenticated-state/clock/lock ports，验证默认关闭兼容、启用后的 prepare/read/ACK/重入和未 ACK 拒绝。新的 lazy execution gate 继续由 `release-execution-gate.test.mjs` 实际方法验证；Source2 的新来源认证由 Session 的专项与持久化测试验证。它们均不冒充设备密钥或 OS 持久化验收。

范围比较仍读取原始 fixture 并核验原 SHA：Kotlin 使用同一固定 ktfmt 的真实 PSI 获取具名声明，比较声明的语言树；ObjC 使用 Xcode Clang raw-token 获取完整具名函数/方法，比较非空白和非注释 token 的种类及原拼写。常量、密钥 alias、AAD、控制流和字符串内部空格均进入比较；未列出的新增/改动方法不宣称已保留。范围列表不得仅因失败自动删项，必须解释行为改动并有对应运行测试。工具不修改生产源码。

新平台端口用例显式执行：

```sh
JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home \
FOUNDATION_NATIVE_BOOT_PORTS=1 tools/with-node24.sh node --test packages/foundation-native-boot/tests/*.test.mjs tools/native-format/preservation.test.mjs
```

需要已安装 JDK17、固定 ktfmt、Xcode 工具，以及 Gradle 共享缓存中的 Kotlin compiler/org.json；不会自动下载工具或复制构建缓存。
