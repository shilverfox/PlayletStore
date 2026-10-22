# B15b：CI 宿主/codegen 与模块构建依赖顺序

本片只修正 `ci-foundation.mjs` 的 build 调度，不改模块 receipt 协议、平台 runtime 身份、签名、发布或设备门禁。旧文档 `self-hosted-ci.md` 阶段表中“一律先模块再宿主”的描述由本片的分平台顺序替代。

## 实际依赖与执行顺序

`build-modules.mjs` 在 CLI bundling 前调用 `captureModuleBuildInputs()`，其中 `describeRuntime()` 必须读取真实原生生成输入：Android 的 `android/app/build/generated/autolinking`（以及存在的依赖 codegen）或 iOS 的 `ios/build/generated/ios`。源码缺失不能用合成 fingerprint 补齐。模块选择器未传 `--platform` 时默认遍历 Android/iOS；所以 Android job 也会错误地读取 iOS 输入。

| build 阶段 | 必须依次执行的真实命令 |
| --- | --- |
| Android | 站点 `buildHost` → `node packages/tooling/build-modules.mjs --platform android` → `verifySigning` → `packageModules` |
| iOS | 站点 `buildHost` → `node packages/tooling/build-modules.mjs --platform ios` → `verifySigning` → `packageModules` |
| Harmony | `sh tooling/build-modules.sh`（cwd `apps/harmony`）→ 站点 `buildHost` → `verifySigning` → `packageModules` |

A/I 站点的真实宿主构建负责产生对应 native/codegen 输入，不允许用 `echo` 或预制成功 JSON 替代。Harmony 的 Metro bundle/图片先进入 rawfile，之后 HAP 编译将它们打包，因此不能全局交换顺序。现有多平台 `install` 的 macOS runner 前提不变；本片只消除某个 Android build 阶段隐式调用 iOS module build 的问题，未实现独立 Linux 安装流水线。

验签仍放在宿主及模块构建之后、模块签名封装之前。这样保留最终宿主的发行验签步骤；构建顺序不形成额外信任来源。模块和宿主的实际 runtime/build/文件摘要仍由现有协议核对，iOS 最终 IPA 仍进入只读捕获及实际签名检查。

## 失败和回执

- 仍先检查同 scope、同源码和同站点配置的 install/validate 回执，失败时不启动任何 build 命令。
- 任一步骤子进程失败立即停止；后续 verify/package 不运行，build 成功回执不写入。
- 构建末尾仍检查源码未变化，原生发行字段、模块绑定及逐文件实际字节；缺正式输入不能因调度修正而通过。
- 签名、iOS IPA 再核验、归档、独立设备证明、upload/promote 及 CAS 逻辑均未放宽。失败产生的日志仍不可覆盖，应使用新 run 目录重试。

## 验证与证据边界

`ci-foundation.test.mjs` 在现有临时 checkout fixture 上执行真实 Node/sh 子进程，记录顺序、cwd、精确 argv 与三项 CI 环境绑定。测试宿主只写 synthetic prerequisite sentinel；它不是 native/codegen 编译结果。测试涵盖三端分序、A/I 单平台、每一步的真实非零退出、失效前置回执以及 debug/simulator/unsigned/internal native 声明拒绝。Android/Harmony 的 synthetic 成功回执仅覆盖工具协议；iOS synthetic IPA 必须被真实读取器拒绝，不制造设备或生产签名通过。

本片验证命令（Node 24）：

```sh
node --test packages/tooling/ci-foundation.test.mjs \
  packages/tooling/foundation-verification-plan.test.mjs \
  packages/tooling/ci-source-fonts.test.mjs
```

没有执行全 unified、真实 A/I/H 构建、签名、安装、发布或现有服务操作。真实 clean native build 和发行验收仍由独立真实 runner/Root 执行，不能用本片子进程 fixture 替代。
