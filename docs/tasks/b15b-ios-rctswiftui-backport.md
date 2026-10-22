# B15b：RN 0.84.0 两处 SwiftUI podspec guard 回移

本片保持 RN 0.84.0、现有原生源、provider/internal host 默认和全局 `-ObjC`。仅回移已追溯官方的两个 source_files guard：

- [RCTSwiftUI d21ffc9e / #56139](https://github.com/react/react-native/commit/d21ffc9e322060c354b78da84d590cfc337c1de8)：`podspec_sources("*.{h,m,swift}", "")`。
- [RCTSwiftUIWrapper 3fad7dc1 / #54841](https://github.com/react/react-native/commit/3fad7dc13dc6a7e4a2e9f5e877561526f990e90d)：只取 `podspec_sources("*.{h,m}", "*.{h}")` hunk，不移植该提交其他 header 重构。

`react-native-084-swiftui.patch.json` 保存两个确切原始/已应用 SHA-256、替换文本、官方提交和真实 CocoaPods JSON spec checksum。`patch-react-native-swiftui.mjs` 先核 RN 版本与两个普通文件全部字节，再改动；已应用精确字节幂等，未知版本/未知局部修改/链接拒绝，写入失败尝试恢复原字节。它不会改 linker flags、预构建 framework 或类名。

## 实际接入

根 `apps/mobile/package.json` 只新增与生成工程相同的 postinstall：`node ../../packages/tooling/create-project-prepare.mjs`。prepare 先应用本补丁，再执行已有 Reanimated 4.2.2/Worklets prefab 路径补丁。两个补丁均保留各自版本/输入拒绝边界。根已实际重复执行该命令两次，两个补丁均报告已应用。生成器白名单只新增 patch 应用器与 manifest 两个文件；真实生成新临时工程后逐字节检查四份 helper/patch 闭包，并精确清理自有临时工程。

`create-project-pods.mjs` 在真正 `pod install` 前调用同一补丁，并严格核对锁文件。既有三个受审 relocatable checksum 豁免保留；SwiftUI 只接受以下确切 old/new checksum，不允许缺失、重复或未知 checksum，也不允许改变版本、依赖、Podfile checksum 或其他项。source mode 生成的已知原 checksum 与 prebuilt mode 的新 checksum 分别受审，没有把整个 SPEC CHECKSUMS 区块忽略。

| pod | 原 JSON checksum | guard 后 prebuilt JSON checksum |
| --- | --- | --- |
| RCTSwiftUI | `96986e49a4fdc2c2103929dee2641e1b57edf33d` | `79526ed910962bd236c9c467c3c6cedebd42b730` |
| RCTSwiftUIWrapper | `55e482219b78c2c652123fea845a6b1716fa97e7` | `5b57495215d138eabef32a08eb70282221f1e3db` |

初始锁文件先完成 normalize 校验，再执行任何依赖补丁或 pod 进程；未知/重复 checksum 真实子进程负例确认 pod 零调用、两份 podspec 和原 lock bytes 不变。正常安装之后才发现版本/checksum 漂移时只恢复 lock，**不回滚已改动 Pods**；失败工作目录需重新初始化，不能把锁恢复称为整个安装事务回滚。

根已实际执行 CocoaPods install，84 dependencies / 86 pods 成功，Podfile.lock 的实际差异恰为这两行。CocoaPods 同时重排原 pbxproj；用 plutil 完整解析字典证明前后语义相同，保留前后/diff 后恢复 Root 原始作者字节，没有把纯序列化差异作为新工程改动。Podfile、pbxproj、Yarn/Gem 锁及依赖版本保持原 bytes。

这不为裸 `pod install` 自动增加 preflight。实际入口如下：

| 入口 | 本片补丁覆盖 | prebuilt 缓存配置边界 |
| --- | --- | --- |
| 根/生成工程 yarn postinstall | 调用 prepare，应用两 guard | 尚不初始化 Pods 中的配置 marker |
| `node packages/tooling/create-project-pods.mjs` | 有明确 preflight + 锁差异审计 | 真正 pod install 仍调用上游清理器 |
| 根/生成工程 `pod-install` script | 原 `npx pod-install`，依赖此前已成功 postinstall | 裸 pod/CLI 不自动改为本 helper |
| CI `install` | yarn frozen 会先 postinstall，再 `bundle exec pod install --deployment` | deployment 仍是实际裸 CocoaPods 入口，未被 helper 取代 |

## 实际验收边界

Node 16 项：生成器原 10 项及新增 1 项初始锁文件拒绝（扩展 postinstall 声明的真实子进程、原 Reanimated 幂等/未知版本、严格 checksum/恢复与 patch 复制闭包）+ 新 patch 5 项（精确双 hunk/幂等、第二输入未知时零改动、RN 版本拒绝、链接拒绝、第二次写失败后的真实恢复），全部 0 skip。CocoaPods 对实际已应用 podspec 的 source/prebuilt 四种评估证实 source 仍保留实现，prebuilt 无本地 SwiftUI 实现、Wrapper 保留 header，依赖/public_header 声明不变；这不是完整 source-build 验收。

真实全新 DerivedData Debug/Release、实际 Mach-O 定义检查和隔离模拟器结果保存在 `artifacts/p1-batch15b-ios-rctswiftui-fix-r1`，以最终 source/evidence manifest 为准。Debug 必须标明下面的缓存归一化前置，不能声称默认 clean Debug 已解决。每个成功 App 扫描全部 Mach-O images（含 Debug dylib），按 arm64/x86_64 分别只数 defined CLASS/Swift metadata；三类应仅由 React.framework 各定义一次。

本片保留已验证的 Recovery 展示修复及所有 Root 当前 App 源，默认实验 flag 没有改动。模拟器仅指定 `18BF4C0C-024C-4C0E-95F6-FF05D5BF0285`，本地 LOCALTEST 签名只用于自有测试 Bundle，不是 iphoneos 正式发行、证书/profile 或真机验收。告警消失和默认页面成功不能代替 SwiftUI filter 功能分支；该分支本片仍未运行。

## 独立发现：prebuilt 配置 marker 清理缺陷（本片不永久修复）

首轮 fresh Debug 在链接 DebugStringConvertible/RTTI 等符号时失败，原始 log/exit 保留。实际安装 React 的 SHA 精确匹配官方缓存 **release** tar 内 executable，marker 却缺失；上游 replace-rncore-version.js 及 replace_dependencies_version.js 对“无 marker + Debug”假定已为 Debug 并直接跳过。podspec `preserve_paths='**/*.*'` 的安装清理路径可保留 framework 却删除隐藏 `.last_build_configuration`；首次安装之前的 marker 未捕获，不能认定本次安装造成最初丢失。实际 CocoaPods 1.17 PodDirCleaner、实际安装 spec、私有 synthetic root/generated FS 的 4 项验证重复此行为；它不是完整生成工程二次安装证明。

本次仅通过未修改的上游脚本 Release→Debug 真实提取两个官方 tar 并建立真实 marker，随后在另一份全新 DD 构建 Debug；没有手写 marker、关闭 debug checks 或改全局链接。tar、实际 framework bytes、marker 与成功包 image SHA 分别归档。首次失败不能删掉，手工前置后成功也不能冒充默认 Debug 就绪。

下一独立持久修复应覆盖上表所有入口：优先审定两个上游 replace 脚本的 missing-marker 分支，在不知道配置时真实提取所需版本/config 的锁定 tar，检查 tar 子进程成功及真实产物后才记录 marker。它们是根、生成工程和 CI Xcode phase 的共同执行点，单改 pods helper 会漏裸 pod/deployment 路径。应单独 pin RN0.84.0 两脚本原 SHA、明确 source/prebuilt 分支、同步生成器闭包，并做真实失败/两配置/重复安装/fresh Debug+Release 验收。

若另选两个 prebuilt podspec 显式 preserve marker，也须独立 exact version/hash + checksum 审核和实际 PodDirCleaner/fresh 构建；仅保留 marker 不能修复已有“marker 缺失但 release bytes”的缓存，需要真实配置初始化，不能猜测并补写 marker。本片没有实施这些额外生产补丁。

## 本次最终实际结果

- Debug 首轮因上文缓存配置缺陷失败，证据完整保留；官方脚本实际归一化后，另一份全新 DD 的双架构 Debug 成功。6 个 Mach-O（含 debug/__preview dylib）在 arm64/x86_64 下三类均仅 React.framework 定义一次。
- 全新 DD 的 LOCALTEST 本地签名双架构 Release 成功；4 个 Mach-O 中三类也仅 React.framework 定义一次。现有冻结签名读取器实际 strict/deep 校验、双架构 simulator embedded DER/XML 校验通过，candidate 字段缺省、InternalHost=NO。
- 指定模拟器首次及两次冷启动的原始 stderr 无重复类警告；安装后 App executable/Info/三个 embedded framework 与最终构建 SHA 一致。默认页面实际显示 Foundation Module Lab 与 host-site-unconfigured 阻断状态；public boot 元数据 hostPending=false、hostFailures=0，冷启动 bootId 更换/revision 增长。观察器不读 HMAC key，也不把直接读 public payload 称为独立 HMAC 验证。
- 已查看实际截图 first-launch/cold-one/cold-two，保留本片开始前已修复的 Recovery 展示；没有运行 SwiftUI filter 分支，也未配置/发布业务模块。专用模拟器已 terminate/shutdown，既有应用/数据未删除。
- 完整 Release 后再次实际运行根 pods helper，该 no-op 安装没有重装任何 pod；React-Core-prebuilt/RNDeps 的 Release bytes 和两个 marker 均保留，**未复现 marker 删除**。这与显式调用 PodDirCleaner 的私有 FS probe 条件不同。初次安装只重装两个 SwiftUI pod，无法证明最初 marker 的丢失时间/原因；首次安装后缺 marker+Release bytes 导致 Debug 跳过提取的链路已有实际证据。生成工程第二次完整 CocoaPods 安装及 CI deployment 重复安装未另行实测，只有共享清理路径/入口审计，不能冒充全入口 runtime 验收。最终真实 Pods 保持有效 Release bytes/marker，没有为制造复现强制重装或手写 marker。

这些结果只接受 SwiftUI 重复类修复的本地 Simulator 窄 scope；默认 clean Debug 缓存安全初始化、SwiftUI filter 功能分支、iphoneos 正式签名与设备均保留未验收。
