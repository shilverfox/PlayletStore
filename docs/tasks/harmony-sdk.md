# H06 鸿蒙基础原生 provider（第四批）

日期：2026-10-13。开发 harmony_baseline；范围仅 apps/harmony、research/harmony 与本报告。**源码和无签名构建证据，不等于设备功能验收。**

## 已实现（第四批历史，最新安全存储见第六批）

采用 RNOH0.84.4 实际 `UITurboModule` / `RNOHPackage`、C++ `ArkTSTurboModule` / `ARK_ASYNC_METHOD_METADATA` 注册 FoundationNetwork、FoundationFiles、FoundationSecurity。双侧都注册，未用Android桥接替代。两个宿主页开启 `ENABLE_PROMISE_REJECT_ERROR_OBJECT`，保留原生Promise错误code；该开关来自安装HAR中ArkTSTurboModule.cpp实际实现。

| 模块 | 本批实现 | 限制 / 未完成 |
| --- | --- | --- |
| FoundationNetwork | request、cancel、cancelScope；请求ID历史拒重、owner检查、64个并发上限、销毁取消、一次settled终态；原生HTTP字节响应、UTF8严格解码、8MiB上限、禁缓存、超时与错误映射 | 使用API23才提供的maxRedirects禁止重定向，因此低于API23明确拒绝。已补流式download（见下方第五批），取消/落盘仍待设备验收。设备上的取消竞态/错误透传尚未验证 |
| FoundationFiles | 相对路径沙盒、逐级lstat拒绝符号链接、NOFOLLOW打开、Base64小文件1MiB、fsync、rename提交、列表/剩余空间 | UI线程受限小文件操作；list深度16/文件数量10000门槛；写入检查与CREATE之间尚无跨进程独占保证。原子rename、低磁盘、并发、断电恢复未实测，不标C08完成 |
| FoundationSecurity | 系统Asset加密存储read/write/delete；SHA256命名空间别名；锁屏DEVICE_UNLOCKED；空值封装；ECC256/SHA256校验入口；受控文件分块SHA256 | Asset限制1024字节，扣除版本标记后本实现值最大1023 UTF8字节，超限E_STORAGE；**尚不满足公共64KiB目标**，需HUKS密钥+认证加密文件方案。inspectFile限256MiB。验签DER/SPKI正反例、锁屏/重启行为均未运行 |

RN `NativeDiagnostics.js` 提供手动按钮：原生请求/取消、文件写入→提交→读取→SHA256→越界拒绝→清理、Asset读写删除。按钮未自动执行外部请求，界面初始显示未执行；网络地址可输入。凭证测试只使用公开非秘密probe值，不打印真实凭证。

## 真实构建过程

- 原始构建 `h06-native-build.log` 因两处ArkTS自定义Error结构类型约束失败，已修正为明确FoundationError类型。
- `h06-native-build-fixed.log` 构建通过（14.065s），后续继续补齐错误映射和边界。
- 最终 `h06-native-build-verified.log` 构建成功（14.194s）；RN JS诊断bundle日志 `h06-bundle.log`。
- 本机工具链沿用H02：RNOH/CLI0.84.4、RN0.84.1、React19.2.3、API24 Beta1、DevEco JBR21；没有下载SDK或改全局环境。

复验：

```sh
cd apps/harmony
npm ci
npm run bundle
./build-unsigned.sh
python3 verify-artifact.py
```

已有H04拆分包是另一个实验入口；本批诊断页在单bundle EntryAbility，未把SDK调用测试伪装成H04运行。

## 设备与模拟器证据

`hdc list targets` 仍 `[Empty]`。本机存在Pura90等模拟器配置，但 `Emulator -imageList -downloaded true` 返回 `No images matching the criteria were found.`。保留 `research/harmony/h06-emulator-list.log`、`h06-emulator-images.log`；没有下载系统镜像，没有启动设备，也没有安装、截图或点击通过证据。可重新运行 `probe-environment.py`。

## API来源与后续条件

- RNOH安装HAR：`RNOH/TurboModule.ts`、`RNOH/RNOHContext.ts`、`RNOH/ArkTSTurboModule.h/.cpp`；C++和ArkTS注册参考固定上游 using_turboModule 示例。
- 本机官方SDK声明：`@ohos.net.http.d.ts`（maxLimit、maxRedirects、destroy）、`@ohos.file.fs.d.ts` / statvfs（lstat、NOFOLLOW、rename/fsync）、`@ohos.security.asset.d.ts`、`@ohos.security.cryptoFramework.d.ts`。
- [华为Asset资产更新说明](https://developer.huawei.com/consumer/cn/doc/doccenter-capabilities/asset-native-update) 明确SECRET为1–1024字节，别名不是秘密存储；本实现别名仅含命名空间与key的摘要，凭证只传SECRET。

下一步必须完成网络测试服务器与取消/超时/重定向/限流/超限用例、文件不存在/符号链接/并发/低磁盘/原子替换用例、固定ECDSA向量及篡改反例、安全存储锁屏/重启/清除/64KiB方案。设备不可用时这些项保持未验收，H06整体不能完成。


## 第五批：模块存储元数据与流式下载

已按 `packages/foundation-module-runtime/src/native-storage.ts` 对齐原生方法：

- FoundationFiles.mkdir / removeTree 仅接受staging前缀，mkdir目标存在拒绝；removeTree逐级检查路径和符号链接。
- moveDirectory仅staging→installed，同一沙盒文件系统rename，目的目录存在拒绝；目标父目录自动创建，提交后同步源/目标父目录。没有复制后删除降级。该不覆盖检查在UI线程当前进程顺序执行；**尚未提供内核级跨进程rename-no-replace保障**，不能宣称跨进程竞态通过。
- readText不存在返回null，严格UTF8/1MiB；writeTextAtomic只允许pointers或staging，唯一同目录暂存文件→fsync→rename→父目录fsync。
- fileUrl返回受控真实沙盒文件URL；实际RNOH加载该URL仍需设备验证。
- inspectFile在FoundationFiles及FoundationSecurity均提供，64KiB分块计算SHA256，受256MiB上限；Security.sha256提供UTF8文本摘要（1MiB限额）。
- FoundationNetwork.download使用系统 `requestInStream` / dataReceive直接写原生文件并同步增量SHA256，不把文件转JS Base64。目的必须staging，使用UUID.partial，expectedSize/maxBytes均校验（最大256MiB），拒绝非2xx及实际大小不符，成功fsync+rename后返回requestId/handle/size/sha256。取消和dispose复用owner/单终态表，关闭句柄并清理partial。
- API声明确认read/write offset相对于当前文件游标；本次去除先前显式累计offset，避免多块读取跳过数据。该修正经过编译，仍需大文件设备回归。

诊断页新增metadata和恰好5字节下载按钮；需要手工配置测试服务器地址，未自动外联或声称按钮通过。

真实构建：`h06-storage-download-final.log` **BUILD SUCCESSFUL 14.782秒**，JS构建 `h06-storage-download-bundle.log` 成功，最终制品记录 `h06-storage-download-hap.json`。工具链没有变化，没有安装镜像/SDK，仍无设备功能证据。安全存储1023字节限制保持，64KiB任务仍未完成。


## 第六批：HUKS AES256-GCM 64 KiB 安全存储

当前FoundationSecurity.read/write/delete已改接HuksCredentialStore，取代第四批Asset限1023B provider。支持UTF8长度0..65536B；namespace/key仍限定原正则，不随文件名规则放宽。

- 每namespace/key派生独立SHA256别名，HUKS生成持久AES256密钥；代码无密钥导出API，也不把密钥保存到普通文件。
- 每次写用CryptoFramework安全随机12字节nonce，AES-GCM/NoPadding，AAD绑定记录别名及格式版本。密文最后16字节作为验证tag，依据官方GCM示例；损坏/跨记录替换/缺密钥均报E_STORAGE，不回退明文或旧Asset值。
- 密文封装放在独立 `filesDir/foundation-secure`，普通FoundationFiles根不可访问；唯一临时文件→fsync→rename→目录fsync，异常清理临时文件。原子替换不等于已通过断电实测。
- 同进程静态队列串行多实例读写；不声称提供跨进程同步。删除持久文件、同步目录并删除对应HUKS密钥；删除失败抛错。
- JSON记录仅存版本/nonce/密文；空字符串用加密的一字节格式标记处理。旧Asset版本只用于前批测试，没有自动迁移逻辑；若需保留真实存量数据必须另建迁移任务。
- HUKS存储/会话策略按当前SDK可编译接口实现；设备硬件保护等级、锁屏访问行为、重启恢复、65KiB附近服务限制及认证tag反例仍未运行，不宣称已达到设备安全验收。

官方依据：[OpenHarmony HUKS加解密ArkTS示例](https://github.com/openharmony/docs/blob/master/en/application-dev/security/UniversalKeystoreKit/huks-encryption-decryption-arkts.md)（下载快照 `research/harmony/huks-official-example.md`）及本机 `@ohos.security.huks.d.ts`。示例GCM加密输出末16字节用于解密AE_TAG；本项目使用256位密钥及随机nonce，不复制示例固定数据。官方说明超过100K才需要分段，本批最大明文65537B含格式标记。

RN诊断按钮包含0、1024、65536B写读、65537B拒绝、删除检查，但均为**待设备执行代码**。

构建记录：第一次 `h06-huks-build.log` 因ArkTS不支持构造器参数声明字段失败，已改显式字段；`h06-huks-build-fixed.log` **BUILD SUCCESSFUL13.615秒**。bundle日志 `h06-huks-bundle.log`，HAP记录 `h06-huks-hap.json`。无设备/镜像变化。

同时修复FoundationFiles路径段首位支持下划线：`[A-Za-z0-9_][A-Za-z0-9._-]*`，download/fileUrl/inspect均经同一target校验，因此能接受Re.Pack的`__federation_expose_App.chunk.bundle`；安全存储namespace/key正则保持不变。

## 第八批：C12 原生流式上传、传输进度（2026-10-13）

已实现 `FoundationNetwork.upload` 并在 C++ TurboModule 注册：raw / multipart，POST/PUT/PATCH；与共享 SDK 的 protocolVersion/requestId/taskId/moduleId/sessionId/sourceHandle/expectedSize/expectedSha256/maxBytes/maxResponseBytes/headers/body 契约一致。原始文件 size/hash 返回，进度是完整 HTTP body 字节（multipart 包含边界与 fields）。上限 512 MiB；FoundationFiles.inspectFile 同步提高到 512 MiB。响应上限 8 MiB；fields ≤32 个且值 UTF-8 合计≤65536 B；字段名/文件名 ASCII `[A-Za-z0-9_.-]{1,128}`；禁止 caller 覆盖 Content-Type/Content-Length/Transfer-Encoding。

路径先经既有 FoundationFiles.target 检查，只接受 staging 受控句柄。UploadSnapshot 用 NOFOLLOW 打开源文件，每次最多 64 KiB 读取、增量 SHA-256、写入应用私有 `filesDir/foundation-upload/<随机UUID>.body`，每块让出事件循环允许取消；源文件长度、最终 SHA 与预期不符均不发送。multipart 文本和边界也写入该私有快照，普通 RN Files API 根目录无法访问此目录。快照完成且 fsync 后 NAPI 只接已经校验的 fd，dup 后由 libcurl read callback 分块读取；不通过 JS Base64 或整文件 ArrayBuffer 传输。取消、异常及完成关闭/删除私有临时文件；进程被杀遗留快照的启动清扫仍是独立待验/补项，没有宣称它已实现。

### SDK 证据与开源依赖选择

本机 API24 `@ohos.net.http.d.ts` 的 MultiFormData.filePath 能流式 multipart，但 extraData 仅 string/Object/ArrayBuffer，缺 raw 文件流入口；`@ohos.request` upload 强制 multipart 且方法有限。NDK net_http 的实际头文件也没有原始请求体读取回调。HMS RemoteCommunicationKit 有 UploadFromFile/Stream，但本次没有引入 HMS 专有运行依赖。参考 [OpenHarmony 官方 HTTP 声明](https://github.com/openharmony/docs/blob/master/en/application-dev/reference/apis-network-kit/js-apis-http.md)。

选择独立 `libfoundation_upload.so`，两个 ABI 均真实静态链接开源 curl + Mbed TLS。固定来源、完整 SHA、尺寸见 `apps/harmony/native-deps/sources.json`，许可证归档于 licenses/ 并保留原始源文件许可证：

| 依赖 | 固定版本/快照 | 来源与许可 | 下载尺寸 |
| --- | --- | --- | --- |
| curl | 8.22.0 | [官方源码](https://curl.se/download/curl-8.22.0.tar.xz)，curl/MIT 式许可 | 2,953,092 B |
| Mbed TLS | 3.6.7 LTS | [官方完整发行包](https://github.com/Mbed-TLS/mbedtls/releases/tag/mbedtls-3.6.7)，选择 Apache-2.0（保留上游双许可原文） | 5,473,689 B |
| CA bundle | Mozilla 2026-09-25 | [curl CA 提取](https://curl.se/docs/caextract.html)，MPL-2.0 | 188,900 B |

源码展开约83 MiB；HAP 中上传库 arm64 2,783,440 B、x86_64 2,611,200 B。CMake 对两个源码压缩包和 CA 的固定 SHA fail-closed 检查，构建过程中不联网下载。完整 native-deps 输入及 entry manifest 纳入 runtime-baseline，不能用旧第七批指纹。

传输限制：HTTPS 校验证书链与 hostname；只在原生 BuildProfile.DEBUG + FOUNDATION_INTERNAL_HOST 开启时允许 127.0.0.1/localhost/::1 HTTP；禁重定向、禁隐式代理、无自动重试。15s 连接超时/60s 传输超时，业务统一超时可主动 cancel。CA 为明确固定的 Mozilla 快照，未声称继承系统用户证书、企业代理或 certificate pinning；更新 CA 要重新构建并更新指纹。

### 进度和所有权

upload/download 均发 `FoundationNetworkProgress {requestId,moduleId,sessionId,direction,transferredBytes,totalBytes}`。同源 TransferProgressGate 按100ms节流，终点可立即发送，进度不可倒退/重复，settled 后拒绝事件。upload 轮询真实 libcurl xferinfo 原子计数，HTTP 早期响应不会虚构已经上传完整 body；下载以已实际写入的字节统计。cancel/cancelScope/销毁复用已有 owner 精确匹配和 active/recent ID 单终态逻辑；native worker 被标记取消，JS 终态后不再发进度。原生 TLS 失败为 E_TLS，不放宽证书校验。

### 验收与边界

- `sh apps/harmony/tooling/test-upload-host.sh`：同一 Upload.cpp 编译为 macOS NAPI + 主机 libcurl；实际 ArkTS provider/snapshot/policy 转译，真实本地 HTTP/HTTPS、真实文件系统。通过 raw/multipart 内容、PATCH、SHA/size/fields/response 上限、UTF-8拒绝、staging/path/headers 校验、源文件复制中被修改拒绝、302不跟随、自签TLS拒绝、生产HTTP guard、下载实际落盘/进度、取消复制、中途原生上传取消、owner/cancelScope、销毁及无终态后事件、私有快照清理。主机测试并不等于鸿蒙设备 TLS/RNOH/传输运行验收。
- 原生 SDK 双ABI最终内部 HAP `BUILD SUCCESSFUL 15.382s`，日志 `.debug-fixture-v2/internal-hap.log`；前期修复 fs.OpenMode 无 EXCL 声明、Mbed TLS C 编译把 SDK 未使用 gcc-toolchain 参数警告作为错误的问题，没有伪造通过。
- 既有 controller/plan 契约回归通过；runtime-baseline 测试通过。
- `verify-debug-fixture.cjs .debug-fixture-v2` 与 `debug-fixture.test.cjs .debug-fixture-v2` 通过；HAP 的可信 config/base/A/B 精确字节比较、manifest 全文件摘要、真实 P-256 验签与5类篡改拒绝通过。
- hdc 仍 `[Empty]`，deviceGate=false。没有扫码、网络弱网/后台切换、真实系统 fd 或真实 Mbed TLS 设备矩阵通过记录。网络状态通知、后台续传不属于本批已完成项。

### 替换第七批旧调试制品

当前交付使用 `apps/harmony/.debug-fixture-v2`（v1 仅保留历史制品，不能代表当前源码）：

- runtimeId：`harmony:sha256:0909502f2bd9f37154b8261669afd2b072979bb6c10151e238120a72d5a0412e`
- basePackageFingerprint：`c37ce5b96a505191345cd95230d3ee07b2db860ef8bd0b29fe3f1ed2bf5f9057`
- artifactId：`sha256:301270854c83ac99bbf9f7ad0404b5a4026777849205aaf1ac44a05504f0d89e`
- internal unsigned HAP：78,839,864 B；SHA `1768fb860906301bc0118463bae9ce63bb3f3f5e12ce92989d883f930b36dcc1`。

9100 静态根应改为 v2/public，9300 改读 v2/session-host.json；路径协议与 v1 相同。ephemeral 私钥仍只存在生成进程；工具退出后默认 host-config 和原 rawfile 已恢复 disabled 内容，独立内部配置留在 v2/host-config.internal.json。
