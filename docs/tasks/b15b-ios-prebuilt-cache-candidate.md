# B15b：RN 0.84.0 prebuilt missing-marker 独立候选

本片仅位于 `/private/tmp/foundation-b15b-prebuilt-cache-r3-t0hv8axy/project`，未合入 Root，也未修改 Root 源/node_modules/Pods/设备。候选 r3 继承 r2 只读同步的 Root 验收冻结的 Host A 20 路径，再逐 hunk 重放本片变更；保留 Host JSON/reader/policy/hash/白名单与 SwiftUI r1，不用旧候选覆盖这些输入。未构建主 App，未打开 18BF 或任何设备。

## 修复合同

仓库维护 `react-native-084-prebuilt-cache.patch.json` 与 `patch-react-native-prebuilt-cache.mjs`。只接受 installed RN 0.84.0、两个原始或精确已应用脚本 SHA，先检查两文件全部 bytes，再修改；未知版本、任一未知脚本或链接拒绝。原/新 SHA、逐 hunk 和四份 tar 身份都在 manifest；真实候选 unified diff 位于同级 evidence。

修改官方 replace-rncore-version.js、replace_dependencies_version.js 的执行逻辑：

1. 不再把 missing-marker + Debug 猜作已有 Debug；必须实际提取请求配置。
2. 同配置 marker 仅在该配置全部必要 XCFramework Info、slice executable 和 framework Info 的 size/SHA 均匹配时复用。React Core 每配置 7 个文件，RNDeps 每配置 17 个文件；旧 Release bytes 配 Debug 标记以及 stale Info 都不能复用。已知正确缓存可在无需再次读取 tar 时幂等复用，marker 不重写。
3. 实际提取前检查请求 RN=0.84.0、Debug/Release、cwd/Pods 根、普通且无链接的归档路径、tar size/SHA。missing/wrong/改名冒充其他配置的 tar 在清理旧缓存前拒绝。
4. tar 输入通过后、破坏旧目录前失效旧 marker；真正 spawn tar 检查 error/status。RNDeps 保留原有 third-party→上级结构整理。子进程成功且全部必要输出身份吻合之后，才由原脚本 update 函数写真实配置 marker。
5. 保持现有非事务目录替换：提取开始后失败可能损坏旧缓存，marker 必须无效，需要下次从受审 tar 重新提取。不是 rollback/并发缓存管理器；未新增跨配置并发安全。本片检查的是必要 image/Info 身份，并非复用时对整个 header/resource 树做内容审计。

四份 tar 的公开来源是 RN 官方脚本配置的 Maven 稳定版本 URL：`https://repo1.maven.org/maven2/com/facebook/react/react-native-artifacts/0.84.0/react-native-artifacts-0.84.0-{reactnative-core|reactnative-dependencies}-{debug|release}.tar.gz`。本次实际取得方式是**只读复制已有 Root CocoaPods Maven 缓存**；初始路径、size、SHA 在 evidence/initial-copy.json，逐 URL/每个 image/Info SHA 在 evidence/reviewed-identities.json。它们是已审内容 pin，不是 publisher 签名，也没有声称本轮独立网络重下载/远端发布者认证。其他 tar、Nightly/版本变更须重新审定，默认拒绝。

## 根、生成工程、CI 的共同入口

候选只追加两文件的生成器白名单，不替换旧 SwiftUI patch 或 Host allowlist。prepare 同时调用原 SwiftUI patch、新 cache patch、已有 Reanimated 路径 patch；pods helper 在初始 lock 校验之后、真正 pod install 之前调用相同 cache patch。根 package 的现有 postinstall 命令不变。

| 路径 | 安装补丁与运行点 |
| --- | --- |
| root / generated yarn postinstall | 同一 prepare 安装精确脚本补丁，原 SwiftUI / Reanimated 幂等继续保留 |
| pods helper | initial lock preflight → SwiftUI/cache patch → 真正 pod install；不改变 checksum 审核合同 |
| 裸 pod / npx pod-install | 不声称自动调用 helper；依赖已执行过 postinstall，Xcode phase 再调用同一已修脚本 |
| CI install | frozen yarn postinstall 先安装补丁，再既有 bundle exec pod install --deployment；后续 Xcode phase 仍调用同一脚本，不靠只修 helper 覆盖 CI |
| source-build / test-only custom tar | 本片不改 podspec 的 source/prebuilt 开关和 script-phase 声明；未另行实际构建该分支 |

实际生成了另一个私有工程，六份 helper/manifest 逐字节相同；在该工程私有 node_modules 中放入精确原始 RN 脚本 fixture，执行 package 声明的 postinstall 两次，cache changed2→0，SwiftUI 和 Reanimated 保持幂等。不是 yarn 依赖安装、Pods 安装或主 App 构建证据。

## 实际测试

Node 24 开启 artifact 用例：**37/37 pass、0 skip**，含原 SwiftUI/生成器合同 16、新 cache patch 3、两脚本各 9 项真实 tar/FS/子进程用例。实际执行文件在 evidence/tests.log：

- Debug/Release 无 marker，真实提取官方缓存 tar，并核对全部必要 image/Info 字节。
- 正确 marker 幂等（无 tar 也不改 marker），Debug↔Release 双向切换；synthetic 错误标记和 stale Info 必须重新提取。
- 缺失/错误/以 Release 冒充 Debug 的 tar，以及未知版本/config，均不清除仍有效的旧 Release 缓存。
- 通过测试私有 PATH 的真实 synthetic tar 子进程分别非零退出、无法 spawn、退出0但没有产物；真实脚本均失败、失效旧 marker、不输出成功。这些明确为工具故障 fixture，不能称为系统 tar 或 native build 通过。
- 实际 CocoaPods 1.17 PodDirCleaner + 实际 spec 在私有完整已提取缓存上清理，确实删除隐藏 marker；接着真实已修脚本直接请求 Debug，正确重新提取并只在身份通过后写 marker。此为明确调用清理器的证据，不冒充无变更 pod install 每次都删 marker。

默认入口为 **19 pass / 18 explicit artifact skips / 0 fail**，不需要提前有官方 tar/本机 CocoaPods。开启真实 artifact 验证：

```sh
FOUNDATION_PREBUILT_CACHE_ARTIFACTS=1 \
FOUNDATION_PREBUILT_TEST_TMP=/private/tmp/foundation-b15b-prebuilt-cache-un022t0o/evidence/fs-tests \
node --test packages/tooling/prebuilt-cache.test.mjs \
  packages/tooling/patch-react-native-swiftui.test.mjs \
  packages/tooling/create-project.test.mjs
```

artifact 开关只存在于测试文件；生产脚本没有 skip/test bypass。所有测试目录在 candidate 内按精确 owner 清理。主 App Debug/Release、真实 CI deployment、设备和运行时 feature 验收暂未执行，Host A rebase 已完成，等待 Root 合同评审后另行指定。

## Host A rebase r2 实际结果

Root 已合入并验收 Host A r2 后，本候选只读同步其冻结的 20 路径，逐项核 Root SHA；仅在本片拥有的生成器/测试上重放 cache helper 两项追加。其余 18 个 Host 输入保持 Root 原 bytes，原 SwiftUI helper/manifest 未修改；r2 integration diff 不再删除 host-module-declarations 白名单/测试。r1 的 13 个 authored bytes 已先保存到 evidence/revision-r1-source，不覆盖历史 freeze。

实际重跑为 **45/45 pass、0 skip**：cache/SwiftUI/生成器原 37 + Host declarations 8。默认不启 artifact 的对应入口为 27 pass / 18 skips。另一个实际新生成工程包含七份 helper/manifest（含 Host reader）、Host JSON/registry 保持原 bytes；用精确原始 RN 脚本 seed 运行声明的 postinstall 两次，cache changed2→0，SwiftUI/Reanimated 保持幂等。见 evidence/tests-r2.log、generated-postinstall-closure-r2.json、rebase-r2-inputs.json。

r2 未合入 Root。完整 App 构建、Root deps/Pods、模拟器、CI deployment 与运行验收仍未执行，须待 Root 本次合同 review 后再授权安排。现有两源 Android helper 不在本片修改范围。


## r3：默认 macOS 临时目录与系统别名修复

r2 保留于 `/private/tmp/foundation-b15b-prebuilt-cache-un022t0o`，其 source freeze、归档和测试日志均不覆盖。上文 37/45 项结果是历史截点；r2 的 artifact 测试使用显式 canonical TEST_TMP。Root 独立使用默认 `os.tmpdir()`（`/var/...`）时发现 lexical PodsRoot 与 canonical cwd（`/private/var/...`）不一致，真实输入被 `assertPlainPath` 误拒，18 项 artifact 均失败；这属于脚本缺口。Root 首次另有 SwiftUI 测试文件名笔误，原日志保留，不归因源码。

r3 仅在该候选的 manifest、cache 测试及本文新增改动，其他 10 个作者文件与 r2 相同。两个脚本在 `shouldReplace`/任何 marker 复用之前规范 Pods 根并检查保留路径：

- 仅 darwin 下对 `/tmp` 和 `/var` 的精确前缀处理，且实际 `lstat` 必须为 symlink、`readlink` 必须分别解析为 `/private/tmp` 与 `/private/var`、`realpath` 必须一致；不把任意等价 symlink 当成系统别名。
- 替换已核系统前缀后，规范路径必须等于自身 realpath 及真实 child cwd；含 `..`、用户 root 链接、内层路径链接或其他别名拒绝。归档由 canonical 根构造，继续逐层 `lstat` 检查 cache root、marker 和本次 tar 路径；已知正确 marker 也不得绕过这些边界。合法缓存复用仍不要求 tar 存在，需重新提取时才核 tar size/SHA。
- 保持原 tar 四份身份、全部必要 Info/image 内容身份、真实子进程失败处理和 marker 写入顺序；没有扩大允许 RN 版本、配置或源码范围。

真实 Node24 四文件入口为 **53/53 pass、0 skip、0 fail**（原 45 + 两脚本各四项别名/链接行为）。没有设置 `FOUNDATION_PREBUILT_TEST_TMP`，默认 `/var/...` 下原有 18 项真实 artifact 回归全部执行。新增用例分别实际验证 `/tmp`、`/var` 首次提取、PATH 无 tar 时正确 marker 不重写且可复用、再真实切至 Release；用户 root symlink 指向同 cwd 和内层 tar symlink 在已知正确 marker 下仍失败，旧有效缓存保持原 bytes。默认不启 artifact 是 **27 pass / 26 explicit skips / 0 fail**，不是 native 构建证据。

```sh
FOUNDATION_PREBUILT_CACHE_ARTIFACTS=1 \
node --test packages/tooling/prebuilt-cache.test.mjs \
  packages/tooling/patch-react-native-swiftui.test.mjs \
  packages/tooling/create-project.test.mjs \
  packages/tooling/host-module-declarations.test.mjs
```

新生成工程 `generated-closure-r3-final/project` 的七份 helper/manifest 及 Host JSON/registry 与候选逐字节一致；私有 dependency fixture 下实际执行声明 postinstall 两次，cache changed2→0，SwiftUI/Reanimated 继续幂等。首次证据脚本误把 generator destination 当返回的 project directory，产生 ENOENT 后已纠正为使用 `result.directory`；生成器本身无需修改，首次生成目录保留。每个测试 temp 的精确 owner 在结束后清理，包括默认 OS temp；未清理或修改 Root 路径。

r3 原/新脚本 SHA 见新 manifest；r2 SHA 是历史记录。完整作者清单和逐项 SHA 位于 `evidence/candidate-source-freeze-r3.json`，精确原始脚本→r3 与 r2→r3 diff、默认 temp 测试日志、生成闭包和 Host A 18 个非重叠输入核验随新归档交付。保留四 tar 公开 URL/实际 Root 缓存只读复制来源说明；不是 publisher 签名。Root 源、node_modules、Pods、服务和设备未修改，未构建主 App，合入及主 App/CI deployment 验收由 Root 后续单独安排。
