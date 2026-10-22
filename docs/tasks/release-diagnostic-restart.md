# 发布诊断服务：持久身份与可重启发布

范围仅 `packages/tooling/release-diagnostic-server.mjs` 和对应真实 HTTP/SQLite 测试。用于内部 Android/iOS Re.Pack A+B 验收，不修改生产 release-api、SDK、原生代码或当前宿主 fixture。现有 `data-*` 历史目录原样保留；旧进程已丢失的内存私钥不能恢复，也不能用新 key 假装签署旧发布。

- [x] 默认状态目录 `artifacts/release-diagnostic`，固定 `data/`；不再每次创建 `data-${Date.now()}`。
- [x] 固定 P-256 `signing-key.pem`、`bootstrap-token`、`access.json` 为 `0600`，私有目录为 `0700`。拒绝宽权限、symlink、目录冒充文件；打开 secret 使用 `O_NOFOLLOW`。已有 `data/` 丢失身份文件时拒绝启动，不能自动生成替代 key。
- [x] 沿正常 API 注册 app/module、上传每个实际文件、complete、gate、draft、validate、publish、CAS promote；不直接写业务 SQLite 数据或清空 history。
- [x] 所有本地生成的 A/B manifest 由固定诊断 P-256 key 签名，不依赖每次生成安装诊断 envelope 的短期签名 key。源清单结构和文件内容由正常 release API 再验。
- [x] 同一输入复用完成的不可变 artifact；生成工具重复使用 `0.1.0` 时，内容/runtime 变化分配该 major/minor 尚未占用的 patch 版本，重新计算 artifact identity 后上传，保留旧版本。判断内容相同包含 buildId/runtime/files/依赖等字段；只有 moduleVersion 和 artifactId 排除在匹配外。
- [x] 同一目标 release 保持当前 generation；目标变化读取当前 generation 后正常 CAS `+1`。不硬编码 `expectedGeneration:0`、不降低已有 generation、不覆盖部分 rollout。若并发 CAS 冲突，启动失败且保留当前状态，交给操作员检查后重试。
- [x] 中断于 complete 后、gate 前，重启补缺失 gate；已有 failed gate 不被启动流程改写为 passed。模拟器 gate 不能证明真机验收。
- [x] 每次 `/provision` 在服务端新颁发一个 10 分钟 client；限制 loopback/GET/精确路径，响应 `no-store`。每次启动撤销前一 admin 并将新 admin 写入私有 access 文件，不打印 secret。
- [x] 首次启用固定 `data/` 时，旧工具的 access 属于无关 `data-*`，不会将旧凭据或 key 导入新库。公共 candidate 只包含有效公钥、当前 runtime/host 和 loopback 地址。
- [x] 默认只写 `releaseFixture.candidate.json` 和 `publication.json`；调用方显式传 `writeFixture:true` 才覆盖 `apps/mobile/src/foundation/releaseFixture.json`。Root 必须审阅 candidate 并在宿主构建前显式安装。
- [x] 保留 SIGUSR2/SIGUSR1 关闭/恢复诊断 API 和 provision listener 的离线验收能力，保留内存和 SQLite 状态；正常退出释放真实 OS SQLite 锁。
- [x] 三组真实 HTTP/SQLite 集成测试通过。覆盖动态随机端口/独立目录、下载真实测试文件、签名验证、重启 key/artifact/release/generation 保持、旧 admin 撤销、client 越权拒绝、generation 2 后 runtime 变化 CAS 到 3、8 个历史制品保留、重复启动不再提升、离线恢复、私密文件权限/丢失/symlink 拒绝、并发实例锁、旧 data-\* 保留。
- [ ] Root 重新生成模块后，使用新 candidate 构建实际 A/I 宿主并完成设备端消费验收。该项不由合成测试替代。

调用示例：

```js
import { startReleaseDiagnostic } from "./packages/tooling/release-diagnostic-server.mjs";
const diagnostic = await startReleaseDiagnostic({
  directory: "/absolute/private/release-diagnostic",
  apiPort: 0,
  provisionPort: 0,
  writeFixture: false,
});
// fixture / publication / fixturePath / publicationReport 均不包含秘密。
// 私有 access.json 用于调用正常 admin API，禁止写入报告。
await diagnostic.setOffline(true);
await diagnostic.setOffline(false);
await diagnostic.close();
```

CLI：`node packages/tooling/release-diagnostic-server.mjs`。可指定 `FOUNDATION_RELEASE_DIAGNOSTIC_DIRECTORY`、`FOUNDATION_RELEASE_DIAGNOSTIC_API_PORT`、`FOUNDATION_RELEASE_DIAGNOSTIC_PROVISION_PORT`；默认仅监听 `127.0.0.1:9500/9501`。保留 `FOUNDATION_DIAGNOSTIC_PUBLICATION_REPORT=artifacts/<name>.json` 的公开报告输出选项。

验证：`node --test packages/tooling/release-diagnostic-server.test.mjs`，Node 24。测试制品明确为 synthetic 内容，不代表 Re.Pack 的设备运行证据。本次未启动 Root 9500/9501 正式诊断实例，未操作设备、当前 fixtures 或旧历史数据。
