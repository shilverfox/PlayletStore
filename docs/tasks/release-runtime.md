# C24/C27 原子发布组合消费：第七批共享核心

实现 `packages/foundation-release-runtime`，仅纯 TypeScript，复用现有签名/manifest接口和canonicalJson。不改ModuleInstaller公共指针。`ModuleInstaller.installDetached`及真正原生CAS/HMAC/realm钩子由宿主集成；本包不宣称完整C24或三端执行验收。

## 冻结接口

```ts
const validator = createReleaseValidator({
  scope: {appId, environment, channel}, host,
  releaseVerifier, artifactVerifier, validateManifest, digest,
  trustedOrigins: ['https://release.example'], allowHttp: false,
});
const runtime = new ReleaseRuntime({
  validator, storage, integrity, id,
  claimFreshRealm, verifyInstalled, installArtifact,
});
await runtime.prepare(resolveEnvelope, abortSignal);
const launch = await runtime.beginLaunch();
// 在此之后才能把 launch.combo 的完整模块集合绑定到本地Re.Pack并执行。
await runtime.markHealthy(launch.ticket, allSuccessfullyRenderedModuleIds);
// 任一成员执行失败：
await runtime.markFailed(launch.ticket);
```

- `releaseVerifier` / `artifactVerifier`: `{verify({payload,signature}):Promise<boolean>}`，必须映射宿主可信keyring，不能采信网络公钥。
- `validateManifest(input, hostWithCompleteModules)` 可直接注入portable validator；digest为原生SHA256小文本函数。
- `installArtifact(signedArtifact,{signal,request(path)})`: 只完成detached内容暂存、大小/SHA校验及目录提交，不执行、不调用独立模块候选/健康指针。request返回该文件确切 `{url,headers}`，适配发布API的 `baseUrl?path=<encoded>` 和短期Authorization；不能再用baseUrl/path拼接。每次request调用复查grant未过期及清单文件归属。
- `verifyInstalled(signedArtifact):Promise<void>`: 完整本地文件/目录校验；安装后和冷启前都会执行。不得只检查目录存在。
- `claimFreshRealm():Promise<string>`: 宿主全局一次性claim，本realm尚未执行任何remote才能成功；RN reload/冷启动的新realm才有新ID。同一个runtime对象beginLaunch仅允许一次。markHealthy/markFailed必须在实际beginLaunch的同一个协调器实例调用。
- `id()` 返回唯一launchId；宿主上报release health时使用ticket中的releaseId/generation及原匿名installationId，不能把缓存current的新旧generation混用。

## 原生持久接口

```ts
interface ComboStorage {
  read(): Promise<SealedState | null>;
  compareAndSwap(expectedRevision: number, next: SealedState): Promise<boolean>;
}
interface CacheIntegrity {
  seal(canonicalState: string): Promise<string>;
  verify(canonicalState: string, seal: string): Promise<boolean>;
}
```

Storage为每app/env/channel单个受控JSON文件；read返回 `{state,seal}`，不存在视revision=0。compareAndSwap必须在真实OS排他锁内读当前revision，匹配后原子write/fsync；只返回真实boolean，失败必须reject。它不是普通read后无锁write。HMAC密钥不导出JS，seal/verify的native作用域必须固定app/env/channel，由root的Android Keystore / iOS Keychain实现。scope不接受从文件任意替换。

state schema：

```ts
{
 schemaVersion: 1, revision, maxGeneration, decisionReleaseId,
 current, previous, candidate,
 launching: null | {id,releaseId,generation,revision,realmId,moduleIds},
 records: { [releaseId]: CachedCombo }
}
```

每次commit本地revision+1。records最多4个，只保留current/previous/candidate/launching引用。canonical state不超过1,000,000 UTF8字节，seal不超过1024字符，整个native JSON低于1MiB文本上限；单variant最多256模块。超限明确失败，不截断制品清单。

CachedCombo仅保存schema/app/env/channel/generation/releaseId/platform/runtimeId/spec/releaseSignature和完整 `{manifest,signature}` 数组。**不保存outer envelope、outer signature、issuedAt/expiresAt、baseUrl或Authorization**。独立releaseSignature证明完整spec；每个模块签名独立复验；全state HMAC证明当时经过外层验签和完整安装后才提交候选/代次，不使用一个可伪造的verified=true布尔值。

HMAC可防文件改写，不能单独防操作系统备份回放历史完整合法sealed文件。若威胁模型要求本地anti-rollback，必须增加native安全单调计数/受控恢复策略；当前maxGeneration保证正常存储生命周期内不被旧网络响应回退。

## 决策与组合状态机

1. 校验outer签名及严格字段；app/env/channel/platform/runtime精确匹配，TTL最多5分钟、未来issuedAt容忍30秒、expiresAt必须仍有效；来源blob URL只能受信origin+精确app/artifact路径，无凭证/query/hash；短期headers仅Authorization。
2. releaseId重新由canonical spec摘要计算；独立release签名校验。选择当前平台完整模块映射，拒绝遗漏、重复、额外模块，验证SDK/引擎/基座指纹/能力，完整模块版本依赖和依赖环。
3. 先持久maxGeneration与同generation目标release，阻止旧请求完成后覆盖新代次。相同generation不同release拒绝；更高generation可以合法回滚到历史release。新的watermark清除旧未执行candidate，保留current/previous健康组合。
4. 所有artifact逐个detached安装并完整复验；任何成员下载中断、取消或摘要失败都不提交candidate。内容缓存可能留下已经完整安装的成员，但它们不是激活依据。
5. 最后重新读state并检查generation/CAS，一次原子提交完整candidate+cache记录。
6. fresh realm冷启先处理上次残留launching为组合失败。candidate失败退回current；原current再次启动失败则退previous。只在下一fresh realm执行替代组合，不能当前realm混用旧/新模块。
7. 选择candidate/current/previous前复验独立签名和每个本地文件。内容校验失败可以淘汰该组合；**pointer写入失败不能吞掉后改执行其他组合**。必须先持久launch intent，再返回执行描述。
8. 全部moduleIds健康且launchId/revision/generation/realmId完全匹配才能整体切current。部分模块健康不能独立成为当前。迟到或重复health拒绝；realm内二次beginLaunch要求reload。

离线只重验独立release/module签名和本地文件，不复用过期下载grant。断网时无法感知服务端门禁撤销/凭证撤销，这是离线缓存策略边界，不能称作实时撤销保证。

## 验证

`node --test packages/foundation-release-runtime/runtime.test.ts`：**10项通过**，包括双模块完整切换、第二模块失败/取消、CAS/指针写失败、冷重启失败回退、generation冲突、严格签名/TTL/来源/集合/依赖、HMAC篡改、真实磁盘恢复和凭证泄漏检查。同实例health、不可修改verified decision、未验证下载描述也有回归。

真实HTTP用受Authorization保护的query文件服务，流式写入临时目录，B模块主动断流：A完整但组合无candidate；重试B成功后才提交组合；关闭server后从真实文件离线验证两模块。它验证共享下载/组合状态机，不是实际RN模块执行或真实release服务端到端验收。原生适配、Re.Pack全组合运行、系统重载/进程恢复、三端宿主验收由后续集成补齐。

严格源和测试TypeScript检查通过：

```sh
node apps/mobile/node_modules/typescript/bin/tsc --noEmit --strict --target ES2022 --module nodenext --moduleResolution nodenext --allowImportingTsExtensions --lib ES2022,DOM --skipLibCheck --typeRoots apps/mobile/node_modules/@types --types node packages/foundation-release-runtime/src/*.ts packages/foundation-release-runtime/*.test.ts
```

## Native ComboStorage CAS adapter

新增独立导入 `src/native-storage.ts` 的 `NativeComboStorage.create(binding, { scope, digest, integrity, maxBytes?, lockTimeoutMs? })`，返回 ComboStorage。scope 为 appId/environment/channel，digest 注入原生 SHA256；文件路径为 `pointers/release-combos/<sha256(canonicalJson(scope))>.json`，锁名 `rc-` 加摘要前 60 位，总 63 字符。默认 30 秒锁超时、完整 UTF8 JSON 最大 1 MiB（可下调），不能使用不具备跨进程排他能力的 JS 锁替代。

binding 为原生 `acquireModuleLock(name, timeoutMs)`, `releaseModuleLock(token)`, `readText(path)`, `writeTextAtomic(path,text)`。每次 read/CAS 独立获取 OS 锁并 finally 释放。CAS 锁内重读文件、验证结构与 scope、调用 integrity.verify(canonicalState, seal)，再比较 expectedRevision，next 必须为 expected+1。非法存量即使 revision 不匹配也报错，绝不当空缓存覆盖。next 在等待锁前快照并验证，不受调用方后续对象修改影响；metadata 写入使用原生原子写。完整离线制品和 release 签名语义仍由 ReleaseRuntime validator 执行，storage 检查不能替代该层。

新增 5 项测试使用真实文件系统与现有 Python fcntl OS 锁桥接：两个独立 adapter CAS 仅一个获胜、重建读取恢复、原子写失败保留旧文件、锁释放、坏 JSON/坏 seal 不覆盖、scope 隔离、大小/结构/版本拒绝、原生协议异常传播。累计该包 **15 项通过**，src/tests 严格 TypeScript 检查通过。测试为 Node 真 FS/OS 锁证据，未冒充 Android/iOS 原生运行；真实进程争抢及原生接口生命周期由宿主验收继续覆盖。

## 正式 consumer 的 Native installer hooks

独立导入 `src/native-installer.ts`，`createNativeReleaseInstaller({ host, storage, verifier, validate, nativeDownloadBinding, owner })` 返回 `{ installArtifact, verifyInstalled, dispose }`，前两个直接匹配 RuntimeOptions。owner 为 `() => ({ moduleId, sessionId })`。每制品独立 ModuleInstaller，使用 synthetic HTTPS 基址；每个下载 URL/大小须精确命中该制品原始签名库存。命中后才调用 context.request(path)，重新验证短期 grant TTL；每请求独立 native downloader 与不可变 headers 闭包，避免共享 token 可变状态。只调用 installDetached，无 legacy pointer 操作。

verifyInstalled 持全局 OS 锁、恢复事务、验 manifest 和签名、定位 release/moduleId 的内容目录、精确比较完整签名元数据 canonical JSON、验证完整库存。dispose 幂等取消当前安装并等待 staging 清理；不删除共享 installed 内容。凭证只留请求内存，不写安装 metadata。

新增 4 项测试：真实 HTTP query+Bearer 校验双模块安装，实际 NodeStorage/OS 锁且所有 legacy pointer 方法故意报错；签名库存之外路径拒绝且不索取 grant；预取消及安装库存污染拒绝；在途 native 取消与 dispose 清理完成。全包累计 **19 项通过**，src/tests 严格 TypeScript 检查通过。真实 HTTP 测试的 native binding 使用 Node fetch/FS 实现，未宣称移动端网络桥接已运行；宿主原生接线验收由主 agent 负责。
