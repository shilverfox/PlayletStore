# C11/C12 Android 与 iOS 原生网络桥接记录

状态：双端原生源码及独立 TS transport 已实现，Node mock 与严格类型检查通过；双端原生编译、新架构互操作和实际 HTTP 测试由主 agent 统一执行。本记录写入时不宣称原生运行验收通过。上传下载尚未实现。

## 文件和注册

Android 新增 `FoundationNetworkModule.kt` 与 `FoundationNetworkPackage.kt`。宿主在 MainApplication 的 packageList 加 `FoundationNetworkPackage()`；采用 BaseReactPackage 元信息和经典 ReactContextBaseJavaModule，在当前新架构下通过 legacy interop 使用，必须实测。

iOS 新增 `FoundationNetwork.h/.mm`。主 agent 在项目 Sources 纳入 `.mm` 并设置头文件引用；RCT_EXPORT_MODULE 注册为 FoundationNetwork，实现 RCTInvalidating。没有修改 Podfile、依赖、ATS 或工程索引。

`packages/foundation-native-network/src/index.ts` 注入 NativeModules.FoundationNetwork 的 binding，不自行 import RN。因此 Node 测试无需加载 RN；没有注册 binding 时显式失败。

## 协议与宿主接入

```ts
const transport = createNativeNetworkTransport(
  NativeModules.FoundationNetwork,
  {
    owner: () => ({ moduleId, sessionId }),
    maxResponseBytes: 1024 * 1024,
  },
);
const client = createNetworkClient({ context, transport });
```

三个 native Promise 方法：

- request：`{protocolVersion:1,requestId,taskId,moduleId,sessionId,url,method,headers,body?,maxResponseBytes}` → `{requestId,status,headers,bodyText}`。
- cancel：`{requestId,moduleId,sessionId}` → 是否赢得取消终态。
- cancelScope：`{moduleId,sessionId}` → 原生取消数量。

adapter 为每次 transport 发送生成不同的 native attempt ID，保留统一 SDK 的 taskId。SDK 重试使用同一逻辑 requestId，但不会重复使用 native ID。标识包括 adapter 创建时间、实例序列和尝试序列，避免开发重载时轻易碰撞。

Native error 映射为 NetworkError，保留统一逻辑任务标识。NetworkClient 必须保留非 connection 的 NetworkError，避免将原生取消或响应超限当成连接失败重试；主 agent 负责接入此项核心修改。

## 终态、归属和资源限制

双端活动请求表按 requestId 注册，活动 ID 和最近 10000 个终态 ID 不可重复。此窗口用于本进程误重复检测，不是持久重放防御。最大活动数 64；超限返回 E_BUSY。取消要求 moduleId/sessionId 精确匹配，否则 E_OWNER。成功、失败、取消通过原子标志/锁只结算一次。

取消模块 scope 不影响其他 scope；原生模块 invalidate 取消所有活动任务并释放 transport。adapter.dispose 只取消该 adapter 的活动尝试，不调用全 scope 取消影响其他 adapter。即使 native cancel 没有成功，JS Promise 也立即进入唯一 cancelled 终态，迟到 native 响应不会恢复成功。

默认响应上限 1 MiB，可在 1 字节至 8 MiB 内配置。Content-Length 提前拒绝，同时按实际解压/接收字节累计，避免分块或 gzip 绕过。请求文本 body 上限 8 MiB；这里不是大文件上传实现。只支持 UTF-8 文本/JSON，非法 UTF-8 返回 E_DECODE。原生返回完整 bodyText，因此二进制、大文件和流式处理仍需专门接口。

两端均拒绝不支持的 HTTP 方法、URL 凭证/fragment、无效头、GET/HEAD body 和错误协议/响应上限。头数量最多 100，键/标识长度及头值有边界。身份归属由宿主注入，但本期尚无 native endpoint allowlist 绑定到能力注册，不能将这些字段当成完全的模块安全隔离。

## 原生 transport 策略

Android 使用专用 OkHttpClient，禁 retryOnConnectionFailure、HTTP/HTTPS 重定向、共享 Cookie、缓存，60 秒 native 兜底期限。不是 RN 全局 OkHttpClient 的扩展，不污染 fetch 的配置。

iOS 使用 ephemeral URLSession，禁 Cookie/缓存/凭证存储和等待连接，重定向 delegate 返回 nil，不转发请求到新地址。60 秒原生兜底，应用策略层没有重试/刷新逻辑。URLSession 内部系统传输恢复没有完整可关闭开关，写请求的真实不重发行为仍需故障注入验收，不能只据源码宣称系统层完全不存在重发。

认证、重试、退避和整体期限仍由统一 NetworkClient 负责。native transport 不刷新授权，不隐式切到 fetch。3xx 作为原始 HTTP 响应交给 SDK；与 fetch 的 redirect:error 错误分类差异明确存在，后续若需要完全一致需统一重定向错误契约。

允许 HTTPS；HTTP 仅 localhost/127.0.0.1。沿用当前 Android network-security-config 和 iOS 本地网络 ATS 范围，没有扩大明文策略。商用地址、TLS 握手/证书细分类、代理、Cookie 共享、证书固定、后台任务和鸿蒙实现未验收。

## 测试与待验收

```sh
node --test packages/foundation-native-network/*.test.ts
node apps/mobile/node_modules/typescript/bin/tsc -p packages/foundation-native-network/tsconfig.tests.json
```

本轮 10 项 Node mock 测试通过：不同 attempt ID、payload/响应、取消及迟到成功、已取消/销毁不发送、dispose 拒绝配合的 native、模块隔离、错误映射、错误响应/UTF-8 超限、同步 bridge 抛错及 NetworkClient 取消不重试。strict、exactOptionalPropertyTypes、noUncheckedIndexedAccess 等检查通过。

mock 不证明 Kotlin/ObjC 编译或新架构互操作。由主 agent 补充双端 Release 实测：健康请求、HTTP/解析失败、超时与显式取消、连接中断、响应超限、重定向无额外请求、native ID 去重及 ownership 校验。正式设备、TLS、网络切换与宿主重载场景仍需后续覆盖。

## 主 agent 集成修订与验收

已注册双端模块并通过 Release 编译、模拟器实测：HTTP健康请求成功、整体超时、302不跟随（返回HTTP错误）、响应超过设置上限拒绝。修复通用NetworkClient将原生非connection错误误归为连接失败的问题，追加反例测试；iOS activeTask检查原生task对象身份，protocolVersion拒绝布尔伪值。

本次实测使用旧模块桥接在RN0.84新架构下互操作，不代表TurboModule/Codegen专用实现。原生上传下载、TLS细分类、所有权敌对反例真机注入与鸿蒙provider仍未验收。

## C19 流式下载与 C09/签名扩展（第四批）

第四批新增 FoundationNetwork.download 和 FoundationSecurity 原生源码，下载已从待实现推进到源码/mock 阶段，上传仍待实现。原生构建、SHA/签名/安全存储运行结果由主 agent 单独记录，以下不等于设备验收通过。

Download payload：`{protocolVersion:1,requestId,taskId,moduleId,sessionId,url,destinationHandle,expectedSize,maxBytes,headers}`，返回 `{requestId,handle,size,sha256}`。destinationHandle 仅允许同 FoundationFiles 根的 staging/... 受控相对路径。HTTPS 或已有 localhost/127.0.0.1 HTTP，GET 无重定向/重试，最多 512 MiB。

双端把网络字节直接流写独占 partial 文件，累积实际大小与 SHA-256，不经 JS Base64。要求实际大小精确匹配 expectedSize；fsync 后 Android 通过 JNI renameat2(RENAME_NOREPLACE)、iOS 通过同盘 hard link 原子发布新 staging handle，目的已存在时失败，不覆盖。取消/中断/超限清除 partial，迟到结果不得激活安装。文件签名、摘要和 manifest 兼容验证仍由模块安装核心负责；下载层不执行 JS、不切正式版本。

TS `createNativeDownloader` 可直接作为 `Downloader.download({url,destinationHandle,expectedSize,signal}):Promise<void>`；另提供 downloadWithResult 便于诊断。可注入外部 progress subscription，按 native requestId 过滤、终态卸载；本批尚无原生中途进度 event，不能声称进度事件已端到端完成。

FoundationSecurity 已提供 native P256 DER/SPKI 验签、文本 SHA-256、受控文件流式 inspectFile 与 Keychain/Keystore 安全存储，详见 `packages/foundation-security/README.md`。FoundationFiles 目录事务、原子 pointer 等由主 agent 协同模块安装任务实现，本 agent 没有修改该模块。

本批新增 downloader 7 项 mock tests、安全协议 11 项 tests，连同此前 native network 10 项，共 28 项通过。两包 strict TypeScript 检查通过；真实 native 下载、取消清理、tamper、签名与安全存储必须使用主 agent 的双端证据。受控路径现仍采用 FoundationFiles 的 ASCII segment 规则；包含 @ 等资产名必须由安装层映射为安全 handle，不可直接拼接原始资源名。

边界：父目录符号链接检查和私有根降低路径风险，尚未完整实现所有平台 descriptor-relative 打开以消除跨接口恶意并发 TOCTOU；hash/size 复验和安装事务仍必需。partial/file fsync 不等于目录元数据在断电下已持久化；崩溃恢复需要安装核心核对落盘状态。

Android 实测发现 java.nio.Files.createLink 被 SELinux 拒绝（publish-link AccessDeniedException），已按证据改为 FoundationFileTransactions JNI syscall helper。内核不支持、跨盘或目标已存在均显式 IOException，无 copy/overwrite fallback。helper 随 appmodules.so 构建，宿主 Files.moveDirectory 可复用；实际 syscall 验收由主 agent 记录。

## 第八批 C12：文件上传与原生传输进度

协议新增 `FoundationNetwork.upload`，既有 request/download/cancel/cancelScope 保持。入参：

```ts
{ protocolVersion: 1, requestId, taskId, moduleId, sessionId,
  url, method: 'POST' | 'PUT' | 'PATCH', sourceHandle: 'staging/...',
  expectedSize, expectedSha256, maxBytes, maxResponseBytes, headers,
  body: { kind: 'raw', contentType } |
    { kind: 'multipart', contentType, fieldName, fileName, fields } }
// result
{ requestId, status, headers, bodyText, size, sha256 }
```

文件限制 512 MiB，有界 UTF8 response 默认 1 MiB、最大 8 MiB。source 仅受控 staging 文件，拒绝越界/符号链接；原生边读取边校验 size/SHA256 并创建私有磁盘快照，校验完成才启动 HTTP。raw 上传快照文件；multipart 在快照流前后添加原生生成的边界和文本字段，不将大文件转成 JS 字符串/Base64。结果 size/hash 为原始文件。multipart 字段最多 32 个，文本值 UTF8 合计 64 KiB；字段名、fileName 为 ASCII `[A-Za-z0-9_.-]{1,128}`，MIME type 限 128 字符 token/token，调用方不能覆盖 Content-Type/Content-Length/Transfer-Encoding。HTTP 非 2xx 状态作为有界响应返回，由调用方决定业务失败，不自动重试非幂等上传。

Android 使用已有 OkHttp 的流式 RequestBody，私有 snapshot 经 64 KiB 缓冲复制/摘要后写入网络 sink。iOS 使用 `uploadTaskWithRequest:fromFile:` 和 delegate，response 继续逐段有界接收。依照 [OkHttp 官方 PostStreaming 示例](https://github.com/square/okhttp/blob/master/samples/guide/src/main/java/okhttp3/recipes/PostStreaming.java) 与 [Apple 文件上传文档](https://developer.apple.com/documentation/foundation/urlsession/uploadtask(with:fromfile:completionhandler:)) 核验文件/流 API；iOS 不使用 completion-handler 全量 response 路径。上传进度采用 [Apple didSendBodyData delegate](https://developer.apple.com/documentation/foundation/urlsessiontaskdelegate/urlsession(_:task:didsendbodydata:totalbytessent:totalbytesexpectedtosend:))。

统一事件 `FoundationNetworkProgress`：

```ts
{ requestId, moduleId, sessionId,
  direction: 'upload' | 'download', transferredBytes, totalBytes }
```

原生按任务 100 ms 节流（完成字节数例外），终态和进度发射在同一同步保护下；取消、scope 取消或 native invalidate 后不再发事件。upload totalBytes 为整个 HTTP body，multipart 包含边界与字段，并非原始文件大小；download totalBytes 为声明 expectedSize。JS SDK 再验证归属、单调计数/总量并节流，终态取消订阅，迟到事件不交给消费者。

共享 API 导出 `createNativeUploader(binding,{owner,headers?,subscribeProgress?,onProgress?,maxBytes?,maxResponseBytes?})`，返回 upload/dispose。宿主可用 `new NativeEventEmitter(NativeModules.FoundationNetwork)` 订阅上述事件，传 `subscribeProgress`，返回 subscription.remove。iOS 已改为 RCTEventEmitter，Android 提供 addListener/removeListeners。下载订阅使用同一事件但 direction=download，原有未订阅的安装下载调用不变。scope 宿主退出需调用对应 adapter.dispose 或原生 cancelScope。

验证：新增 5 项上传测试；网络包共 22 项，加正式 consumer 下载接线 4 项，总 **26 项**。真实 Node HTTP+2 MiB 磁盘文件覆盖 raw/multipart、字段内容/文件摘要、有界响应错误、坏摘要不发 HTTP、快照清理；共享故障测试覆盖非法路径/头/字段、预取消、错误 owner/方向与迟到进度、单终态、stubborn native dispose、错误结果摘要。测试 harness 不等于移动原生运行。src/tests 严格 tsc；Android `:app:compileReleaseKotlin -PreactNativeArchitectures=arm64-v8a -PfoundationInternalHost=true` 使用 JDK17 编译通过。iOS 本批按分工仅源码检查，完整构建与 A/I 上传/取消/进度设备证据由主 agent 验收。

边界：此实现是前台会话上传，不是系统后台续传/断点续传；强杀后私有快照由操作系统临时目录/缓存清理，未声明持久任务恢复。Harmony 同步采用协议；其流式 raw 能力若底层缺失必须显式说明，不可用 JS 全量文件模拟已完成。C12 尚需真实三端用户路径验收，不因共享测试或单独 Kotlin 编译即标整项完成。

并行整合记录：首轮 Kotlin compileReleaseKotlin 成功（11 s）；补充空下载终点事件后的末次整包编译，被其它 agent 同时修改的 `FoundationBootLedger.kt:82 O_DIRECTORY` 和 `MainActivity.kt:23 String?` 错误阻挡，FoundationNetworkModule 无报错。已同步主 agent 修复后统一复编，不能把首次成功当最终整个工作区已通过。

### 9700 真传输诊断与 TLS 分类

新增 `packages/tooling/transfer-diagnostic-server.mjs`：`node packages/tooling/transfer-diagnostic-server.mjs --tls` 启动 loopback 9700 HTTP，另以一次性自签证书启动 9701 HTTPS（仅测试，不更改系统信任）；无 `--tls` 时不启 HTTPS。不记录请求 URL、header 或 token。支持可复现 8/16 MiB pattern/hash metadata、慢下载、半途断流、raw/multipart 流式 SHA/字段回执、慢上传读取、302 不跟随探针、大 response、按 run 隔离计数；最多保留 100 个 run。TLS 私钥仅本机临时文件，正常退出清理。

`TransferDiagnostics` 为内部宿主自动探针组件；root 注册组件并为 Android reverse 9700/9701，A/I 统一 build/install。它实际调用 native 下载到受控 staging，再原生 inspect、上传 raw/multipart；检查 HTTP 回执、至少两条进度、大小/摘要失败没有 HTTP、取消单终态、终态后无归属事件、断流/取消无 staging 残留、302 未跟随和 response 上限。可选自签 TLS 要返回 `tls`。状态按真实断言显示 verified 或 failed(阶段)，不写死成功。组件不具备 private upload cache 枚举接口，因此明确显示 `snapshot cleanup not observable`，由 root 从设备沙箱核验；这不冒充已完成快照验收。

公共 NetworkErrorCode 新增 `tls`，Android SSLException/certificate cause、iOS NSURLError -1206..-1200、Harmony E_TLS 统一映射。默认重试仅 connection，因此 TLS 不重试；新增三类 SDK E_TLS 回归，其中 GET 配置 3 次重试仍仅调用一次 native。network + native-network **47 项测试通过**。独立服务已真 HTTP 验证 8 MiB pattern/hash、raw 字节与 multipart 字段回执。iOS仍待主 agent统一构建及真原生 TLS 证据。

最终整合复验：修复其它并行文件后，Android compileReleaseKotlin **BUILD SUCCESSFUL 10s**，完整 app tsc 通过。9700 独立服务真实 HTTP 已验证；追加 `--tls` CLI 自测因主 agent 已占用 9700 而未启动，未停止其服务，已请主 agent 重启带 --tls 获取原生证据，不将此尝试记作 TLS 实测通过。

### 2026-10-14 主agent真实宿主验收

双端最终内部Release完整编译并安装通过，9700/9701真实服务在模拟器中调用原生transport。Android/iOS各22项断言全部通过，包括8MiB文件下载/inspect、raw/multipart回执和进度、坏摘要/大小不发HTTP、302不跟随、response上限、取消/断流清理、自签HTTPS返回tls、终态后无late progress。原生OS沙箱分别检查`foundation-uploads`与`foundation-upload-*.body`，残留为0；页面原有“snapshot cleanup not observable”只是组件接口范围，OS证据另外保存。

证据：[Android真实结果](../../artifacts/p1-batch8-android-transfer/report.json)、[iOS真实结果](../../artifacts/p1-batch8-ios-transfer/report.json)、[OS快照检查](../../artifacts/p1-batch8-upload-cleanup.json)、[最终Android构建](../../artifacts/p1-batch8-android-release.log)、[最终iOS构建](../../artifacts/p1-batch8-ios-release.log)。三端网络状态、后台/强杀恢复、真机和鸿蒙设备门禁仍待，未将C12整项结项。
