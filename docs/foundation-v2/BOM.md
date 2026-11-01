# 版本 BOM

[foundation.bom.json](../../foundation.bom.json) 是当前 42 包候选的精确交付清单，由 [catalog](../../foundation.packages.json) 与实际 manifest 生成。R12 五包闭包为 NativeNetwork `.next.5`、Session `.next.10`、NativeDebug `.next.10`、ReleaseRuntime `.next.8` 与 NativeConsumer `.next.23`，37 份 R11 归档原字节复用。原始 requestV3 回复和 cancel ACK 保留至真实结算；metadata 请求对齐已有 Core 15 秒预算，不增加外层预算、不跳过 native Current／健康校验，ACK 仍不代表 worker／FD 物理排空。iOS 最小 19 包中有两包变化，不能整体沿用旧构建／运行资格；实际新图恢复和模块健康待验。

## 内容与使用边界

- 每个 npm 包的精确坐标、直接 runtime／optional／dev 依赖、peer 声明与 optional 属性；内部 peer 同时给出精确配对坐标。
- Android Gradle 的实际项目／Maven 依赖、iOS Pod 名称与声明约束、Harmony OHPM／静态 HAR 独立坐标及依赖。Gradle 本地项目和未写版本的 Pod 会标明版本来自 BOM 本地配对，不伪称上游声明已有精确 pin。
- HTTP 自带 curl／Mbed TLS／CA 的来源、许可与文件 SHA；不下载依赖。
- Android／iOS 的 RN `0.84.0`、Harmony 的 RN `0.84.1`／RNOH `0.84.4`，React 均为 `19.2.3`。三端依赖树分别记录；Harmony 不混入 Re.Pack。

Connectivity 的 npm `.2` 与 Harmony HAR `.1` 是两个真实坐标，不能强行统一。Harmony 没有独立 Storage HAR。`@foundation/native-debug` 当前同时交付 JS adapter、Android／iOS 扫码与宿主配置源；两类公开入口分别校验。NativeFiles／NativeSecurity 的 npm 与 HAR 版本也独立记录。

BOM 列出当前声明和已审组合，**不证明**所有 peer 允许组合、全部系统／ABI、真机、认证、OTA 或生产运行兼容。实际验收范围见[测试报告](testing-report.md)与[支持矩阵](support-and-patches.md)。这不是完整第三方传递依赖的 SPDX／CycloneDX SBOM，也不替代 npm／Pod／OHPM lock、签名或实际二进制哈希。

## 更新与门禁

在 checkout 根目录使用 Node 24 和已锁定依赖：

```sh
node tools/delivery/bom.mjs --check
node --test tools/delivery/bom.test.mjs
```

修改包或原生依赖、peer 配对、平台组合后，先审查兼容影响与版本策略，再生成并评审差异：

```sh
node tools/delivery/bom.mjs --write
git diff -- foundation.bom.json
```

`--check` 重新读取全部输入，拒绝遗漏包、错误内部版本、peer 配对、原生依赖或平台组合漂移。`--write` 也会拒绝错配版本及未审核的 RN／RNOH 组合；它不会修改 catalog 或能力实现。遇到新的 Gradle／Ruby 声明形态时显式失败，维护者需扩充静态解析规则，不能通过执行构建脚本来读取它们。

CI 在公开契约检查阶段执行 `--check`；回归文件由现有 `tools/delivery/*.test.mjs` 清单自动纳入。只提交更新后的 BOM 不能替代相应原生重建、数据迁移或系统运行验收。BOM 没有要求每个 App 安装所有 42 包，业务仍按所用能力和生成器 profile 选择依赖闭包。
