# 模块协议共享向量

这是可由不同实现消费的合同数据和生产实现回归入口，不是新加载器，也不是可发布业务包。当前不加入 SDK 发布目录。

在仓库根目录使用 Node 24：

```sh
node --test packages/foundation-protocol-vectors/parity.test.mjs
```

`fixtures/cases.json` 保存预期结果；`fixtures/artifacts.json` 保存六个合法的磁盘产物合同样例（各平台两个修复版本）、完整文件内容、真实 ECDSA P-256 签名及仅用于测试的公钥。样例通过现有 `createArtifactManifest` 生成，其入口是合法的微型 JS 文件，不是 Metro/Re.Pack 编译产物，不能作为 RN 执行证据。没有保留私钥。无需服务、网络外网、SDK 或设备，测试期间只启动 loopback HTTP，临时目录和服务在退出时释放。

生产适配点：

- Node 工具端：`nodeManifestValidator`，最终调用已有 `validateArtifactManifest` / `assertHostCompatibility`。
- 三端 RN 共用逻辑：`createPortableManifestValidator`，摘要由 Node crypto 提供以测试 JS 协议逻辑；三端原生摘要桥接未在这里执行。
- 下载、验签、安装、健康和恢复：已有 `ModuleInstaller` + `NodeModuleStorage` + `NodeDownloader` + `nodeSignatureVerifier`。实际写盘、HTTP 下载、P-256 验签，重新创建 installer 观察持久化恢复。
- 鸿蒙原生执行计划纯函数：原样复制 `HarmonyReleasePlan.ets` 到临时 `.ts` 后，由 Node 24 擦除类型再执行其 canonical/path 函数。未改写函数、未截取或正则提取源码。这只覆盖纯逻辑，不等于 ArkTS 编译、原生桥接或设备执行。

合法签名/清单、错误签名、缺能力、SDK/引擎/格式/底包/API/依赖不兼容、不可变身份修改、未健康启动恢复、显式失败及回滚均有实际断言。对不同格式的真实构建产物、Release 决策签名、native Boot/健康提交、原生 OS 锁和迁移中断没有覆盖；见 `docs/foundation-v2/module-protocol-parity.md`。

`generate.mjs` 是显式更新样例工具，执行会重新生成测试密钥和签名、改变样例哈希。普通测试绝不重新生成，以免把输入和预期一起刷新而掩盖回归。新增语义先审查 cases 和预期，再决定是否更新 fixtures。差异向量以各实现的当前结果单独声明，不把“已记录差异”计为“协议已统一”。

SDK range 当前属于正式一致性目标：单个裸 exact 合法，多项裸 exact/裸项混入 comparator 非法；显式 `=1.0.0 =1.0.0` 保持合法。初始 129 项观察报告保留，现有生产函数最小收敛后的套件为 145 项。不要用初始报告的旧 SHA 断言当前输入；当前 conformance 证据单列。

`platform-publication.test.mjs` 单独覆盖平台发布预检（当前 55 项），执行方式：

```sh
node --test packages/foundation-protocol-vectors/platform-publication.test.mjs
```

Harmony 新创建/发布/激活按其 native Plan ASCII/512/32 策略拒绝不支持物理路径，遍历全部 files 库存及 entry/federationManifest；Android/iOS Unicode 保留。历史只读/验签函数保持可读，不放宽 native 安全门禁。真实 HTTP 与 SQLite 测试含旧 draft/已发布目标、灰度 baseline 和 stop 绕过检查；并用实际 signer 转发计数验证被拒 draft 没有签名副作用。此测试不证明设备能执行、旧 candidate native 早诊断或全局回退已完成。

新增旧 published 渠道 resolve 用例已单独执行 1/1 通过：拒绝时不签发 grants、不调用实际 signer、不修改渠道，历史 GET 可读。此前 54 项与既有测试合跑 84 项的日志保留；新增后未重复整套测试，详见报告分层。
