# C13 · Android/iOS 受控图片 producer 与账户缓存

核验日期：2026-10-13。实现及接口已冻结；本报告的编译/单测通过不代表第16节三端宿主验收完成。root 负责最终 Release 构建、设备截图、进程重启和 OS 内存/目录证据；鸿蒙 adapter、两业务模块接入和 SVG 专项仍属于整体验收清单。

## 已实现的统一入口

`packages/foundation-image/src/controlled.ts` 的 `ScopedImageLoader` 与 `src/native.ts` 的 `createScopedNativeImageLoader({moduleId,sessionId})` 是账户图片入口。RN `FoundationImage` 接受 `{kind:'remote'|'asset'|'file',...}` 受控 source，私有图片使用 native token view。普通 RN Image URI 路径仍只供公开图片；传 `privacy='private'` 与普通 URI 会明确拒绝。私有 URI、授权头、文件缓存路径不出现在 producer 返回值或 native view props。

```ts
const loader = createScopedNativeImageLoader({moduleId, sessionId});
await loader.setAccount({appId, environment, accountId, generation});
const job = loader.load({
  source: {kind:'remote', uri: fullURLWithQuery, headers, authorizationIdentity},
  privacy:'private', cachePolicy:'default', width:128, height:128,
}, moduleScope);
const {token, binding, width, height, cache, durationMs} = await job.promise;
job.cancel();
await loader.release(token);
```

`accountId` 必须是宿主派生的完整隔离身份，且结合 appId/environment；不能只传裸用户名。generation 由 SessionManager 的单调会话代次提供，禁止业务自行用时间戳制造超大代次。严格升代变更账户/授权上下文；相同代次只允许完全相同账户元组的幂等初始化。跨账户旧任务立即取消，晚到 token 释放，旧 view 在主线程清空。返回仅包括随机 token、实际解码尺寸、命中层和耗时。

`load` 返回 `{promise,cancel}`；`preload` 返回相同任务结构并自动释放显示 token；`query` 返回 `{cache:'memory'|'disk'|'none'}`；`clearAccount` 与 `clearPublic` 只作用对应缓存范围。ModuleScope abort/退出取消任务并隐藏已加载 view。组件支持尺寸、cover/contain/stretch/center、圆角、placeholder、失败 UI、无障碍描述，默认最多2次手动重试。`loaded` 表示 producer 完成解码；尚无 native view `onLoad` 事件，真实显示以 native tokenView + 双端截图核对。

## Native binding v1

`NativeModules.FoundationImage.protocolVersion=1`；公开 methods：

| 方法 | 输入 / 返回 |
| --- | --- |
| setAccount | `{appId,environment,accountId:string\|null,generation}` |
| load | `{protocolVersion,requestId,moduleId,sessionId,appId,environment,accountId,accountGeneration,source,privacy,width,height,cachePolicy}` → `{token,width,height,cache,durationMs}` |
| cancel | `{requestId,moduleId,sessionId}` → boolean |
| query | load descriptor 去除requestId → `{cache}` |
| clear | `{scope:'account'\|'public',moduleId,sessionId,...accountScope}`；account scope必须匹配当前代次 |
| release | `{token,moduleId,sessionId}`；跨 owner 拒绝 |
| getAccount | 当前完整scope/generation，供宿主初始化/内部诊断 |
| inspectCaches | 聚合 private/public files+bytes、memoryEntries/Bytes、grants、leasedBytes、active；不返回路径/文件名/请求头 |
| inspectToken | 完整 token binding → `{valid}`，相同访问门禁用于实际 native view |

`FoundationImageView` 只收 binding `{token,moduleId,sessionId,appId,environment,accountId,accountGeneration}` 和 resizeMode。Android `FoundationImageTokenView` 与 iOS `FoundationImageTokenView` 可由原生页面直接复用；使用同一 producer 的 load/cancel/query/clear/release，不能另外加载私有 URI。Android host 已有 RN application context 时用 `FoundationImageModule`；同 app native 页面也可用共享 `FoundationImageStore.forContext`。iOS `FoundationImage.h` 声明 producer methods 与 TokenView，页面从实际 producer 回调建立 binding、退出释放 token。native token view 对 owner/account/generation 不匹配显示空白，不能靠只换 JS props 假设已安全。

root 已负责 Android Package 与 iOS .mm 工程注册，本子任务未改 MainApplication/pbxproj。Android fixture asset 实际为 `res/drawable/splash_icon.png`；iOS 为 `SplashIcon` xcasset。

## 缓存、身份和限制

私有 default/refresh/cache-only 支持真正自建盘缓存；memory-only 从不读写图片盘文件、独立于默认缓存 key，传输也禁用系统 HTTP 缓存、Cookie 和 credential storage。响应 `Cache-Control: no-store` 被尊重：不写自建盘，不提供 reusable memory/query 命中；解码数据仅为有效 view token 持有，最后 token release 清除 transient entry。私有 no-store 不等于把所有私有 default 静默变成 memory-only。

key 含 app、environment、完整账户scope、privacy、authorizationIdentity、完整URL及query、目标物理尺寸、源类型和仅内存策略标记，并把规范化实际授权头摘要计入身份。raw URL/headers 只在请求内存里，盘上仅有 SHA 文件名和从解码 bitmap 转码得到的 PNG；不会落原图凭证/元数据。generation 是请求与视图授权门禁，不进入持久key，使新进程同完整账户和授权身份可读取尚未过期的私有盘；进程内升代/切换仍删除旧账户盘、取消任务、清私有内存和token。退出登录传 accountId=null+下一代次，只清旧账户。公共图和 foundation module 制品不受账户清理影响。

- 仅静态 PNG/JPEG；APNG、多帧、SVG、其他格式明确不在该 producer capability 内。SVG 继续走既有 react-native-svg 路径并单独验收。
- encoded ≤8MiB；原图每边≤32768，像素≤33,554,432；目标每边1..2048，解码≤4,194,304像素、单bitmap≤16MiB。Android bounds预读/采样及 JPEG orientation；iOS ImageIO metadata检查和带transform的thumbnail。
- producer LRU 总解码缓存≤32MiB，包含有效 token 对应的 Entry；最多64个 token。refresh 同 key 先使旧 Entry 的所有 grants 失效，LRU淘汰也会取消对应 grants 并清 native view。Android leasedBytes 用 IdentityHashMap<Entry>，iOS用 NSHashTable object-pointer personality，避免按key漏算不同对象。token不是绕过LRU的无限 pin；上限不足时旧图明确失效。
- 32MiB是 producer 缓存预算，不是应用 RSS 承诺。并发传输、临时编码/解码、系统 asset 缓存、native view 主线程释放会产生额外峰值。需要真实 OS RSS/连续滚动证据。
- 最多4个物理请求；Android2 worker及有界队列，取消移除未执行job；iOS live任务取消后仍统计physical work，直到 NSURLSession completion 清理，避免取消循环制造无限网络任务。
- public/private盘各≤64MiB，LRU由实际读取mtime排序，5分钟闲置TTL；磁盘读取touchmtime，内存5分钟固定TTL。仅缓存不存在/过期明确E_IMAGE_CACHE_MISS。写入用受控`.incoming-UUID`、fsync、同目录原子rename；启动只恢复本provider已知 incoming，不遍历删除业务/module文件。盘清理失败返回E_IMAGE_CLEAR；淘汰失败不假装达到配额。
- file只允许foundation/staging受控handle，拒绝越界与symlink；本批本地asset/file只有公开导入，私有任意文件URI不接受。remote只允许HTTPS及loopback测试HTTP，禁止携带URLuserinfo/fragment；禁止重定向自动转发授权。公共source不能携带Authorization/Cookie。

平台实现没有新增图片库依赖；Android使用平台 BitmapFactory 的 bounds/采样，遵循[官方大图解码说明](https://developer.android.com/topic/performance/graphics/load-bitmap)；iOS使用 ImageIO source metadata 和 transform thumbnail，依据[Apple ImageIO官方指南](https://developer.apple.com/library/archive/documentation/GraphicsImaging/Conceptual/ImageIOGuide/imageio_source/ikpg_source.html)。primary sources 于2026-10-13核验。Android传输复用已有OkHttp依赖但使用隔离、无cache/cookie的client；iOS使用ephemeral NSURLSession。

## 实际宿主诊断入口

root 将 `apps/mobile/src/foundation/ScopedImageDiagnostics.tsx` 挂内部 ModuleLab。默认导出，无必需props。该页面是内部假账户专用；不要与真实产品登录 SessionManager 并行运行。JSON/native边界用已有zod校验，不记录真实授权信息。

```sh
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node packages/foundation-image/diagnostic-server.mjs
adb reverse tcp:9428 tcp:9428
```

fixture仅监听127.0.0.1:9428，`IMAGE_DIAGNOSTIC_PORT`可调（改变端口须同步diagnostic BASE）；public蓝/A绿/B橙/variant-two紫，鉴权token是显式假数据。`/fixtures`提供真实public SHA/size；`/private-no-store.png`验证来源禁缓存，`/decoded-large.png`实际2048²，`/oversized.png`实际8000²合法PNG，不是伪造仅IHDR坏文件。`/corrupt`/`/missing`/delayMs用来验证失败与取消。`/stats`只聚合请求计数。

页面自动顺序执行并根据实际返回判定：先B cache-only、公开/asset/完整 native download+inspect 后file、A→B旧token失效+晚到取消、公共缓存保留、memory-only前后真实FS聚合、响应no-store、B clear后query none/cache-only miss、取消预加载、404/坏图/尺寸超限、4请求饱和第五busy及drain、保留B默认缓存种子、同key四次4MP refresh旧token失效和四不同4MP token预算、24尺寸循环耗时/缓存边界；最后展示五种真实 controlled FoundationImage 与404有界重试，旧A tokenView应为灰底。

首次冷启动B cache-only miss是观察项；运行到B种子完成后在5分钟TTL内杀进程并重启：**页面任何网络下载前**B cache-only必须回报disk。不能用reload页面所得memory冒充进程重启命中。最终展示的UI会按PixelRatio请求解码尺寸，和64物理像素probe是独立变换key。root需核对public/asset/file/B橙/memory紫/旧A空白实际截图，退出登录/公开清理/断网超时、两模块复用及native页面单独走相同入口。重启fixture进程以使用最新no-store/大图route，旧server不能用于本轮验收。

## 本轮已完成验证和第16节剩余门禁

2026-10-13：Node24 15/15通过（8既有图片测试、6controlled权限/取消/代次测试、1真实HTTP fixture）；package/mobile tsc通过；ScopedImageDiagnostics按app严格ESLint0错误，无blanket unsafe disable；Android `:app:compileDebugKotlin --offline` BUILD SUCCESSFUL；iOS .mm arm64模拟器clang语法检查通过。真实HTTP测试只证明fixture字节、SHA、鉴权、query差异、完整尺寸和断连，不把NodeHTTP当原生解码/显示证据。

第16节门禁仍由整项交付账本追踪：Android/iOS最终Release+真实UI/native页面+冷启动/清理OS证据、JPEG/旋转专项、网络断网/超时、列表快速复用和RSS门槛、两个业务RN模块复用、SVG专项，以及鸿蒙producer/原生页/设备适配。页面producer内部内存24循环/4MP测试是可复验入口，不替代机型/OS RSS记录，也不将本批实现宣布为C13全三端验收完成。

## 2026-10-14 主agent宿主验收

- [x] Android/iOS完整Release安装、每端18行producer诊断、public/asset/file/B-private/memory-only五类实际token view截图及旧A失效灰底。
- [x] 每端终止进程后，页面任何网络图片下载前cache-only回报disk；首次无缓存保持观察项。
- [x] memory-only/no-store盘目录不增加、clear后miss、4并发第五busy/取消drain、同key refresh旧租约失效、4×4MP cache与lease≤32MiB及24尺寸循环。
- [x] 修复重复requireNativeComponent导致的preinit fatal，复用唯一FoundationImageTokenView。真实第五张预览busy失败后，组件仅对E_IMAGE_BUSY自动120/240ms退避，与手动重试共用maxRetries上限；账户/退出/换源清定时器，非busy不自动轮询。实际组件renderer+真实loader8/8及最终双端五图loaded通过。
- [ ] 原生独立页面、两个业务模块复用、JPEG/旋转/SVG、快速列表/低内存/RSS完整阈值、三端真机门禁。Android当前OS内存仅为一次真实诊断结果，不是持续无增长结论。

证据：[Android五图](../../artifacts/p1-batch8-android-images/screen.png)、[iOS五图](../../artifacts/p1-batch8-ios-images/screen.png)、[Android冷disk](../../artifacts/p1-batch8-android-images-cold/report.json)、[iOS冷disk](../../artifacts/p1-batch8-ios-images-cold/report.json)、[组件8项](../../artifacts/p1-batch8-image-component-test.log)、[OS内存](../../artifacts/p1-batch8-android-images/memory.txt)。包先前15项测试包含在统一308项中，8项renderer单独执行，不重复计为设备用例。
