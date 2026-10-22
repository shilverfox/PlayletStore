# B15b：CI sourceDigest 实际输入范围补强

本片修复可复现的缓存身份缺口：控制台 `app.mjs`、mobile 根 `index.js/app.json/tsconfig.json` 发生变化时，旧 sourceDigest 不变。新摘要范围不兼容旧范围；旧成功记录作为历史证据保留，必须在新源码/配置和新 run 目录重新取得 install/validate/build 等回执，不改写旧 receipt。

## 明确纳入的输入

原有 packages/services/modules/ci、mobile src/Android/iOS、Harmony 工程/modules、六份锁文件和原有必需配置继续纳入。本片增加：

| 工程 | 新增范围 |
| --- | --- |
| release-console | `apps/release-console` 源码树，包括 HTML/CSS/app/api/server、package/lock、Dockerfile 和测试；依赖及生成目录按下述规则排除 |
| mobile | `scripts`、`plugins`、`runtime` 三棵源码树；根 `index.js`、`index.d.ts`、`app.json`、`tsconfig.json`、`jest.config.js`、`jest.setup.js`、`eslint.config.mjs`、`react-native.config.js`、`metro.config.js`、`Gemfile`、`.prettierrc.mjs`、`.watchmanconfig` |
| Harmony | `tooling` 源码树；根 `BootHost.js`、`HostServices.js`、`NativeDiagnostics.js`、`index.js`、`babel.config.js`、`metro.config.js`、`build-unsigned.sh`、`verify-artifact.py` |

mobile 的 Babel/Re.Pack/package、Harmony 的 Metro modules/package 和锁文件原本已是必需输入，继续保留。mobile 脚本目录包含实际 React caller/Jest/TypeScript 配置，runtime 中包含 Re.Pack 使用的 fallback；仅收根入口而漏掉这些脚本仍不足以冻结验证输入。

应用根使用上述明确文件名单，不递归遍历整个 mobile/Harmony 根目录。新加入一个未在名单中的根配置或源码目录时，应评审并补入 source contract；不能宣称任意未来构建输入都已自动识别。已纳入树中新文件的增加/删除会改变摘要，空目录自身没有字节身份。

## optional、链接与敏感数据

optional 路径使用逐层 `lstat`：只有真正不存在的路径可省略，权限/IO 错误直接传播。最终文件、目录及其祖先若为符号链接，即使断链也拒绝，避免 `existsSync` 把坏链接当作“没有输入”。指定目录被换成文件、根配置被换成目录以及所遍历源码中出现特殊文件也拒绝。新增、删除、修改任一实际记录都会改变 canonical records 的摘要。

继续排除依赖/缓存/生成目录：node_modules、Pods、oh_modules、build、native-deps、research、.module-build、.gradle、.cxx、.hvigor、.git、xcuserdata、dist、coverage、__pycache__ 以及 `.debug-fixture-*`。rawfile 生成 bundle/assets 仍排除，**authored `rawfile/fonts` 仍纳入**，保留字体与 OFL 字节校验和坏链接拒绝。

遍历时在打开文件前排除 `.env`/`.env.*`、credentials、secret(s)、signing 及这些名字的点/横线/下划线变体，同时排除 keystore/jks/p12/pfx/p8/pem/key/cer/provisionprofile/mobileprovision 后缀。这些位置不参与源码身份，不能依赖更改秘密值使 sourceDigest 变化；签名材料和实际发行状态仍由受信站点配置、既有实际签名/最终 IPA/设备门禁处理。此处只是有界源码输入合同，不是秘密扫描器，也不读取任意未选中的本地应用目录。回归全部使用明确 synthetic secrets，归档不包含真实环境文件或签名材料。

## 验证

新增 `packages/tooling/ci-source-scope.test.mjs` 共 9 项真实临时文件系统/缓存入口测试：

- 控制台、mobile 根配置与脚本、Harmony 根与 tooling 的每个指定输入分别 add/change/delete。
- 生成物、依赖、缓存和未选择根目录的 add/change/delete 不改变身份。
- 实际拦截读取调用，确认 synthetic env/credentials/signing 文件没有被打开。
- selected tree/脚本/配置的正常目标链接、断链及祖先链接拒绝；错误文件类型拒绝。
- 控制台改字节后调用实际 `run('validate')`，拒绝旧缓存回执，未写新日志也未修改旧 receipt。

```sh
node --test packages/tooling/ci-source-scope.test.mjs \
  packages/tooling/ci-source-fonts.test.mjs \
  packages/tooling/ci-foundation.test.mjs \
  packages/tooling/foundation-verification-plan.test.mjs
```

Node 24：**72/72 pass、0 fail、0 skip**（新增 scope 9 + 字体 2 + CI 协议/调度 51 + 计划 10）。完整本机源码摘要读取及两份 JS 语法检查另外记录；本片不执行全 unified、原生构建、签名、安装、上传或发布。Root 将基于冻结后的新 source scope 独立重跑真实 CI validate。
