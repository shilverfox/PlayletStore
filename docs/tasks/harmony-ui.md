# 鸿蒙基础 UI、调试和图片能力（第五批）

基线：RNOH 0.84.4 / React Native 0.84.1，实际本机 Harmony SDK 6.1.1 API 24。以下是源码和无签名构建证据，**没有鸿蒙设备运行证据**。不得将 Android 模拟器截图替代本项验收。

## 调试宿主与二维码

新增 ArkTS `FoundationDebug` UI TurboModule，C++ 异步方法注册和 `pages/Scanner` 页面：

| 接口 | 行为 |
|---|---|
| getCapabilities() | internalHost / scan / reload / cameraPermission |
| scan({requestId,moduleId,sessionId}) | 系统 Camera 权限后进入原生扫码页，只返回二维码原始字符串 |
| cancel(owner + requestId) | owner 精确匹配，单终态取消 |
| cancelScope(owner) | 取消匹配作用域 |
| reload(owner + requestId) | 通过实际 RNOH devToolsController.reload 发起宿主重载，返回 accepted ACK |

`InternalBuild.ets` 默认 false；Native guard 同时要求 `BuildProfile.DEBUG`。`FOUNDATION_INTERNAL_DEBUG=1 apps/harmony/build-unsigned.sh` 只在 Debug 编译开启；脚本退出自动恢复源码 false。Release 即使传入 opt-in 仍生成 false。JS 无权覆盖此标志；非内部包 scan/cancel/reload 拒绝 E_NOT_INTERNAL。

扫码使用公开 OHPM `@ohos/zxing` **2.1.2**（Apache-2.0），其 CameraView / CameraService 调用系统 Camera；没有使用专有 ScanKit。已核对实际发布包接口，不照搬 GitCode 尚未发布的 2.1.5 ScannerPreview。包及传递依赖许可证保留在 OHPM 制品中。仓库需通过锁文件安装，不复制删改第三方许可。

原生检查相机权限、无相机、重复请求、owner、单个活跃扫描；取消、页面退出、Ability 后台及 60 秒超时结算请求。Scanner 没有原生会话时不创建 CameraView。RNOH 实例销毁只取消自己持有的扫描。二维码**不会直接下载或执行**，由共享调试 session 解析器验证来源、兼容及 TTL 后决定后续加载。

限制：ZXing 2.1.2 摄像头失败没有完整上层错误回调，部分失败通过超时暴露；相机选择、旋转、权限弹窗与背景切换、二维码识别、album picker、重载后的新 realm 均待真实设备验收。reload 返回值只是命令接受，不表示新 bundle 已执行。

## 图片 provider

`FoundationImage` 注册为 ArkTS UI TurboModule；RN 现有 Image 仍负责渲染。新增统一接口：

```ts
resolve({requestId,moduleId,sessionId,url,policy:'public'|'private',
         accountScope?,headers?,maxBytes?})
  => {uri,width,height,cached}
cancel({requestId,moduleId,sessionId}) => boolean
cancelScope({moduleId,sessionId}) => number
clearPrivate(accountScope) => void
clearPublic() => void
```

默认 10 MiB，上限 32 MiB；原生 ImageSource 读取图像信息，限制每边 16384、总像素 3200 万。只允许 HTTPS，Debug 内部 guard 开启时可访问 HTTP localhost/127.0.0.1；禁止重定向（因此要求 API 23+），公共策略拒绝 Authorization/Cookie/Proxy-Authorization。私有策略必须提供受限账户名。

公共与私有各自缓存目录；私有按 accountScope 分目录。请求显式关闭系统 HTTP 缓存，带鉴权请求不进入 RNOH 自带 URI 公共网络缓存。URL 与请求头摘要作缓存键，原生写入临时文件并 fsync，验证尺寸后 rename。返回真实 file URI；调用者退出账户时必须 clearPrivate，并清掉自己的 RN Image 引用。clear 会取消该 provider 的对应活跃请求，阻止请求完成后重新写回。取消及销毁支持单终态。

边界：缓存是 app 沙箱中的图片文件，**不承诺图片加密存储**；不复用安全凭证存储。已补目录级 payload 总额 LRU 和过期策略（下述补充）；不跨账户聚合淘汰。清理磁盘不能保证已解码的 RN Image 内存立即清除；账户退出时需销毁相应 UI。当前原生缓冲最多 32 MiB，未实现流式图片解码；未证明动图/异常图片/低内存运行表现。不能把“provider 可编译”称为私有图片整链路验收通过。

## 模块文件事务补齐

FoundationFiles 增加 listChildren、acquireModuleLock(name,timeoutMs)、releaseModuleLock(token)。实际使用 SDK `fs.File.tryLock(true)` / `unlock()` 的排他 OS 文件锁，轮询等待有超时；fd 持有到 token 释放，实例销毁关闭。锁文件位于受控文件 root 之外的专用私有目录，不删除锁 inode。没有用 JS boolean 冒充跨进程锁。

对齐共享 NativeModuleStorage 的 staging→installed、installed→quarantine、quarantine→installed 恢复路径；目标存在仍拒绝。支持 journals JSON 原子写和删除，installed 指定 signed-artifact.json 元数据原子替换。segment 可首位下划线（Re.Pack chunk 文件），namespace/账户命名规则不放宽。原生路径仍拒绝穿越、符号链接。

跨进程锁争用、崩溃释放、掉电恢复/fsync、存储空间不足和 rename 竞态待设备/进程级测试。rename 的“不覆盖”依赖调用方持有统一 OS 锁和目标预检，没有宣称内核 rename-no-replace 原语。

## 可复验命令及证据

```sh
npm --prefix apps/harmony ci
npm --prefix apps/harmony run bundle
apps/harmony/build-unsigned.sh
FOUNDATION_INTERNAL_DEBUG=1 apps/harmony/build-unsigned.sh
FOUNDATION_INTERNAL_DEBUG=1 FOUNDATION_BUILD_MODE=release apps/harmony/build-unsigned.sh
python3 apps/harmony/verify-artifact.py
```

使用本机 DevEco 自带工具，不自动升级 SDK。Node 路径按 README 配置。

- `research/harmony/h06-debug-build.log`：默认关闭 Debug，BUILD SUCCESSFUL 15.789 s。
- `research/harmony/h06-debug-internal-build.log`：内部 opt-in Debug，BUILD SUCCESSFUL 14.157 s。
- `research/harmony/h06-debug-release-guard-build.log`：release + opt-in，实际 internal=false，BUILD SUCCESSFUL 1 min 46.641 s。
- `research/harmony/zxing-registry.log`：真实已发布包信息。
- `research/harmony/h06-image-build.log`、`h06-image-build-fixed.log`：保留首次真实编译失败，不伪造成功。
- 图片/OS 锁联合构建 `research/harmony/h06-image-build-verified.log` 成功 44.224 s；最终 namespace 对齐与 RN Image 诊断入口更新后，`research/harmony/h06-ui-build-final.log` 成功 13.883 s。
- `research/harmony/h06-ui-hap.json` 与 `h06-ui-modules-hap.json` 为最终 HAP/共享 base+A+B 资源核验；`h06-ui-hdc.log` 仍为 `[Empty]`。
- NativeDiagnostics 页面增加 Debug 能力查询、扫描、重载、私有图片 resolve 和 OS 锁争用检查按钮；这些是手动诊断入口，未点击执行不得记 device pass。

API 依据来自安装 SDK 的 `@ohos.file.fs.d.ts`、`@ohos.multimedia.image.d.ts`、`@ohos.net.http.d.ts`，RNOH HAR 内 `DevToolsController` 与 `UITurboModuleContext` 实源，以及 OHPM 2.1.2 CameraView/MyStorage 实源。后续设备验收优先覆盖两账户同 URL 不串图、鉴权失败、撤销会话取消、图片超限、缓存清理竞态、摄像头拒绝/后台/取消以及 Release 不可启动调试功能。


## 图片缓存容量/过期补充（同源策略测试 + 构建验收）

默认公共目录 payload 上限 **128 MiB / 7 天**；每个私有账户目录 **64 MiB / 24 小时**。TTL 从成功下载时间计算，命中只更新持久化 accessedAt，不续期 createdAt。每次 resolve 和成功提交前清理过期项，再按 accessedAt 从旧到新淘汰。全部扫描/删除严格限制于已验证的 public 或指定 private-account 目录，不遍历其他账户。没有全账户共用的 64 MiB 配额，也不会因账户 A 超额清理账户 B。

元数据为受控摘要文件旁 `.meta`，写临时文件、fsync、rename；缺失/损坏/未来时间的元数据失效，旧无元数据缓存按 miss 回收。完成下载后提交前预算校验；活跃 reader 的目标文件受保护，如果受保护容量导致无法容纳新图，拒绝提交而非越过预算。进行中的 `.partial` 受保护，完成、取消或失败后清理；上次进程退出遗留的非活跃临时文件在下次目录维护时回收。

策略调用没有中间 await，单 UI 线程中校验/淘汰/rename 连续执行；同进程 RNOH 多实例共享活跃请求观察列表。clearPrivate 只取消指定账户的活跃请求并删除该目录，其他账户继续工作；取消后的 async decode/fetch 不得重新提交。尚未支持多个 OS 进程同时维护同一图片目录，不能宣称跨进程缓存事务安全。

容量是已提交图片 payload 的预算；元数据与临时下载文件不计入该数值，临时占用受每实例最多 16 个请求、单请求最多 32 MiB 限制。无需 JS 扫描或 base64 传图。TTL 为访问/提交时的惰性过期，不是后台定时删除；无访问的旧文件可保留到下次维护或显式 clear。清理缓存可能使已返回 file URI 失效，调用方应在展示失败时重新 resolve；不等同于持久媒体存储。

独立复验使用 Node 22.13+ 的 stripTypeScriptTypes，直接执行 provider 导入的 **同一份 ImageCachePolicy.ets**，没有复制策略实现：

```sh
node apps/harmony/harmony/entry/src/test/image-cache-policy.test.cjs
apps/harmony/build-unsigned.sh
```

测试覆盖默认配额/TTL、TTL 边界、LRU 顺序、最近读取、保护项不被淘汰、容量不足拒绝、损坏和未来时间元数据，以及 100 组库存不变量。此测试验证纯淘汰策略，不冒充 Harmony file API、权限隔离、取消时序或真实设备图片加载测试。文件系统/扫码/重载的设备验收仍待设备，hdc 上次探测为空。

本次最终编译日志 `/tmp/harmony-image-lru-verified-build.log`：**BUILD SUCCESSFUL 14.373 s**。最终 HAP 73,193,942 bytes，SHA256 `a863cc4ac8a9a83b07426f3df18be3797d1647df44bdc3e3983b9d4db361b2c3`，验证脚本确认 arm64-v8a/x86_64 和 embeddedBundle；signed=false、deviceRun=false。同源策略测试再次 PASS，实际 `hdc list targets` 仍 `[Empty]`。
