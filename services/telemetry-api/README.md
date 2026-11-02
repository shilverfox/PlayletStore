# Foundation telemetry API

Node 24、SQLite WAL/FULL、SHA-256 scoped 凭证、Mozilla source-map 0.7.6。提供接收、JS source-map及受界Breakpad文本原生符号定位；三端故障采集由独立宿主provider负责。

## 自部署

```sh
npm ci --prefix services/telemetry-api --ignore-scripts
TELEMETRY_CONFIG=/secure/telemetry-config.json TELEMETRY_DATABASE=/data/telemetry.sqlite node services/telemetry-api/server.mjs
# Docker：在仓库根目录运行
# docker build -f services/telemetry-api/Dockerfile -t foundation-telemetry .
```

默认只绑定 127.0.0.1:9400。容器绑定 0.0.0.0，外部必须经配置 TLS、速率限制、请求大小和访问控制的反向代理；避免代理记录 Authorization 或请求体。配置文件以只读 secret 挂载，/data 独立持久卷，服务以 node 非 root 用户运行。此交付尚未在 Docker daemon 实际构建。

配置只保存凭证的 SHA-256 十六进制 hash；生成高熵独立 ingest/CI/reader 凭证后将原始值交调用方安全保管，不编译长期管理员凭证到客户端。

```json
{
  "credentials": [
    {
      "id": "device-ingest",
      "tokenHash": "替换为64位小写SHA256",
      "grants": [
        {
          "appId": "app",
          "environment": "test",
          "runtimeId": "runtime",
          "permissions": ["ingest"]
        }
      ]
    }
  ],
  "maxStoredBytes": 67108864,
  "maxRows": 10000
}
```

配置中的 app/environment/runtime 必须精确匹配，不支持通配符。权限分为 ingest、events:read、symbols:write、symbols:read、crashes:write、crashes:read。凭证轮换/撤销编辑挂载配置并受控重启。服务只在内存保存 hash，并用 timingSafeEqual 比较。

## API v1（冻结）

所有业务接口 POST、application/json，不支持 URL query 或压缩 body。公共请求头：`Authorization: Bearer <credential>`、`X-Foundation-App`、`X-Foundation-Environment`、`X-Foundation-Runtime`。GET /health 无凭证返回状态。

- `/v1/batches`：接收 C31 `{schemaVersion:1,id,entries}`，200 `{ack:id}`。每批最多 256 条、body 256 KiB、单条脱敏后 16 KiB。事件沿用 C31 必需字段 appId/hostVersion/runtimeId/releaseId/buildId/id/time/event/level/data，可选 moduleId/sessionId/requestId/diagnostic。服务器再次调用严格脱敏，不保留 data 自由字符串。event/关联 ID 必须是公共静态标识，不能放用户数据。相同 scope+batch id、相同 canonical 原始 payload 重放返回相同 ACK；不同 payload 返回409，包括脱敏后相同但原始不同的情况。事务 FULL commit 后才 ACK。
- `/v1/events/read`：events:read，body `{batchId}`，返回脱敏批次。
- `/v1/artifacts`：source-map/native-symbols 需 symbols:write，native-crash 需 crashes:write。body `{schemaVersion:1,moduleId,buildId,platform,kind,assetId,sha256,contentBase64,bundleSha256?,symbolFormat?}`。platform android/ios/harmony。原始 blob 非空且最多8MiB，JSON body最多12MiB；验证完整 SHA 后 SQLite BLOB 与 metadata 同事务归档。201 `{sha256,archived:true}`。不解压、不提取、不执行、不访问内容 URL。
- source-map 必须 bundleSha256，map.file 必须等于 assetId（例如 main.bundle），当前仅普通 v3 map，不支持 indexed sections。不可变主键为 scope/module/build/platform/kind/assetId，改变 hash 或 bundleSha256 返回409。native 格式支持 dwarf/dsym/proguard/breakpad/tombstone/ips/minidump/harmony-fault，仅格式标记，未验证各平台二进制语义。每份 crash 需独立 assetId；不能用同 build 的同一个固定 assetId 覆盖历史 crash。
- `/v1/artifacts/read`：按 kind 分别检查 crashes:read 或 symbols:read，body `{moduleId,buildId,platform,kind,assetId}`，返回 metadata+base64。只按完整 scope/identity 查库，不接受磁盘路径。下载前重验 hash。符号/source map 可能含源码和绝对路径，native dump 可能含用户内存；仅 CI/诊断受控账号可读，不能交 ingest 凭证。
- `/v1/symbolicate`：symbols:read，body `{schemaVersion:1,moduleId,buildId,platform,frames:[{assetId,bundleSha256,line,column}]}`，最多64帧。生成位置 line 从1起，column 从0起；按完整构建与 bundle SHA 选择 map，返回 `{frames:[{...frame,status:'mapped'|'unmapped'|'missing-symbols',original?}]}`。bundle不匹配409，绝不使用其他build符号猜测。使用 SourceMapConsumer.with/originalPositionFor 真正反查，不是字符串替换。Hermes bytecode PC 必须先有对应构建的组合 source map 或宿主转成 JS 生成位置；本服务不伪造 PC 转换。

可选 diagnostic envelope：

```json
{
  "kind": "js-crash",
  "platform": "android",
  "moduleId": "demo",
  "buildId": "build",
  "errorCode": "E_RENDER",
  "frames": [
    {
      "assetId": "main.bundle",
      "bundleSha256": "64位SHA256",
      "line": 1,
      "column": 5
    }
  ]
}
```

```json
{ "kind": "performance", "metric": "module.load", "value": 15, "unit": "ms" }
```

性能 unit 为 ms/bytes/count/ratio；JS crash 的 buildId 必须与事件一致，提供 event.moduleId 时也必须一致。原生native-crash／app-hang／anr采用共用诊断白名单，执行相同build／module关联检查；SDK接线与系统捕获分别验收。

## 容量、审计和恢复

最大并发业务请求8、连接32、请求30秒、头10秒。档案最大8MiB，map映射字符串最多2MiB/20万映射。默认逻辑payload配额64MiB和10000行；耗尽返回507保留已ACK数据，没有静默删库。SQLite页/WAL/audit/metadata额外空间不计此逻辑配额，部署卷须另设容量及告警。最近1000条审计只含时间、凭证ID、固定接口名和状态码，无token、URL/body或异常原文。

单SQLite文件部署，不能跨无锁共享网络文件系统多副本。备份最简单的方式是停止服务后整体复制数据库及同目录 WAL/SHM（若存在），或使用 SQLite online backup/VACUUM INTO 工具取得一致快照；不要运行中只复制主文件。符号blob和批次同库，没有外部blob丢失的窗口。恢复到空数据卷，保留原凭证策略，先用health及受控已知batch重放/符号查询确认，再接流量。测试已覆盖close/reopen恢复，并非断电/磁盘坏块验证。

当前没有业务删除/保留期管理API；到配额前需安排停机维护和保留政策，不能直接删仍需幂等重放的批次而继续保留旧客户端重试窗口。受控数据删除与端到端采集资格仍需单独验收。

## 测试与来源

`node --test services/telemetry-api/service.test.mjs`：真实HTTP、SQLite重启、并发幂等/冲突、角色越权、body/schema边界、完整SHA/不可变归档、source-map真定位、native协议归档、配额。

官方 API：[Mozilla source-map README](https://github.com/mozilla/source-map#sourcemapconsumerprototypeoriginalpositionforgeneratedposition)，本地安装产物0.7.6及其 Consumer.with/destroy 路径已核对。服务端测试使用 SourceMapGenerator 创建映射，并验证还原到 src/Screen.tsx 第42行第3列。

## Native symbolication

`POST /v1/native-symbolicate` uses `symbols:read` and the existing exact app/environment/runtime scope. Body: `{schemaVersion:1,moduleId,buildId,platform,frames:[{assetId,arch,nativeBuildId,relativeAddress}]}` (maximum 64 frames). Addresses are hexadecimal strings with at most 16 digits, optionally prefixed by `0x`, processed as BigInt. Native IDs are complete ELF build-ids or MachO UUIDs. An incorrect image ID or architecture returns 409; a missing build or tenant never falls back to another archive.

A new `native-symbols`/`breakpad` upload requires `nativeBuildId`, `arch`, and `binarySha256`. MODULE OS/architecture/basename/debugIdentifier and optional INFO CODE_ID must match. Complete native identity is retained separately from the potentially truncated Breakpad debugIdentifier. The producer must be trusted CI: a `.sym` alone cannot prove an arbitrary claimed binary SHA. Existing dSYM/DWARF formats remain archive-only (`unsupported-symbol-format`); historical unbound Breakpad archives return `unbound-symbols`.

FUNC and line records use half-open ranges. PUBLIC has no length, so only its exact start address is mapped; no range is invented across unknown memory. Results distinguish `mapped`, `unmapped`, and `missing-symbols`; absent source information is null. CFI/INLINE records are bounded but not unwound/expanded. Limits: 8 MiB text, 200,000 physical lines, 8,192 characters/line, 10,000 FILE records, 100,000 FUNC/PUBLIC records each, and 32 MiB of distinct symbol content parsed per request. Uploaded native binaries or external tools are never executed by the server.

`export-native-symbols.mjs` is an offline CI helper with explicit canonical binary/tool paths, pinned tool SHA256 values and a new output directory. For iOS, pass the actual DWARF file inside its dSYM as `--debug-file`; its UUID must equal the binary UUID. For ELF, use llvm-readelf as the identity tool. Output includes `symbols.sym` and `mapping.json` with binary/debug-file/symbol hashes, complete native identity and MODULE debugIdentifier. Obtain the trusted tool hashes independently of untrusted input archives.

```sh
node services/telemetry-api/export-native-symbols.mjs \
  --binary /absolute/nativeprobe --debug-file /absolute/nativeprobe.dSYM/Contents/Resources/DWARF/nativeprobe \
  --platform ios --arch arm64 --dump-syms /absolute/pinned/dump_syms --dump-syms-sha256 TOOL_SHA256 \
  --identity-tool /absolute/llvm-dwarfdump --identity-tool-sha256 ID_TOOL_SHA256 --output /absolute/new-symbols
```

Portable tests: `node --test services/telemetry-api/service.test.mjs services/telemetry-api/native-symbols.test.mjs`. The actual compiler/export probe requires `FOUNDATION_NATIVE_SYMBOL_EXPORT_TESTS=1`, `FOUNDATION_DUMP_SYMS_BIN`, and `FOUNDATION_DUMP_SYMS_SHA256`. It compiles a real native probe, exports with mature dump_syms, uploads over HTTP, restarts SQLite and compares source location with independent Apple atos. This verifies the symbol pipeline, not OS crash capture.
