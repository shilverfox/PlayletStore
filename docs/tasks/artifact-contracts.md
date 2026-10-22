# C17/C18 制品契约与校验实施记录

状态：制品契约和本地构建工具前置已实现；签名、下载、安装、客户端加载和正式发布尚未完成。鸿蒙在本轮只有契约与反例测试，不存在鸿蒙运行验收结论。

## 交付文件与兼容

- `packages/module-contracts/validate-artifacts.mjs` 原入口不变，`validateArtifacts(directory, expectedName)` 仍返回 `{ name, files }`。原四项测试保留。
- `artifact-manifest.mjs` 是无第三方依赖的 Node 构建/服务端库。
- `artifact-manifest.d.mts` 提供 TS 类型；`artifact-manifest.schema.json` 为 JSON Schema 2020-12。
- 新制品文件名为 `foundation-manifest.json`，与 Re.Pack 的 `mf-manifest.json` 分离。生成函数不写盘，调用方负责制品输出和归档。

## 接口

```js
const runtime = createRuntimeFingerprint(platform, engineId, bundleFormat, {
  rn,
  engine,
  nativeDependencies,
  codegen,
  sharedDependencies,
  configuration,
});
const manifest = createArtifactManifest(directory, {
  moduleId,
  moduleVersion,
  buildId,
  platform,
  engineId,
  bundleFormat,
  runtimeId: runtime.runtimeId,
  runtimeScope: runtime.scope,
  basePackageFingerprint,
  sdkVersionRange: "*",
  sdkCapabilities: [],
  routes: ["App"],
  entry: "demo_a.container.bundle",
  federationManifest: "mf-manifest.json",
  dependencies: {},
});
validateArtifactManifest(manifest);
validateArtifactDirectory(directory, manifest, host);
assertHostCompatibility(manifest, host);
```

上述变量必须来自实际构建输入，不是可直接复制的成品值。六个 runtime 组件分别为对应输入的 SHA-256 摘要：RN 及引擎固定版本、原生依赖及锁定配置、Codegen 源/产物、共享依赖、运行时配置。具体来源和覆盖清单由构建工具归档。

当前 `runtimeScope` 只支持 `build-inputs`。`runtimeId` 形如 `android:sha256:<64位摘要>`，纳入平台、引擎、bundle 格式和全部六项组件；不同平台或任一组件改变生成不同值。Codegen 源摘要不能替代生成产物和真机验收，工程指纹不能用于宣称宿主已经通过正式兼容认证。

`basePackageFingerprint` 为宿主共享基础包/构建输入摘要，不能仅填写 RN 版本。SDK 能力列表只填写实际可用能力；当前没有实现的能力填空列表。SDK 版本范围支持稳定三段 semver 的精确版本、`*`、`^`、`~`、空格分隔的比较交集，不支持 prerelease、通配段和 `||`，不支持的语法直接拒绝。

`bundleFormat` 支持 `repack-federation-js`、`metro-js`、`hermes-bytecode`。这是协议允许值，不能代表每个平台已经提供相应运行适配器。`osApiRange` 可选，使用整数 API 级别；苹果系统版本等非整数系统范围后续需要专用版本契约，不能硬填整数掩盖差异。

## 本地校验行为

- 文件清单纳入根目录所有普通文件，包括分块、图片、source map 和统计产物；仅排除 manifest 自身，避免递归摘要。目录内的额外文件同样导致失败。
- 文件路径使用 POSIX 相对路径，拒绝绝对路径、`.`/`..`、重复分隔符、反斜线、URL 编码、查询/片段、控制字符；文件和子目录符号链接全部拒绝。
- 每个文件校验字节长度和 SHA-256。重复清单项、自引用、缺失入口、缺失 Federation 引用均拒绝。
- Federation 模块名、入口与基础清单一致，`shared`/`exposes` 中同步/异步 JS/CSS 引用必须全部存在。
- `artifactId` 是规范化元数据与完整清单的内容摘要。相同版本但内容变化产生不同身份；篡改元数据而不重算身份会被拒绝。服务端仍须实现禁止覆盖同一发布对象的约束。
- 可选宿主校验精确比对平台、引擎、格式、runtime scope/id、基础包指纹，并检查 SDK 版本、能力、模块依赖和整数 API 范围。
- Schema 可供外部系统校验基本形状；跨字段摘要、实际磁盘内容、重复路径、引用和范围语义必须调用代码校验。SHA-256 证明内容一致性，不证明发布者身份。

## 验证与限制

执行：`node --test packages/module-contracts/*.test.mjs`。本轮 Node 24 下共 24 项通过（新增 20 项、原有 4 项），覆盖三端协议样本、不同平台拒绝、Codegen 指纹变更、同版本不同内容、元数据篡改、截断、未登记/缺失文件、引用缺失、符号链接、路径边界、SDK/能力/模块依赖/API 不兼容。类型声明通过独立 `tsc --noEmit --skipLibCheck --module nodenext --target es2022` 检查；Schema 枚举与路径规则有一致性测试，未声称已执行外部 JSON Schema 引擎。

这是 Node 工具层实现，尚未直接接入 RN 客户端；原生安装阶段仍需平台文件安全、并发/TOCTOU 防护、容量限制、原子提交、签名可信链及故障恢复。尚未解析 JS import 或证明未重复打入共享基础依赖，也未完成模块依赖图的环检测及实际注册。真实共享依赖单例、Codegen/引擎产物匹配、Hermes 字节码验证由后续构建和加载门禁完成。

构建/检查入口由主 agent 接入，不能将本记录标成 C17、C18 全部完成。正式签名与三端 CI 属于后续任务。
